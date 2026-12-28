/**
 * Public response and request types for the Tattoo API.
 *
 * Records are typed loosely on purpose: the API adds fields over time, and
 * unknown fields are preserved rather than stripped.
 */

/** Consent levels (TAT-490). */
export type ConsentLevel = "review_required" | "listing_only" | "marketing_ok" | "revoked";

export interface StudioHours {
  open?: string | null;
  close?: string | null;
  closed?: boolean | null;
}

/** Public studio projection returned by `GET /api/v1/studios` and `GET /api/v1/studios/{id}`. */
export interface Studio {
  /** Opaque identifier. May carry attribution (for example `"<id>?ttcgid=..."`); never rewrite it. */
  id: string;
  name: string;
  description?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  instagram?: string | null;
  facebook?: string | null;
  twitter?: string | null;
  rating?: number | null;
  review_count?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  specialties?: string[];
  price_range?: string | null;
  images?: string[];
  verified?: boolean;
  featured?: boolean;
  hours?: Record<string, StudioHours | null> | null;
  consentLevel?: ConsentLevel;
  created_at?: string;
  updated_at?: string;
  /** Present only on promoted results (TAT-590). Organic results omit the key. */
  placement?: PlacementMetadata;
  [key: string]: unknown;
}

/** Public artist projection returned by `GET /api/v1/artists` and `GET /api/v1/artists/{id}`. */
export interface Artist {
  /** Opaque identifier. May carry attribution; never rewrite it. */
  id: string;
  name: string;
  studio_id?: string | null;
  bio?: string | null;
  specialties?: string[];
  years_experience?: number | null;
  hourly_rate?: number | null;
  artist_handle?: string | null;
  instagram?: string | null;
  portfolio_url?: string | null;
  is_active?: boolean;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  rating?: number | null;
  review_count?: number | null;
  verified?: boolean;
  featured?: boolean;
  consentLevel?: ConsentLevel;
  created_at?: string;
  updated_at?: string;
  /** Present only on promoted results (TAT-590). Organic results omit the key. */
  placement?: PlacementMetadata;
  [key: string]: unknown;
}

/** Public design projection returned by `GET /api/v1/designs`. */
export interface Design {
  id: string;
  title?: string | null;
  description?: string | null;
  image_url?: string | null;
  artist_id?: string | null;
  style_id?: string | null;
  tags?: string[];
  price?: number | null;
  [key: string]: unknown;
}

/** One result from `GET /api/v1/search`. Designs never carry `placement`. */
export interface SearchResult {
  type: "artist" | "studio" | "design";
  id: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  rating?: number | null;
  review_count?: number | null;
  location?: { city?: string | null; state?: string | null; country?: string | null };
  specialties?: string[];
  styles?: string[];
  verified?: boolean;
  distance?: number;
  relevance_score?: number | null;
  placement?: PlacementMetadata;
  [key: string]: unknown;
}

export interface Pagination {
  page: number;
  limit: number;
  total?: number;
  totalPages?: number;
  pages?: number;
  hasNext?: boolean;
  hasPrev?: boolean;
  /** Opaque cursor for the next page, when the endpoint supports cursors. */
  nextCursor?: string | null;
  [key: string]: unknown;
}

/** Saved-catalog geo override (TAT-589). `region` maps to the `state` request parameter. */
export interface SavedCatalogGeo {
  city?: string;
  region?: string;
  latitude?: number;
  longitude?: number;
  radiusKm?: number;
}

/**
 * Notice attached to a response when the request supplied `catalog_id` (TAT-589).
 * An unknown, malformed, deleted, or unauthorized catalog never errors: the API
 * returns organic results with `applied: false`.
 */
export interface CatalogNote {
  catalog_id: string;
  applied: boolean;
  status: "applied" | "not_found" | "unauthorized";
  message: string;
  overrides?: {
    geo: SavedCatalogGeo | null;
    styles: string[];
    consentLevel: ConsentLevel | null;
  };
  skippedOverrides?: string[];
  /** Present when the applied catalog opted in to promoted placements (TAT-590). */
  placements?: PlacementsNotice;
  [key: string]: unknown;
}

export type PlacementType = "affiliate" | "sponsored";
export type PlacementDisclosureLabel = "Sponsored" | "Ad";

/** Disclosure metadata a calling agent must honor for a promoted result. */
export interface PlacementDisclosure {
  /** Short label to show on the result itself ("Sponsored" or "Ad"). */
  label: PlacementDisclosureLabel | (string & {});
  required: boolean;
  statement: string;
  jurisdictions?: {
    US?: { regime: string; rule: string };
    EU?: { regime: string; rule: string };
    UK?: { regime: string; rule: string };
    [key: string]: { regime: string; rule: string } | undefined;
  };
  /** Agent disclosure checklist. */
  requirements?: string[];
  review?: string;
  [key: string]: unknown;
}

