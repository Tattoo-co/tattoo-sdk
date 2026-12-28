import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTattooMcpServer, MCP_TOOL_NAMES, startHttpServer, type RunningHttpServer } from "../src/index.js";
import { parseArgs } from "../src/cli.js";

interface Seen {
  url: string;
  apiKey: string | undefined;
}

const placement = {
  type: "affiliate",
  namespace: "dev.tattoo",
  disclosure: { label: "Ad", required: true, statement: "Ad: this result is promoted through a paid affiliate relationship." },
  cacheTtlSeconds: 0,
};

let api: Server;
let apiUrl = "";
const seen: Seen[] = [];

beforeAll(async () => {
  api = createServer((req, res) => {
    const url = req.url ?? "";
    seen.push({ url, apiKey: req.headers["x-api-key"] as string | undefined });
    res.setHeader("content-type", "application/json");
    const path = url.split("?")[0]!;
    if (path === "/api/v1/studios") {
      const catalog = new URL(url, "http://x").searchParams.get("catalog_id");
      res.end(
        JSON.stringify({
          data: [
            { id: "studio:1", name: "Ink House", city: "Miami", state: "Florida", ...(catalog ? { placement } : {}) },
            { id: "studio:2", name: "Rose Tattoo", city: "Kailua", state: "Hawaii" },
          ],
          pagination: { page: 1, limit: 20, total: 2 },
          ...(catalog
            ? { catalog: { catalog_id: catalog, applied: true, status: "applied", message: "Saved catalog applied." } }
            : {}),
        }),
      );
      return;
    }
    if (path === "/api/v1/artists" && !req.headers["x-api-key"]) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: "Authentication required" }));
      return;
    }
    if (path === "/api/v1/artists") {
      res.end(JSON.stringify({ success: true, data: [{ id: "artist:1", name: "Ana" }], pagination: { page: 1, limit: 20, total: 1 } }));
      return;
    }
    if (path.startsWith("/api/v1/studios/")) {
      const id = decodeURIComponent(path.slice("/api/v1/studios/".length));
      if (id === "missing") {
        res.statusCode = 404;
        res.end(JSON.stringify({ success: false, error: "Studio not found" }));
        return;
      }
      res.end(JSON.stringify({ success: true, data: { id, name: "Detail Studio" } }));
      return;
    }
    if (path.startsWith("/api/v1/artists/")) {
      res.end(JSON.stringify({ success: true, data: { id: decodeURIComponent(path.slice("/api/v1/artists/".length)), name: "Ana" } }));
      return;
    }
    if (path === "/api/v1/search") {
      res.end(
        JSON.stringify({
          success: true,
          data: { results: [{ type: "design", id: "design:1", name: "Rose" }], total: 1, pagination: { page: 1, limit: 20 } },
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Not found" }));
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});

beforeEach(() => (seen.length = 0));
afterAll(() => new Promise<void>((resolve) => api.close(() => resolve())));

async function connect(options: { apiKey?: string } = {}) {
  const server = createTattooMcpServer({ baseUrl: apiUrl, apiKey: options.apiKey });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, server };
}

type ToolResult = { isError?: boolean; content: { type: string; text?: string }[]; structuredContent?: Record<string, unknown> };

describe("tool registration", () => {
  it("registers the read-only tools with catalog support", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...MCP_TOOL_NAMES].sort());
    for (const tool of tools) expect(tool.annotations?.readOnlyHint).toBe(true);
    const studios = tools.find((t) => t.name === "search_studios")!;
    const props = (studios.inputSchema as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(props)).toEqual(expect.arrayContaining(["query", "city", "state", "limit", "catalog_id", "catalog"]));
  });
});

