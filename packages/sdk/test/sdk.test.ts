import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TattooApiError,
  TattooClient,
  createTattooClient,
  disclosureLabel,
  encodePathId,
  isPromoted,
  DEFAULT_BASE_URL,
} from "../src/index.js";

interface Call {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
}

function mockFetch(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string | URL | Request, req?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(req?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({ url: String(input), method: req?.method, headers });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status: init.status ?? 200,
      headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    });
  });
  return { calls, fetch: fn as unknown as typeof fetch };
}

const placement = {
  type: "sponsored",
  namespace: "dev.tattoo",
  disclosure: {
    label: "Sponsored",
    required: true,
    statement: "Sponsored: this result is a paid placement.",
    jurisdictions: {
      US: { regime: "FTC", rule: "..." },
      EU: { regime: "UCPD / DSA", rule: "..." },
      UK: { regime: "CPRs / DMCC / CAP Code", rule: "..." },
    },
    requirements: ["Label every promoted result distinctly."],
    review: "draft-engineering-guidance-requires-legal-review",
  },
  cacheTtlSeconds: 0,
};

describe("configuration", () => {
  it("defaults to the canonical API origin", () => {
    expect(createTattooClient().baseUrl).toBe(DEFAULT_BASE_URL);
    expect(DEFAULT_BASE_URL).toBe("https://api.tattooapi.com");
  });

  it("accepts a base URL with or without /api/v1 and trailing slashes", () => {
    expect(new TattooClient({ baseUrl: "https://example.test/" }).baseUrl).toBe("https://example.test");
    expect(new TattooClient({ baseUrl: "https://example.test/api/v1" }).baseUrl).toBe("https://example.test");
    expect(new TattooClient({ baseUrl: "https://example.test/api/v1/" }).buildUrl("/api/v1/studios")).toBe(
      "https://example.test/api/v1/studios",
    );
  });

  it("rejects non-http base URLs", () => {
    expect(() => new TattooClient({ baseUrl: "ftp://example.test" })).toThrow(TypeError);
  });
});

describe("opaque id path encoding (TAT-597)", () => {
  it("encodes ?, #, /, &, and % as one path component", () => {
    expect(encodePathId("studio:abc?ttcgid=x&ttclid=y")).toBe("studio%3Aabc%3Fttcgid%3Dx%26ttclid%3Dy");
    expect(encodePathId("a/b#c")).toBe("a%2Fb%23c");
    expect(encodePathId("100%")).toBe("100%25");
  });

  it("rejects empty ids", () => {
    expect(() => encodePathId("")).toThrow(TypeError);
  });

  it("keeps attributed ids intact in detail URLs", async () => {
    const m = mockFetch({ success: true, data: { id: "x", name: "X" } });
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch });
    const id = "studio:abc?ttcgid=cat_1&ttclid=a/b#frag";
    await client.getStudio(id);
    await client.getArtist("artist:1?x=1&y=2");
    await client.getDesign("design:9?q=1");
    expect(m.calls.map((c) => c.url)).toEqual([
      "https://example.test/api/v1/studios/studio%3Aabc%3Fttcgid%3Dcat_1%26ttclid%3Da%2Fb%23frag",
      "https://example.test/api/v1/artists/artist%3A1%3Fx%3D1%26y%3D2",
      "https://example.test/api/v1/designs/design%3A9%3Fq%3D1",
    ]);
    // The server decodes the component once and recovers the original id.
    const sent = new URL(m.calls[0]!.url);
    expect(decodeURIComponent(sent.pathname.split("/").pop()!)).toBe(id);
    expect(sent.search).toBe("");
  });
});

describe("query forwarding", () => {
  it("forwards studio filters and catalog_id", async () => {
    const m = mockFetch({ data: [], pagination: { page: 1, limit: 20 } });
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch });
    await client.listStudios({ search: "rose & ink", state: "Hawaii", limit: 5, verified: true, catalog_id: "cat_abc" });
    const url = new URL(m.calls[0]!.url);
    expect(url.pathname).toBe("/api/v1/studios");
    expect(url.searchParams.get("search")).toBe("rose & ink");
    expect(url.searchParams.get("state")).toBe("Hawaii");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.get("verified")).toBe("true");
    expect(url.searchParams.get("catalog_id")).toBe("cat_abc");
  });

  it("flattens nested catalog: { catalog_id } and joins arrays", async () => {
    const m = mockFetch({ success: true, data: { results: [], total: 0, pagination: {} } });
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch });
    await client.search({ q: "dragon", styles: ["japanese", "irezumi"], catalog: { catalog_id: "cat_nested" } });
    await client.listArtists({ studio_id: "studio:1?a=b", catalog: { catalog_id: "cat_artist" } });
    const search = new URL(m.calls[0]!.url);
    expect(search.searchParams.get("styles")).toBe("japanese,irezumi");
    expect(search.searchParams.get("catalog_id")).toBe("cat_nested");
    expect(search.searchParams.has("catalog")).toBe(false);
    const artists = new URL(m.calls[1]!.url);
    expect(artists.pathname).toBe("/api/v1/artists");
    expect(artists.searchParams.get("catalog_id")).toBe("cat_artist");
    expect(artists.searchParams.get("studio_id")).toBe("studio:1?a=b");
  });

  it("omits undefined and null params", async () => {
    const m = mockFetch({ data: [] });
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch });
    await client.listDesigns({ search: undefined, page: 2 });
    expect(m.calls[0]!.url).toBe("https://example.test/api/v1/designs?page=2");
  });

  it("calls unversioned health routes", async () => {
    const m = mockFetch({ status: "ok" });
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch });
    await client.healthLive();
    expect(m.calls[0]!.url).toBe("https://example.test/health/live");
  });
});

