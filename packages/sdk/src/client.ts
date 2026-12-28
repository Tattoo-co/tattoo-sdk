import type {
  Artist,
  ArtistListResponse,
  Design,
  DesignListResponse,
  DetailResponse,
  HealthResponse,
  ListArtistsParams,
  ListDesignsParams,
  ListStudiosParams,
  ResponseMeta,
  SearchParams,
  SearchResponse,
  Studio,
  StudioListResponse,
  WithMeta,
} from "./types.js";

/** Canonical Tattoo API origin. Resource paths live under `/api/v1`. */
export const DEFAULT_BASE_URL = "https://api.tattooapi.com";

/** Path prefix for versioned resource routes. */
export const API_PREFIX = "/api/v1";

export const SDK_VERSION = "0.1.0";

export interface TattooClientOptions {
  /**
   * API origin (default `https://api.tattooapi.com`). A trailing `/api/v1` is
   * accepted and not duplicated.
   */
  baseUrl?: string;
  /** Partner API key, sent as `X-API-Key`. Required for artist, search, and design reads. */
  apiKey?: string;
  /** Bearer access token, sent as `Authorization: Bearer <token>`. */
  accessToken?: string;
  /** Request timeout in milliseconds (default 15000). */
  timeoutMs?: number;
  /** Custom fetch implementation (defaults to global `fetch`, Node 18+). */
  fetch?: typeof fetch;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
}

export interface RequestOptions {
  /** AbortSignal for cancellation. Combined with the client timeout. */
  signal?: AbortSignal;
}

/** Error thrown for non-2xx Tattoo API responses. */
export class TattooApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly body: unknown;
  readonly url: string;

  constructor(message: string, init: { status: number; code?: string; body: unknown; url: string }) {
    super(message);
    this.name = "TattooApiError";
    this.status = init.status;
    this.code = init.code;
    this.body = init.body;
    this.url = init.url;
  }
}

/**
 * Encode an opaque identifier as exactly one URL path component.
 * IDs may carry attribution (for example "<id>?ttcgid=a&ttclid=b"); delimiters
 * inside them must never become query, fragment, or path syntax. The server
 * decodes the component once, recovering the exact original string.
 */
export function encodePathId(id: string): string {
  if (typeof id !== "string" || id.length === 0) {
    throw new TypeError("id must be a non-empty string");
  }
  return encodeURIComponent(id);
}

type QueryValue = string | number | boolean | readonly (string | number)[] | undefined | null;

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new TypeError(`baseUrl must be an http(s) URL, got "${baseUrl}"`);
  }
  return trimmed.replace(/\/api\/v1$/i, "");
}

function appendQuery(url: URL, params: Record<string, unknown> | undefined): void {
  if (!params) return;
  const flat: Record<string, unknown> = { ...params };
  // Accept the nested MCP-style form `catalog: { catalog_id }` and send `catalog_id`.
  const nested = flat.catalog;
  delete flat.catalog;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const nestedId = (nested as { catalog_id?: unknown }).catalog_id;
    if (nestedId !== undefined && flat.catalog_id === undefined) flat.catalog_id = nestedId;
  }
  for (const [key, raw] of Object.entries(flat)) {
    const value = raw as QueryValue;
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      url.searchParams.set(key, value.map(String).join(","));
    } else if (typeof value === "boolean") {
      url.searchParams.set(key, value ? "true" : "false");
    } else {
      url.searchParams.set(key, String(value));
    }
  }
}

function extractError(body: unknown, status: number): { message: string; code?: string } {
  let message = `Tattoo API request failed with status ${status}`;
  let code: string | undefined;
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const err = record.error;
    if (typeof err === "string" && err) message = err;
    else if (err && typeof err === "object") {
      const e = err as Record<string, unknown>;
      if (typeof e.message === "string") message = e.message;
      if (typeof e.code === "string") code = e.code;
    }
    if (typeof record.message === "string" && record.message && message.startsWith("Tattoo API request failed")) {
      message = record.message;
    }
    if (!code && typeof record.code === "string") code = record.code;
  }
  return code ? { message, code } : { message };
}

export class TattooClient {
  readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly accessToken?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly extraHeaders: Record<string, string>;