describe("tool execution", () => {
  it("search_studios forwards filters and returns text + structured JSON", async () => {
    const { client } = await connect();
    const result = (await client.callTool({
      name: "search_studios",
      arguments: { query: "ink", state: "Florida", limit: 5 },
    })) as ToolResult;
    expect(result.isError).toBeFalsy();
    const url = new URL(seen[0]!.url, "http://x");
    expect(url.pathname).toBe("/api/v1/studios");
    expect(url.searchParams.get("search")).toBe("ink");
    expect(url.searchParams.get("state")).toBe("Florida");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(result.content).toHaveLength(2);
    expect(result.content[0]!.text).toContain("search_studios: 2 results of 2.");
    expect(result.content[0]!.text).toContain("Ink House (Miami, Florida)");
    expect((result.structuredContent!.data as unknown[]).length).toBe(2);
  });

  it("forwards catalog_id and nested catalog, and surfaces placement disclosures", async () => {
    const { client } = await connect();
    const flat = (await client.callTool({ name: "search_studios", arguments: { catalog_id: "cat_flat" } })) as ToolResult;
    const nested = (await client.callTool({
      name: "search_studios",
      arguments: { catalog: { catalog_id: "cat_nested" } },
    })) as ToolResult;
    expect(new URL(seen[0]!.url, "http://x").searchParams.get("catalog_id")).toBe("cat_flat");
    expect(new URL(seen[1]!.url, "http://x").searchParams.get("catalog_id")).toBe("cat_nested");
    expect(flat.content[0]!.text).toContain("Saved catalog cat_flat: applied.");
    expect(flat.content[0]!.text).toContain("[Ad] Ink House");
    expect(flat.content[0]!.text).toContain("promoted");
    const data = nested.structuredContent!.data as { placement?: { disclosure: { label: string } } }[];
    expect(data[0]!.placement?.disclosure.label).toBe("Ad");
    expect(data[1]!.placement).toBeUndefined();
  });

  it("get_studio preserves attributed opaque ids as one path component", async () => {
    const { client } = await connect();
    const id = "studio:abc?ttcgid=1&ttclid=2#x";
    const result = (await client.callTool({ name: "get_studio", arguments: { id } })) as ToolResult;
    expect(seen[0]!.url).toBe("/api/v1/studios/studio%3Aabc%3Fttcgid%3D1%26ttclid%3D2%23x");
    expect((result.structuredContent!.data as { id: string }).id).toBe(id);
    expect(result.content[0]!.text).toContain("Detail Studio");
  });

  it("returns tool errors (not protocol errors) for API failures", async () => {
    const { client } = await connect();
    const missing = (await client.callTool({ name: "get_studio", arguments: { id: "missing" } })) as ToolResult;
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toContain("HTTP 404");

    const unauth = (await client.callTool({ name: "search_artists", arguments: {} })) as ToolResult;
    expect(unauth.isError).toBe(true);
    expect(unauth.content[0]!.text).toContain("HTTP 401");
    expect(unauth.content[0]!.text).toContain("TATTOO_API_KEY");
  });

  it("sends the API key and runs artist, artist detail, and catalog search tools", async () => {
    const { client } = await connect({ apiKey: "test-key" });
    const artists = (await client.callTool({
      name: "search_artists",
      arguments: { query: "ana", studio_id: "studio:1", catalog_id: "cat_a" },
    })) as ToolResult;
    const artist = (await client.callTool({ name: "get_artist", arguments: { id: "artist:1?a=b" } })) as ToolResult;
    const search = (await client.callTool({
      name: "search_tattoo_catalog",
      arguments: { query: "rose", type: "design", styles: ["traditional"], catalog: { catalog_id: "cat_s" } },
    })) as ToolResult;
    expect(seen.every((s) => s.apiKey === "test-key")).toBe(true);
    const a = new URL(seen[0]!.url, "http://x");
    expect(a.searchParams.get("search")).toBe("ana");
    expect(a.searchParams.get("studio_id")).toBe("studio:1");
    expect(a.searchParams.get("catalog_id")).toBe("cat_a");
    expect(seen[1]!.url).toBe("/api/v1/artists/artist%3A1%3Fa%3Db");
    const s = new URL(seen[2]!.url, "http://x");
    expect(s.pathname).toBe("/api/v1/search");
    expect(s.searchParams.get("q")).toBe("rose");
    expect(s.searchParams.get("type")).toBe("design");
    expect(s.searchParams.get("styles")).toBe("traditional");
    expect(s.searchParams.get("catalog_id")).toBe("cat_s");
    expect(artists.isError).toBeFalsy();
    expect(artist.content[0]!.text).toContain("Ana");
    expect(search.content[0]!.text).toContain("[design] Rose");
  });

  it("rejects invalid arguments", async () => {
    const { client } = await connect();
    const result = (await client.callTool({ name: "search_studios", arguments: { limit: 500 } })) as ToolResult;
    expect(result.isError).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it("check_ad_copy_compliance runs locally without calling the API", async () => {
    const { client } = await connect();
    const before = seen.length;
    const bad = (await client.callTool({
      name: "check_ad_copy_compliance",
      arguments: { copy: "Financing available with Klarna. Guaranteed results." },
    })) as ToolResult;
    expect(bad.isError).toBeFalsy();
    expect(bad.structuredContent!.ok).toBe(false);
    const codes = (bad.structuredContent!.issues as { code: string }[]).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["financing.hook", "financing.bnpl_provider", "guarantee.claim"]));

    const good = (await client.callTool({
      name: "check_ad_copy_compliance",
      arguments: { headlines: ["Plan your design with Ink House"], check_draft_structure: true, creatives: [] },
    })) as ToolResult;
    expect(good.structuredContent!.ok).toBe(false);
    expect((good.structuredContent!.issues as { code: string }[]).map((i) => i.code).sort()).toEqual([
      "structure.missing_creative",
      "structure.missing_destination_url",
    ]);
    expect(seen.length).toBe(before);
  });
});

