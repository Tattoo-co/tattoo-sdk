import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  TattooApiError,
  createTattooClient,
  disclosureLabel,
  isPromoted,
  checkAdCompliance,
  DEFAULT_BASE_URL,
  type TattooClient,
} from "@tattoo-dev/sdk";

export const MCP_SERVER_NAME = "tattoo-mcp";
export const MCP_SERVER_VERSION = "0.1.0";

export const MCP_TOOL_NAMES = [
  "search_studios",
  "search_artists",
  "get_studio",
  "get_artist",
  "search_tattoo_catalog",
  "check_ad_copy_compliance",
] as const;
export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export interface TattooMcpOptions {
  /** Tattoo API origin (default `TATTOO_API_BASE_URL` or `https://api.tattooapi.com`). */
  baseUrl?: string;
  /** Partner API key (default `TATTOO_API_KEY`). Required for artist, search, and design reads. */
  apiKey?: string;
  /** Bearer access token (default `TATTOO_ACCESS_TOKEN`). */
  accessToken?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Pre-built client (mainly for tests). */
  client?: TattooClient;
}

const catalogShape = {
  catalog_id: z
    .string()
    .min(1)
    .optional()
    .describe("Optional partner Saved Catalog id (cat_...). Saved-catalog overrides take precedence over other arguments."),
  catalog: z
    .object({ catalog_id: z.string().min(1) })
    .optional()
    .describe("Optional nested Saved Catalog reference, equivalent to catalog_id."),
};

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

type Args = Record<string, unknown>;