  constructor(options: TattooClientOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
    this.apiKey = options.apiKey || undefined;
    this.accessToken = options.accessToken || undefined;
    this.timeoutMs = options.timeoutMs ?? 15000;
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== "function") {
      throw new Error("global fetch is not available; use Node 18+ or pass options.fetch");
    }
    this.fetchImpl = f;
    this.extraHeaders = { ...(options.headers ?? {}) };
  }

  /** Build the absolute URL for a request without sending it. */
  buildUrl(path: string, params?: Record<string, unknown>): string {
    const url = new URL(this.baseUrl + path);
    appendQuery(url, params);
    return url.toString();
  }

  private async request<T>(
    path: string,
    params?: Record<string, unknown>,
    options: RequestOptions = {},
  ): Promise<WithMeta<T>> {
    const url = this.buildUrl(path, params);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `tattoo-dev-sdk/${SDK_VERSION}`,
      ...this.extraHeaders,
    };
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;

    // Manual timeout + caller cancellation (AbortSignal.any is not available on Node 18).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Tattoo API request timed out after ${this.timeoutMs}ms`)), this.timeoutMs);
    const onAbort = () => controller.abort(options.signal?.reason);
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener("abort", onAbort, { once: true });
    }

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(url, { method: "GET", headers, signal: controller.signal });
      text = await response.text();
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
    let body: unknown = undefined;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    if (!response.ok) {
      const { message, code } = extractError(body, response.status);
      throw new TattooApiError(message, { status: response.status, code, body, url });
    }
    const meta: ResponseMeta = {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
      vary: response.headers.get("vary"),
      dataUse: response.headers.get("tattoo-data-use"),
    };
    return { data: body as T, meta };
  }

  // ===== Health (unversioned) =====

  async health(options?: RequestOptions): Promise<HealthResponse> {
    return (await this.request<HealthResponse>("/health", undefined, options)).data;
  }

  async healthLive(options?: RequestOptions): Promise<HealthResponse> {
    return (await this.request<HealthResponse>("/health/live", undefined, options)).data;
  }

  // ===== Studios =====

  /** List/search studios. Public, no credential required. Supports `catalog_id`. */
  async listStudios(params: ListStudiosParams = {}, options?: RequestOptions): Promise<StudioListResponse> {
    return (await this.listStudiosWithMeta(params, options)).data;
  }

  async listStudiosWithMeta(params: ListStudiosParams = {}, options?: RequestOptions): Promise<WithMeta<StudioListResponse>> {
    return this.request<StudioListResponse>(`${API_PREFIX}/studios`, params as Record<string, unknown>, options);
  }

  /** Get one studio by opaque id. The id is encoded as a single path component. */
  async getStudio(id: string, options?: RequestOptions): Promise<DetailResponse<Studio>> {
    return (await this.request<DetailResponse<Studio>>(`${API_PREFIX}/studios/${encodePathId(id)}`, undefined, options)).data;
  }

  // ===== Artists =====

  /** List/search artists. Requires an approved credential. Supports `catalog_id`. */
  async listArtists(params: ListArtistsParams = {}, options?: RequestOptions): Promise<ArtistListResponse> {
    return (await this.listArtistsWithMeta(params, options)).data;
  }

  async listArtistsWithMeta(params: ListArtistsParams = {}, options?: RequestOptions): Promise<WithMeta<ArtistListResponse>> {
    return this.request<ArtistListResponse>(`${API_PREFIX}/artists`, params as Record<string, unknown>, options);
  }

  async getArtist(id: string, options?: RequestOptions): Promise<DetailResponse<Artist>> {
    return (await this.request<DetailResponse<Artist>>(`${API_PREFIX}/artists/${encodePathId(id)}`, undefined, options)).data;
  }

  // ===== Search =====

  /** Unified search across artists, studios, and designs. Requires an approved credential. Supports `catalog_id`. */
  async search(params: SearchParams = {}, options?: RequestOptions): Promise<SearchResponse> {
    return (await this.searchWithMeta(params, options)).data;
  }

  async searchWithMeta(params: SearchParams = {}, options?: RequestOptions): Promise<WithMeta<SearchResponse>> {
    return this.request<SearchResponse>(`${API_PREFIX}/search`, params as Record<string, unknown>, options);
  }

  // ===== Designs =====

  /** List public design projections. Requires an approved credential. */
  async listDesigns(params: ListDesignsParams = {}, options?: RequestOptions): Promise<DesignListResponse> {
    return (await this.request<DesignListResponse>(`${API_PREFIX}/designs`, params as Record<string, unknown>, options)).data;
  }

  async getDesign(id: string, options?: RequestOptions): Promise<DetailResponse<Design>> {
    return (await this.request<DetailResponse<Design>>(`${API_PREFIX}/designs/${encodePathId(id)}`, undefined, options)).data;
  }
}

/** Create a Tattoo API client. */
export function createTattooClient(options: TattooClientOptions = {}): TattooClient {
  return new TattooClient(options);
}