describe("Streamable HTTP transport", () => {
  let http: RunningHttpServer;
  beforeAll(async () => {
    http = await startHttpServer({ port: 0, baseUrl: apiUrl });
  });
  afterAll(() => http.close());

  async function rpc(body: unknown) {
    const res = await fetch(http.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  }

  it("lists and calls tools over HTTP", async () => {
    const init = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } },
    });
    expect(init.status).toBe(200);
    expect(init.json.result.serverInfo.name).toBe("tattoo-mcp");

    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(list.json.result.tools).toHaveLength(MCP_TOOL_NAMES.length);

    const call = await rpc({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "search_studios", arguments: { city: "Miami", catalog_id: "cat_http" } },
    });
    expect(call.json.result.isError).toBeFalsy();
    expect(new URL(seen[0]!.url, "http://x").searchParams.get("catalog_id")).toBe("cat_http");
  });

  it("serves health and rejects non-POST and unknown paths", async () => {
    const origin = http.url.replace(/\/mcp$/, "");
    expect((await fetch(`${origin}/healthz`)).status).toBe(200);
    expect((await fetch(http.url)).status).toBe(405);
    expect((await fetch(`${origin}/nope`, { method: "POST" })).status).toBe(404);
  });
});

describe("CLI", () => {
  it("parses arguments", () => {
    expect(parseArgs([])).toMatchObject({ http: false });
    expect(parseArgs(["--http", "--port", "8080", "--host=0.0.0.0", "--path", "mcp"])).toMatchObject({
      http: true,
      port: 8080,
      host: "0.0.0.0",
      path: "/mcp",
    });
    expect(() => parseArgs(["--port", "abc"])).toThrow();
    expect(() => parseArgs(["--bogus"])).toThrow(/Unknown option/);
  });

  it("runs the built binary over stdio", async () => {
    const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
    const child: ChildProcessWithoutNullStreams = spawn(process.execPath, [cli], {
      env: { ...process.env, TATTOO_API_BASE_URL: apiUrl, TATTOO_API_KEY: "" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const responses = new Map<number, any>();
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined) responses.set(msg.id, msg);
      }
    });
    const send = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + "\n");
    const waitFor = async (id: number) => {
      const start = Date.now();
      while (!responses.has(id)) {
        if (Date.now() - start > 10000) throw new Error(`timeout waiting for response ${id}`);
        await new Promise((r) => setTimeout(r, 20));
      }
      return responses.get(id);
    };
    try {
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
      const init = await waitFor(1);
      expect(init.result.serverInfo.name).toBe("tattoo-mcp");
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      const list = await waitFor(2);
      expect(list.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([...MCP_TOOL_NAMES].sort());
      send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_studios", arguments: { state: "Hawaii" } } });
      const call = await waitFor(3);
      expect(call.result.isError).toBeFalsy();
      expect(call.result.structuredContent.data).toHaveLength(2);
    } finally {
      child.kill();
    }
  });

  it("prints help and version", async () => {
    const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
    const run = (args: string[]) =>
      new Promise<string>((resolve) => {
        const c = spawn(process.execPath, [cli, ...args]);
        let out = "";
        c.stdout.on("data", (d) => (out += d));
        c.on("close", () => resolve(out));
      });
    expect(await run(["--help"])).toContain("tattoo-mcp");
    expect((await run(["--version"])).trim()).toBe("0.1.0");
  });

});
