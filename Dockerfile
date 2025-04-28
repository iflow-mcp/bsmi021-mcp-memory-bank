# syntax=docker/dockerfile:1

ARG NODE_VERSION=22.13.1

###########################
# Build Stage
###########################
FROM node:${NODE_VERSION}-slim AS builder
WORKDIR /app

# Install dependencies (including dev for build)
COPY --link package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci

# Copy source files (everything except what's in .dockerignore)
COPY --link . .

# Build TypeScript
RUN npm run build

###########################
# Production Stage
###########################
FROM node:${NODE_VERSION}-slim AS final
WORKDIR /app

# Create a non-root user
RUN addgroup --system appgroup && adduser --system --ingroup appgroup appuser

# Copy only necessary files from builder
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
COPY --from=builder /app/package-lock.json ./

# Set environment variables
ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=4096"

USER root

# Create the data directory and set ownership to appuser
RUN mkdir -p /app/data && chown appuser:appgroup /app/data
# Create the required cache directory and set ownership for appuser
RUN mkdir -p /app/node_modules/@xenova/transformers/.cache && chown -R appuser:appgroup /app/node_modules/@xenova/transformers/.cache

USER appuser

# Expose HTTP port (if using HTTP transport)
EXPOSE 3000

# Default environment variables (can be overridden at runtime)
ENV CHROMADB_URL=chromadb
ENV TRANSPORT=http
ENV HTTP_PORT=3000
ENV MCP_MEMBANK_EMBEDDING_MODEL=Xenova/all-MiniLM-L6-v2

# Start the server
CMD ["node", "dist/server.js"]