describe("auth headers", () => {
  it("sends X-API-Key and bearer token when configured", async () => {
    const m = mockFetch({ data: [] });
    await new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch, apiKey: "test-key" }).listArtists();
    await new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch, accessToken: "test-token" }).listArtists();
    await new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch }).listStudios();
    expect(m.calls[0]!.headers["x-api-key"]).toBe("test-key");
    expect(m.calls[1]!.headers.authorization).toBe("Bearer test-token");
    expect(m.calls[2]!.headers["x-api-key"]).toBeUndefined();
    expect(m.calls[0]!.method).toBe("GET");
  });
});

describe("catalog and placement responses", () => {
  it("returns catalog notes and placement disclosures unchanged", async () => {
    const body = {
      data: [
        { id: "studio:1", name: "Promoted", placement },
        { id: "studio:2", name: "Organic" },
      ],
      pagination: { page: 1, limit: 20 },
      catalog: {
        catalog_id: "cat_abc",
        applied: true,
        status: "applied",
        message: "Saved catalog applied.",
        overrides: { geo: { city: "Miami" }, styles: [], consentLevel: null },
        placements: { enabled: true, status: "active", returned: 1, message: "...", cacheTtlSeconds: 0 },
      },
    };
    const m = mockFetch(body, {
      headers: {
        "cache-control": "private, no-store",
        vary: "Authorization, X-API-Key",
        "tattoo-data-use": "tattoo-api-data-use-v1-draft",
      },
    });
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch });
    const { data, meta } = await client.listStudiosWithMeta({ catalog_id: "cat_abc" });
    expect(data).toEqual(body);
    expect(data.catalog?.applied).toBe(true);
    expect(data.catalog?.placements?.status).toBe("active");
    const [promoted, organic] = data.data;
    expect(isPromoted(promoted!)).toBe(true);
    expect(disclosureLabel(promoted!)).toBe("Sponsored");
    expect(promoted!.placement?.disclosure.required).toBe(true);
    expect(promoted!.placement?.cacheTtlSeconds).toBe(0);
    expect(isPromoted(organic!)).toBe(false);
    expect(disclosureLabel(organic!)).toBeUndefined();
    expect("placement" in organic!).toBe(false);
    expect(meta).toEqual({
      status: 200,
      cacheControl: "private, no-store",
      vary: "Authorization, X-API-Key",
      dataUse: "tattoo-api-data-use-v1-draft",
    });
  });

  it("treats a not-applied catalog as a normal 200 response", async () => {
    const m = mockFetch({
      data: [],
      pagination: {},
      catalog: { catalog_id: "cat_missing", applied: false, status: "not_found", message: "Saved catalog not found." },
    });
    const res = await new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch }).search({ catalog_id: "cat_missing" });
    expect(res.catalog?.applied).toBe(false);
    expect(res.catalog?.status).toBe("not_found");
  });
});

describe("errors", () => {
  it("throws TattooApiError with status and code for structured errors", async () => {
    const m = mockFetch(
      { success: false, error: { message: "Authentication required", code: "AUTH_REQUIRED" } },
      { status: 401 },
    );
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: m.fetch });
    const err = await client.listArtists().catch((e) => e);
    expect(err).toBeInstanceOf(TattooApiError);
    expect(err.status).toBe(401);
    expect(err.code).toBe("AUTH_REQUIRED");
    expect(err.message).toBe("Authentication required");
  });

  it("throws TattooApiError for string errors and non-JSON bodies", async () => {
    const a = mockFetch({ error: "Authentication required" }, { status: 401 });
    const b = mockFetch("upstream unavailable", { status: 503 });
    await expect(new TattooClient({ baseUrl: "https://example.test", fetch: a.fetch }).getStudio("s")).rejects.toMatchObject({
      status: 401,
      message: "Authentication required",
    });
    await expect(new TattooClient({ baseUrl: "https://example.test", fetch: b.fetch }).getStudio("s")).rejects.toMatchObject({
      status: 503,
      body: "upstream unavailable",
    });
  });

  it("times out slow requests", async () => {
    const slow = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
      })) as unknown as typeof fetch;
    const client = new TattooClient({ baseUrl: "https://example.test", fetch: slow, timeoutMs: 20 });
    await expect(client.health()).rejects.toThrow(/timed out/);
  });
});

describe("against a real local HTTP server", () => {
  let server: Server;
  let baseUrl = "";
  const seen: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(req.url ?? "");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [], pagination: { page: 1, limit: 20 }, url: req.url }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(() => (seen.length = 0));
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("uses global fetch and preserves encoded opaque ids on the wire", async () => {
    const client = createTattooClient({ baseUrl });
    await client.getStudio("studio:a?x=1&y=2");
    await client.listStudios({ catalog_id: "cat_1", city: "Kailua" });
    expect(seen).toEqual(["/api/v1/studios/studio%3Aa%3Fx%3D1%26y%3D2", "/api/v1/studios?catalog_id=cat_1&city=Kailua"]);
  });
});
