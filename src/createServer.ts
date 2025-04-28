import express, { Request, Response, Express } from 'express';
import { randomUUID } from "node:crypto";
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { ConfigurationManager } from "./config/ConfigurationManager.js";
import { registerTools } from "./tools/index.js";
import { logger } from "./utils/index.js";
import { InMemoryEventStore } from './stores/inMemoryEventStore.js';
import { CallToolResult, isInitializeRequest, ServerNotification } from '@modelcontextprotocol/sdk/types.js';

// Keep transports map globally accessible within this module for now
// In a more complex setup, this might be managed differently (e.g., within the HttpServer class)
const transports: Record<string, StreamableHTTPServerTransport | SSEServerTransport> = {};


/**
 * Creates and configures an MCP server instance.
 * This is the central function for server creation and tool registration.
 * @returns {McpServer} The configured MCP server instance
 */
export const createServer = async (): Promise<McpServer> => {
    logger.info("Creating MCP server instance"); // Removed trailing ...

    // Initialize the server
    const server = new McpServer({
        name: "mcp-memory-bank-server",
        version: "0.1.0", // Start at 0.1.0 as per docs
        description: "MCP Server for managing persistent Memory Banks with semantic search capabilities."
    });

    // Get configuration
    const configManager = ConfigurationManager.getInstance();

    // Register all tools
    registerTools(server);

    logger.info("MCP server instance created successfully"); // Removed trailing .
    return server;
}

/**
 * Creates an Express app, configures MCP transports (Streamable HTTP and SSE),
 * connects them to the provided McpServer instance, and returns both.
 * Also handles transport lifecycle management (creation, storage, cleanup).
 */
export async function createHttpServer(server: McpServer): Promise<{ app: Express; server: McpServer }> {
    const app = express();
    app.use(express.json());

    //=============================================================================
    // STREAMABLE HTTP TRANSPORT (PROTOCOL VERSION 2025-03-26)
    //=============================================================================
    app.all('/mcp', async (req: Request, res: Response) => {
        console.log(`Received ${req.method} request to /mcp`);
        try {
            const sessionId = req.headers['mcp-session-id'] as string | undefined;
            let transport: StreamableHTTPServerTransport;

            if (sessionId && transports[sessionId]) {
                const existingTransport = transports[sessionId];
                if (existingTransport instanceof StreamableHTTPServerTransport) {
                    transport = existingTransport;
                } else {
                    res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Session exists but uses a different transport protocol' }, id: null });
                    return;
                }
            } else if (!sessionId && req.method === 'POST' && isInitializeRequest(req.body)) {
                const eventStore = new InMemoryEventStore();
                transport = new StreamableHTTPServerTransport({
                    sessionIdGenerator: () => randomUUID(),
                    eventStore,
                    onsessioninitialized: (sessionId: string) => {
                        console.log(`StreamableHTTP session initialized with ID: ${sessionId}`);
                        transports[sessionId] = transport; // Store transport
                    }
                });

                transport.onclose = () => {
                    const sid = transport.sessionId;
                    if (sid && transports[sid]) {
                        console.log(`StreamableHTTP transport closed for session ${sid}, removing from transports map`);
                        delete transports[sid];
                    }
                };

                await server.connect(transport); // Connect the specific transport to the server

            } else {
                res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Bad Request: No valid session ID provided or invalid initialization' }, id: null });
                return;
            }
            await transport.handleRequest(req, res, req.body);
        } catch (error) {
            console.error('Error handling /mcp request:', error);
            if (!res.headersSent) {
                res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
            }
        }
    });

    //=============================================================================
    // DEPRECATED HTTP+SSE TRANSPORT (PROTOCOL VERSION 2024-11-05)
    //=============================================================================
    app.get('/sse', async (req: Request, res: Response) => {
        console.log('Received GET request to /sse (deprecated SSE transport)');
        try {
            const transport = new SSEServerTransport('/messages', res);
            transports[transport.sessionId] = transport; // Store transport

            transport.onclose = () => {
                console.log(`SSE transport closed for session ${transport.sessionId}, removing from transports map`);
                delete transports[transport.sessionId];
            };

            await server.connect(transport); // Connect the specific transport to the server
        } catch (error) {
            console.error('Error handling /sse connection:', error);
            if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'text/plain' });
                res.end('Internal server error during SSE setup');
            }
        }
    });

    app.post("/messages", async (req: Request, res: Response) => {
        console.log('Received POST request to /messages (deprecated SSE transport)');
        try {
            const sessionId = req.query.sessionId as string;
            if (!sessionId) {
                res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Bad Request: Missing sessionId query parameter' }, id: null });
                return;
            }
            const existingTransport = transports[sessionId];
            if (existingTransport instanceof SSEServerTransport) {
                await existingTransport.handlePostMessage(req, res, req.body);
            } else if (existingTransport) {
                res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Session exists but uses a different transport protocol' }, id: null });
            } else {
                res.status(404).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null });
            }
        } catch (error) {
            console.error('Error handling /messages POST request:', error);
            if (!res.headersSent) {
                res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
            }
        }
    });

    return { app, server };
}