/** The opt-in `placement` extension (namespace `dev.tattoo`) on a promoted studio or artist result. */
export interface PlacementMetadata {
  type: PlacementType | (string & {});
  namespace: "dev.tattoo" | (string & {});
  disclosure: PlacementDisclosure;
  /** Always 0: placement is never cached. */
  cacheTtlSeconds: 0 | number;
  [key: string]: unknown;
}

export type PlacementsStatus =
  | "active"
  | "disabled_for_catalog"
  | "disabled_on_deployment"
  | "consent_not_enabled"
  | "catalog_not_applied";

/** Response-level promoted-placement notice (TAT-590). */
export interface PlacementsNotice {
  enabled: boolean;
  status: PlacementsStatus | (string & {});
  returned: number;
  message: string;
  cacheTtlSeconds: 0 | number;
  disclosureRequirements?: string[];
  [key: string]: unknown;
}

/** Reference to a partner Saved Catalog. */
export interface CatalogRef {
  catalog_id: string;
}

interface CatalogParams {
  /** Partner Saved Catalog id (`cat_` + 22 chars). Sent as the `catalog_id` query parameter. */
  catalog_id?: string;
  /** Alternative nested form; flattened to `catalog_id`. */
  catalog?: CatalogRef;
}

export interface ListStudiosParams extends CatalogParams {
  page?: number;
  limit?: number;
  cursor?: string;
  search?: string;
  city?: string;
  state?: string;
  price_range?: string;
  rating?: number;
  verified?: boolean;
  featured?: boolean;
  consentLevel?: ConsentLevel;
  isAdvertising?: boolean;
  latitude?: number;
  longitude?: number;
  /** Radius in km (1-100). Requires latitude and longitude. */
  radius?: number;
  sort?: "name" | "rating" | "review_count" | "created_at" | "distance";
  order?: "asc" | "desc";
}

export interface ListArtistsParams extends CatalogParams {
  studio_id?: string;
  specialty?: string;
  min_experience?: number;
  max_hourly_rate?: number;
  is_active?: boolean;
  search?: string;
  page?: number;
  limit?: number;
  sort_by?: "name" | "years_experience" | "hourly_rate" | "created_at";
  sort_order?: "asc" | "desc";
  consentLevel?: ConsentLevel;
}

export interface SearchParams extends CatalogParams {
  q?: string;
  type?: "artist" | "studio" | "design" | "all";
  city?: string;
  state?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  /** Radius in km. */
  radius?: number;
  /** Style labels; arrays are sent comma-separated. */
  styles?: string | string[];
  specialties?: string | string[];
  min_rating?: number;
  verified_only?: boolean;
  page?: number;
  limit?: number;
  sort_by?: "relevance" | "rating" | "distance" | "review_count";
  sort_order?: "asc" | "desc";
  include_facets?: boolean;
}

export interface ListDesignsParams {
  page?: number;
  limit?: number;
  artist_id?: string;
  style_id?: string;
  public?: boolean;
  tags?: string | string[];
  search?: string;
  min_price?: number;
  max_price?: number;
}

export interface StudioListResponse {
  data: Studio[];
  error?: unknown;
  pagination: Pagination;
  catalog?: CatalogNote;
  [key: string]: unknown;
}

export interface ArtistListResponse {
  success?: boolean;
  data: Artist[];
  pagination: Pagination;
  catalog?: CatalogNote;
  [key: string]: unknown;
}

export interface DetailResponse<T> {
  success?: boolean;
  data: T;
  [key: string]: unknown;
}

export interface SearchResponse {
  success?: boolean;
  data: {
    results: SearchResult[];
    total: number;
    pagination: {
      page: number;
      limit: number;
      total_pages: number;
      has_next: boolean;
      has_prev: boolean;
      [key: string]: unknown;
    };
    facets?: Record<string, unknown>;
    [key: string]: unknown;
  };
  catalog?: CatalogNote;
  [key: string]: unknown;
}

export interface DesignListResponse {
  success?: boolean;
  data: Design[];
  pagination: Pagination;
  [key: string]: unknown;
}

export interface HealthResponse {
  status: string;
  service?: string;
  timestamp?: string;
  [key: string]: unknown;
}

/** Response metadata useful for caching and data-use governance. */
export interface ResponseMeta {
  status: number;
  cacheControl: string | null;
  vary: string | null;
  /** Data-use policy identifier, for example `tattoo-api-data-use-v1-draft`. */
  dataUse: string | null;
}

export interface WithMeta<T> {
  data: T;
  meta: ResponseMeta;
}
