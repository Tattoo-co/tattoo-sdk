import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createTattooMcpServer, type TattooMcpOptions } from "./server.js";

export interface HttpServerOptions extends TattooMcpOptions {
  port?: number;
  host?: string;
  /** URL path that serves MCP (default `/mcp`). */
  path?: string;
}

export interface RunningHttpServer {
  server: HttpServer;
  port: number;
  url: string;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function jsonRpcError(res: ServerResponse, status: number, code: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
}

/**
 * Start a stateless Streamable HTTP MCP endpoint. Each POST gets a fresh server
 * and transport, so no session state is kept between requests.
 */
export async function startHttpServer(options: HttpServerOptions = {}): Promise<RunningHttpServer> {
  const path = options.path ?? "/mcp";
  const host = options.host ?? "127.0.0.1";

  const httpServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "tattoo-mcp" }));
      return;
    }
    if (url.pathname !== path) {
      jsonRpcError(res, 404, -32000, "Not found");
      return;
    }
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      jsonRpcError(res, 405, -32000, "Method not allowed. This stateless endpoint accepts POST only.");
      return;
    }
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      jsonRpcError(res, 400, -32700, "Parse error");
      return;
    }
    const server = createTattooMcpServer(options);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      if (!res.headersSent) jsonRpcError(res, 500, -32603, "Internal server error");
      console.error("tattoo-mcp http error:", error instanceof Error ? error.message : error);
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(options.port ?? 3333, host, () => resolve());
  });
  const address = httpServer.address();
  const port = typeof address === "object" && address ? address.port : (options.port ?? 3333);
  return {
    server: httpServer,
    port,
    url: `http://${host}:${port}${path}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.closeAllConnections?.();
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
