import { createHttpServer, createServer } from "./createServer.js";
import { logger } from "./utils/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DatabaseService, EmbeddingService } from "./services/index.js"; // Import services
// import { WebSocketServerTransport } from "@modelcontextprotocol/sdk/server/ws.js"; // Example for WebSocket

const main = async () => {
    try {

        const transportType = process.env.TRANSPORT?.toLowerCase() || 'stdio';
        const httpPort = parseInt(process.env.HTTP_PORT || '3000', 10);
        const skipServices = process.env.SKIP_SERVICES === 'true'; // Test mode flag

        // Initialize core services first
        logger.info("Initializing core services..."); // Keep as is, simple message
        const databaseService = DatabaseService.getInstance();
        const embeddingService = EmbeddingService.getInstance();
        
        // Skip service initialization in test mode to avoid external dependencies
        if (!skipServices) {
            await databaseService.initialize(); // Wait for DB connection/setup
            await embeddingService.initialize(); // Wait for model loading
        } else {
            logger.info("SKIP_SERVICES=true: Skipping service initialization for testing");
        }
        logger.info("Core services initialized"); // Keep as is, simple message

        const baseServer = await createServer();

        // Now create the server (which instantiates other services and registers tools)
        //const server = createServer();
        logger.info("Starting MCP server..."); // Keep as is, simple message

        if (transportType === "http") {
            const { app } = await createHttpServer(baseServer); // Pass server to http setup
            // Note: server.connect() is handled within createHttpServer's transport setup
            app.listen(httpPort, () => {
                logger.info(`MCP Thought Server connected via HTTP on port ${httpPort}`);
            });

            // Graceful shutdown for HTTP server
            const shutdown = async () => {
                logger.info('Shutting down HTTP server...');
                // Closing transports is handled by their onclose handlers in initialize.ts
                // and process exit. No explicit server.close() needed.
                process.exit(0);
            };
            process.on('SIGTERM', shutdown);
            process.on('SIGINT', shutdown);
        }
        else if (transportType === "stdio") {
            const transport = new StdioServerTransport();
            await baseServer.connect(transport);
            logger.info("MCP Server connected via STDIO");

            const shutdown = async () => {
                logger.info('Shutting down STDIO server...');
                // Closing transports are handled by their onclose handlers in initialize.ts
                // and process exit. No explicit server.close() needed.
                process.exit(0);
            };
            process.on('SIGTERM', shutdown);
            process.on('SIGINT', shutdown);
        }
        else {
            throw new Error(`Unsupported transport type: ${transportType}, use http or stdio`);
        }

    } catch (error) {
        // Update this log call (remove colon, pass error correctly)
        logger.error("Failed to start server", error);
        process.exit(1); // Exit if server fails to start
    }
};

main();