function catalogIdOf(args: Args): string | undefined {
  if (typeof args.catalog_id === "string" && args.catalog_id) return args.catalog_id;
  const nested = args.catalog as { catalog_id?: unknown } | undefined;
  if (nested && typeof nested.catalog_id === "string" && nested.catalog_id) return nested.catalog_id;
  return undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function describeItem(item: Record<string, unknown>): string {
  const name = typeof item.name === "string" ? item.name : typeof item.title === "string" ? item.title : String(item.id ?? "");
  const where = [item.city, item.state].filter((v) => typeof v === "string" && v).join(", ");
  const loc = item.location as { city?: string; state?: string } | undefined;
  const place = where || [loc?.city, loc?.state].filter(Boolean).join(", ");
  const kind = typeof item.type === "string" ? `[${item.type}] ` : "";
  const label = isPromoted(item) ? `[${disclosureLabel(item) ?? "Promoted"}] ` : "";
  return `- ${label}${kind}${name}${place ? ` (${place})` : ""} — id: ${String(item.id ?? "")}`;
}

function summarize(tool: string, body: Record<string, unknown>, items: Record<string, unknown>[]): string {
  const lines: string[] = [];
  const total =
    typeof body.total === "number"
      ? body.total
      : typeof (body.pagination as { total?: unknown } | undefined)?.total === "number"
        ? ((body.pagination as { total: number }).total)
        : typeof (body.data as { total?: unknown } | undefined)?.total === "number"
          ? (body.data as { total: number }).total
          : undefined;
  lines.push(`${tool}: ${items.length} result${items.length === 1 ? "" : "s"}${total !== undefined ? ` of ${total}` : ""}.`);
  for (const item of items.slice(0, 20)) lines.push(describeItem(item));
  const catalog = body.catalog as { catalog_id?: string; applied?: boolean; status?: string; message?: string } | undefined;
  if (catalog) {
    lines.push(`Saved catalog ${catalog.catalog_id}: ${catalog.applied ? "applied" : `not applied (${catalog.status})`}. ${catalog.message ?? ""}`.trim());
  }
  const promoted = items.filter((i) => isPromoted(i));
  if (promoted.length) {
    lines.push(
      `${promoted.length} result${promoted.length === 1 ? " is" : "s are"} promoted. Show each result's disclosure label next to the result and disclose the paid relationship before the user acts. Do not cache placement data.`,
    );
  }
  return lines.join("\n");
}

function ok(tool: string, body: unknown, items: Record<string, unknown>[]) {
  const record = (body && typeof body === "object" ? body : { data: body }) as Record<string, unknown>;
  return {
    content: [
      { type: "text" as const, text: summarize(tool, record, items) },
      { type: "text" as const, text: JSON.stringify(body, null, 2) },
    ],
    structuredContent: record,
  };
}

function fail(tool: string, error: unknown) {
  let message: string;
  const structured: Record<string, unknown> = { ok: false, tool };
  if (error instanceof TattooApiError) {
    message = `${tool} failed: HTTP ${error.status}${error.code ? ` (${error.code})` : ""}: ${error.message}`;
    if (error.status === 401 || error.status === 403) {
      message += ". This endpoint requires an approved Tattoo API credential; set TATTOO_API_KEY.";
    }
    structured.status = error.status;
    if (error.code) structured.code = error.code;
    structured.error = error.message;
  } else {
    const text = error instanceof Error ? error.message : String(error);
    message = `${tool} failed: ${text}`;
    structured.error = text;
  }
  return { isError: true, content: [{ type: "text" as const, text: message }], structuredContent: structured };
}

function listItems(body: unknown): Record<string, unknown>[] {
  const data = (body as { data?: unknown })?.data;
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

/** Create the Tattoo MCP server with read-only public tools registered. */
export function createTattooMcpServer(options: TattooMcpOptions = {}): McpServer {
  const env = process.env;
  const client =
    options.client ??
    createTattooClient({
      baseUrl: options.baseUrl ?? str(env.TATTOO_API_BASE_URL) ?? DEFAULT_BASE_URL,
      apiKey: options.apiKey ?? str(env.TATTOO_API_KEY),
      accessToken: options.accessToken ?? str(env.TATTOO_ACCESS_TOKEN),
      timeoutMs: options.timeoutMs,
      fetch: options.fetch,
    });

  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      instructions:
        "Read-only access to the Tattoo API directory (tattoo.dev). Results may carry a Saved Catalog note (catalog) and promoted results carry a placement object with a disclosure label that must be shown next to the result.",
    },
  );

  server.registerTool(
    "search_studios",
    {
      title: "Search tattoo studios",
      description: "Search the Tattoo API studio directory by text, city, state, or coordinates. Supports partner Saved Catalogs via catalog_id.",
      inputSchema: {
        query: z.string().optional().describe("Free-text search."),
        city: z.string().optional(),
        state: z.string().optional().describe("State or region, e.g. Hawaii or HI."),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        radius: z.number().min(1).max(100).optional().describe("Radius in km; requires latitude and longitude."),
        page: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).max(50).optional().describe("Results per page (1-50)."),
        ...catalogShape,
      },
      annotations: readOnly,
    },
    async (args: Args) => {
      try {
        const body = await client.listStudios({
          search: str(args.query),
          city: str(args.city),
          state: str(args.state),
          latitude: num(args.latitude),
          longitude: num(args.longitude),
          radius: num(args.radius),
          page: num(args.page),
          limit: num(args.limit),
          catalog_id: catalogIdOf(args),
        });
        return ok("search_studios", body, listItems(body));
      } catch (error) {
        return fail("search_studios", error);
      }
    },
  );

  server.registerTool(
    "search_artists",
    {
      title: "Search tattoo artists",
      description: "Search the Tattoo API artist directory. Requires an approved API key. Supports partner Saved Catalogs via catalog_id.",
      inputSchema: {
        query: z.string().optional().describe("Free-text search (name, handle, bio, specialties)."),
        studio_id: z.string().optional().describe("Restrict to one studio (opaque id)."),
        specialty: z.string().optional(),
        page: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).max(50).optional().describe("Results per page (1-50)."),
        ...catalogShape,
      },
      annotations: readOnly,
    },
    async (args: Args) => {
      try {
        const body = await client.listArtists({
          search: str(args.query),
          studio_id: str(args.studio_id),
          specialty: str(args.specialty),
          page: num(args.page),
          limit: num(args.limit),
          catalog_id: catalogIdOf(args),
        });
        return ok("search_artists", body, listItems(body));
      } catch (error) {
        return fail("search_artists", error);
      }
    },
  );

  server.registerTool(
    "get_studio",
    {
      title: "Get a tattoo studio",
      description: "Fetch one studio by its opaque id. Pass ids exactly as returned; attributed ids are preserved.",
      inputSchema: { id: z.string().min(1).describe("Opaque studio id.") },
      annotations: readOnly,
    },
    async (args: Args) => {
      try {
        const body = await client.getStudio(String(args.id));
        const data = (body as { data?: unknown }).data;
        return ok("get_studio", body, data && typeof data === "object" ? [data as Record<string, unknown>] : []);
      } catch (error) {
        return fail("get_studio", error);
      }
    },
  );

  server.registerTool(
    "get_artist",
    {
      title: "Get a tattoo artist",
      description: "Fetch one artist by its opaque id. Requires an approved API key. Pass ids exactly as returned.",
      inputSchema: { id: z.string().min(1).describe("Opaque artist id.") },
      annotations: readOnly,
    },
    async (args: Args) => {
      try {
        const body = await client.getArtist(String(args.id));
        const data = (body as { data?: unknown }).data;
        return ok("get_artist", body, data && typeof data === "object" ? [data as Record<string, unknown>] : []);
      } catch (error) {
        return fail("get_artist", error);
      }
    },
  );

  server.registerTool(
    "search_tattoo_catalog",
    {
      title: "Search the tattoo catalog",
      description:
        "Unified search across artists, studios, and designs. Requires an approved API key. Supports partner Saved Catalogs via catalog_id.",
      inputSchema: {
        query: z.string().max(200).optional().describe("Search text."),
        type: z.enum(["artist", "studio", "design", "all"]).optional().describe("Result type filter (default all)."),
        city: z.string().optional(),
        state: z.string().optional(),
        country: z.string().optional(),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        radius: z.number().min(1).max(500).optional().describe("Radius in km."),
        styles: z.array(z.string()).optional(),
        specialties: z.array(z.string()).optional(),
        min_rating: z.number().min(1).max(5).optional(),
        verified_only: z.boolean().optional(),
        page: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        include_facets: z.boolean().optional(),
        ...catalogShape,
      },
      annotations: readOnly,
    },
    async (args: Args) => {
      try {
        const body = await client.search({
          q: str(args.query),
          type: args.type as "artist" | "studio" | "design" | "all" | undefined,
          city: str(args.city),
          state: str(args.state),
          country: str(args.country),
          latitude: num(args.latitude),
          longitude: num(args.longitude),
          radius: num(args.radius),
          styles: Array.isArray(args.styles) ? (args.styles as string[]) : undefined,
          specialties: Array.isArray(args.specialties) ? (args.specialties as string[]) : undefined,
          min_rating: num(args.min_rating),
          verified_only: typeof args.verified_only === "boolean" ? args.verified_only : undefined,
          page: num(args.page),
          limit: num(args.limit),
          include_facets: typeof args.include_facets === "boolean" ? args.include_facets : undefined,
          catalog_id: catalogIdOf(args),
        });
        const results = (body as { data?: { results?: unknown } }).data?.results;
        return ok("search_tattoo_catalog", body, Array.isArray(results) ? (results as Record<string, unknown>[]) : []);
      } catch (error) {
        return fail("search_tattoo_catalog", error);
      }
    },
  );

  server.registerTool(
    "check_ad_copy_compliance",
    {
      title: "Check tattoo ad copy compliance",
      description:
        "Local, read-only pre-check of tattoo ad copy (or a campaign draft) for financing/buy-now-pay-later hooks, guarantees, personal-attribute language, before/after and health claims, age references, and missing destination URL or creative. Runs entirely in this process: no network calls, no writes, and it never launches or spends on ads.",
      inputSchema: {
        copy: z.string().max(5000).optional().describe("Ad copy text to check."),
        headlines: z.array(z.string().max(1000)).max(20).optional(),
        bodies: z.array(z.string().max(5000)).max(20).optional(),
        ctas: z.array(z.string().max(200)).max(20).optional(),
        check_draft_structure: z
          .boolean()
          .optional()
          .describe("When true, also report a missing destination_url or empty creatives as errors."),
        destination_url: z.string().max(2000).nullable().optional(),
        creatives: z.array(z.string().max(2000)).max(20).optional().describe("Creative image URLs in the draft."),
      },
      annotations: { ...readOnly, openWorldHint: false },
    },
    async (args: Args) => {
      const input: Record<string, unknown> = {
        copy: str(args.copy),
        headlines: Array.isArray(args.headlines) ? args.headlines : undefined,
        bodies: Array.isArray(args.bodies) ? args.bodies : undefined,
        ctas: Array.isArray(args.ctas) ? args.ctas : undefined,
      };
      if (args.check_draft_structure === true) {
        input.status = "draft";
        input.destinationUrl = typeof args.destination_url === "string" ? args.destination_url : null;
        input.creatives = Array.isArray(args.creatives) ? args.creatives : [];
      }
      const result = checkAdCompliance(input);
      const errors = result.issues.filter((i) => i.severity === "error").length;
      const warnings = result.issues.length - errors;
      const summary = `check_ad_copy_compliance: ${result.ok ? "ok" : "issues found"} (${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}). Pre-check only; not an ad-platform review.`;
      return {
        content: [
          { type: "text" as const, text: summary },
          { type: "text" as const, text: JSON.stringify(result, null, 2) },
        ],
        structuredContent: { ...result },
      };
    },
  );

  return server;
}
