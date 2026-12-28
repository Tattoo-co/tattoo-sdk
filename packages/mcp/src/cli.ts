#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createTattooMcpServer, MCP_SERVER_VERSION } from "./server.js";
import { startHttpServer } from "./http.js";

const HELP = `tattoo-mcp ${MCP_SERVER_VERSION} — read-only MCP server for the Tattoo API (tattoo.dev)

Usage:
  tattoo-mcp                 Run over stdio (default; for Cursor, Claude Desktop, CLI agents)
  tattoo-mcp --http          Run a stateless Streamable HTTP endpoint at http://127.0.0.1:3333/mcp
  tattoo-mcp --http --port 8080 --host 0.0.0.0

Options:
  --http            Use Streamable HTTP transport instead of stdio
  --port <number>   HTTP port (default 3333, or PORT)
  --host <host>     HTTP bind host (default 127.0.0.1)
  --path <path>     HTTP MCP path (default /mcp)
  -v, --version     Print version
  -h, --help        Show this help

Environment:
  TATTOO_API_KEY        Partner API key, sent as X-API-Key (needed for artist, search, and design reads)
  TATTOO_ACCESS_TOKEN   Bearer access token (alternative to TATTOO_API_KEY)
  TATTOO_API_BASE_URL   API origin (default https://api.tattooapi.com)
`;

interface CliArgs {
  http: boolean;
  port?: number;
  host?: string;
  path?: string;
  help: boolean;
  version: boolean;
}

export function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { http: false, help: false, version: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const value = () => {
      if (inline !== undefined) return inline;
      const next = argv[++i];
      if (next === undefined) throw new Error(`${flag} requires a value`);
      return next;
    };
    switch (flag) {
      case "--http":
        out.http = true;
        break;
      case "--port": {
        const port = Number(value());
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port must be an integer between 0 and 65535");
        out.port = port;
        break;
      }
      case "--host":
        out.host = value();
        break;
      case "--path": {
        const p = value();
        out.path = p.startsWith("/") ? p : `/${p}`;
        break;
      }
      case "-h":
      case "--help":
        out.help = true;
        break;
      case "-v":
      case "--version":
        out.version = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }
  return out;
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Run tattoo-mcp --help for usage.");
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    process.stdout.write(`${MCP_SERVER_VERSION}\n`);
    return;
  }

  if (args.http) {
    const envPort = process.env.PORT ? Number(process.env.PORT) : undefined;
    const running = await startHttpServer({ port: args.port ?? envPort ?? 3333, host: args.host, path: args.path });
    console.error(`tattoo-mcp listening on ${running.url} (Streamable HTTP)`);
    const stop = () => void running.close().then(() => process.exit(0));
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return;
  }

  const server = createTattooMcpServer();
  await server.connect(new StdioServerTransport());
  console.error("tattoo-mcp running on stdio");
}

await main();
