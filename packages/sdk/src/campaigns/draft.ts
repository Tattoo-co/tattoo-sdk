import type { Studio } from "../types.js";
import { checkAdCompliance, sanitizeCopy, type ComplianceResult, type SanitizedCopy } from "./compliance.js";

/** Default geo radius in miles when `radiusMiles` is omitted. */
export const DEFAULT_RADIUS_MILES = 10;
/** Smallest geo radius in miles a draft will use. */
export const MIN_RADIUS_MILES = 1;
/** Largest geo radius in miles a draft will use. */
export const MAX_RADIUS_MILES = 50;
/** Maximum number of creatives picked for a draft. */
export const MAX_CREATIVES = 5;

export type CampaignObjective = "traffic" | "awareness" | "leads" | "bookings";

/**
 * A portfolio item to consider as a creative. Strings are treated as image URLs.
 * Consent/approval metadata is honored when present; items are never invented.
 */
export interface PortfolioItem {
  id?: string;
  image_url?: string | null;
  imageUrl?: string | null;
  url?: string | null;
  title?: string | null;
  consentLevel?: string | null;
  consent_level?: string | null;
  consent?: string | boolean | null;
  approved?: boolean | null;
  marketing_ok?: boolean | null;
  [key: string]: unknown;
}

export interface CampaignCopy {
  headlines: string[];
  bodies: string[];
  ctas: string[];
}

export interface CampaignCopyInput {
  headlines?: readonly string[];
  bodies?: readonly string[];
  ctas?: readonly string[];
  headline?: string;
  body?: string;
  cta?: string;
}

export interface CampaignBudget {
  amount: number;
  currency: string;
  period: "daily" | "lifetime";
}

export interface RadiusGeoTarget {
  type: "radius";
  latitude: number;
  longitude: number;
  radiusMiles: number;
  /** The radius that was requested, before clamping (null when the default was used). */
  requestedRadiusMiles: number | null;
  clamped: boolean;
}

export interface CampaignCreative {
  /** Portfolio item id, when the item had one. */
  id: string | null;
  imageUrl: string;
  title: string | null;
  /** Consent/approval signal found on the item, when present. */
  consent: string | null;
}

export interface CampaignDraft {
  status: "draft";
  studio: {
    /** Studio id exactly as supplied (opaque; never rewritten). */
    id: string;
    name: string;
    city: string | null;
    state: string | null;
  };
  objective: CampaignObjective;
  budget: CampaignBudget | null;
  /** Radius target around the studio, or `null` when the studio has no usable coordinates. */
  geo: RadiusGeoTarget | null;
  creatives: CampaignCreative[];
  copy: CampaignCopy;
  destinationUrl: string | null;
  compliance: ComplianceResult;
  /** Candidates removed by `sanitizeCopy` because they failed compliance. */
  droppedCopy: SanitizedCopy["dropped"];
  /** Non-blocking notes about how the draft was built (e.g. missing coordinates). */
  notes: string[];
}

export interface BuildCampaignDraftInput {
  studio: Studio;
  /** Portfolio items (designs or image URLs). Falls back to `studio.images` when omitted. */
  portfolio?: readonly (PortfolioItem | string)[];
  radiusMiles?: number;
  budget?: number | { amount: number; currency?: string; period?: "daily" | "lifetime" };
  objective?: CampaignObjective;
  /** Caller-supplied copy candidates. Generated candidates are used for any group left empty. */
  copy?: string | readonly string[] | CampaignCopyInput;
  /** Keep failing copy candidates in the draft (still reported in `compliance`). Default `false`: failing candidates are dropped. */
  keepFailingCopy?: boolean;
}

const OBJECTIVES: readonly CampaignObjective[] = ["traffic", "awareness", "leads", "bookings"];

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

function round(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function buildGeo(studio: Studio, radiusMiles: number | undefined, notes: string[]): RadiusGeoTarget | null {
  const lat = studio.latitude;
  const lng = studio.longitude;
  const valid =
    typeof lat === "number" && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    typeof lng === "number" && Number.isFinite(lng) && lng >= -180 && lng <= 180;
  if (!valid) {
    notes.push("Studio has no usable latitude/longitude; geo target omitted.");
    return null;
  }
  let requested: number | null = null;
  let radius = DEFAULT_RADIUS_MILES;
  if (radiusMiles !== undefined) {
    if (typeof radiusMiles === "number" && Number.isFinite(radiusMiles)) {
      requested = radiusMiles;
      radius = radiusMiles;
    } else {
      notes.push(`radiusMiles was not a finite number; default ${DEFAULT_RADIUS_MILES} mi used.`);
    }
  }
  const clampedRadius = Math.min(MAX_RADIUS_MILES, Math.max(MIN_RADIUS_MILES, radius));
  const clamped = clampedRadius !== radius;
  if (clamped) notes.push(`Radius ${radius} mi clamped to ${clampedRadius} mi (allowed ${MIN_RADIUS_MILES}-${MAX_RADIUS_MILES} mi).`);
  return {
    type: "radius",
    latitude: lat as number,
    longitude: lng as number,
    radiusMiles: round(clampedRadius, 2),
    requestedRadiusMiles: requested,
    clamped,
  };
}

function httpUrl(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  const candidate = /^https?:\/\//i.test(s) ? s : /^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#].*)?$/i.test(s) ? `https://${s}` : null;
  if (!candidate) return null;
  try {
    const u = new URL(candidate);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

type ConsentState = "approved" | "denied" | "unknown";

function consentOf(item: PortfolioItem): { state: ConsentState; label: string | null } {
  const level = text(item.consentLevel) ?? text(item.consent_level) ?? (typeof item.consent === "string" ? text(item.consent) : null);
  const lvl = level?.toLowerCase() ?? null;
  if (lvl === "revoked" || lvl === "denied" || lvl === "rejected" || item.approved === false || item.consent === false || item.marketing_ok === false) {
    return { state: "denied", label: lvl ?? "denied" };
  }
  if (item.approved === true || item.consent === true || item.marketing_ok === true) {
    return { state: "approved", label: lvl ?? "approved" };
  }
  if (lvl === "marketing_ok" || lvl === "approved" || lvl === "granted" || lvl === "consented") {
    return { state: "approved", label: lvl };
  }
  return { state: "unknown", label: lvl };
}

function pickCreatives(studio: Studio, portfolio: BuildCampaignDraftInput["portfolio"], notes: string[]): CampaignCreative[] {
  let source: readonly (PortfolioItem | string)[];
  if (portfolio !== undefined) source = portfolio;
  else if (Array.isArray(studio.images)) source = studio.images;
  else source = [];

  const normalized: Array<CampaignCreative & { state: ConsentState }> = [];
  const seen = new Set<string>();
  for (const raw of source) {
    const item: PortfolioItem = typeof raw === "string" ? { image_url: raw } : raw && typeof raw === "object" ? raw : {};
    const imageUrl = httpUrl(item.image_url) ?? httpUrl(item.imageUrl) ?? httpUrl(item.url);
    if (!imageUrl || seen.has(imageUrl)) continue;
    seen.add(imageUrl);
    const c = consentOf(item);
    normalized.push({
      id: text(item.id),
      imageUrl,
      title: text(item.title),
      consent: c.label,
      state: c.state,
    });
  }

  const usable = normalized.filter((c) => c.state !== "denied");
  const denied = normalized.length - usable.length;
  if (denied > 0) notes.push(`${denied} portfolio item${denied === 1 ? "" : "s"} excluded (consent revoked or not approved).`);
  const approved = usable.filter((c) => c.state === "approved");
  const chosen = approved.length > 0 ? approved : usable;
  if (approved.length > 0 && approved.length < usable.length) {
    notes.push("Preferred portfolio items with consent/approved metadata.");
  }
  return chosen.slice(0, MAX_CREATIVES).map(({ state: _state, ...c }) => c);
}

function generatedCopy(studio: Studio): CampaignCopy {
  const name = text(studio.name) ?? "Our studio";
  const city = text(studio.city);
  const styles = Array.isArray(studio.specialties)
    ? studio.specialties.map(text).filter((s): s is string => s !== null).slice(0, 3)
    : [];
  const headlines = [name, city ? `${name} in ${city}` : `Book with ${name}`];
  if (styles.length > 0) headlines.push(`${styles[0]} tattoos at ${name}`);
  const bodies = [
    styles.length > 0
      ? `${name} works in ${styles.join(", ")}. Browse the portfolio and book a consultation.`
      : `Browse the ${name} portfolio and book a consultation.`,
    city ? `Find ${name} in ${city}. See recent work and get in touch.` : `See recent work from ${name} and get in touch.`,
  ];
  return { headlines, bodies, ctas: ["Book now", "Learn more"] };
}

function list(v: unknown): string[] {
  return Array.isArray(v) ? v.map(text).filter((s): s is string => s !== null) : [];
}

function resolveCopy(studio: Studio, copy: BuildCampaignDraftInput["copy"]): CampaignCopy {
  const gen = generatedCopy(studio);
  if (copy === undefined) return gen;
  let input: CampaignCopyInput;
  if (typeof copy === "string") input = { bodies: [copy] };
  else if (Array.isArray(copy)) input = { bodies: copy as readonly string[] };
  else input = copy as CampaignCopyInput;
  const headlines = [...list(input.headlines), ...(text(input.headline) ? [text(input.headline) as string] : [])];
  const bodies = [...list(input.bodies), ...(text(input.body) ? [text(input.body) as string] : [])];
  const ctas = [...list(input.ctas), ...(text(input.cta) ? [text(input.cta) as string] : [])];
  return {
    headlines: headlines.length > 0 ? headlines : gen.headlines,
    bodies: bodies.length > 0 ? bodies : gen.bodies,
    ctas: ctas.length > 0 ? ctas : gen.ctas,
  };
}

function buildBudget(budget: BuildCampaignDraftInput["budget"], notes: string[]): CampaignBudget | null {
  if (budget === undefined || budget === null) return null;
  const b = typeof budget === "number" ? { amount: budget } : budget;
  if (typeof b.amount !== "number" || !Number.isFinite(b.amount) || b.amount <= 0) {
    notes.push("Budget ignored: amount must be a positive number.");
    return null;
  }
  const currency = (text(b.currency) ?? "USD").toUpperCase();
  const period = b.period === "lifetime" ? "lifetime" : "daily";
  return { amount: round(b.amount, 2), currency, period };
}

/**
 * Build a provider-agnostic, local campaign draft for a studio.
 *
 * Pure and deterministic: no network calls, no secrets, no ad-platform IDs.
 * The result always has `status: "draft"`. Copy candidates that fail
 * `checkAdCompliance` are dropped (see `droppedCopy`) unless `keepFailingCopy`
 * is set; the compliance result is attached to the draft.
 *
 * Drafts only. Launching ads happens server-side on Tattoo API.
 */
export function buildCampaignDraft(input: BuildCampaignDraftInput): CampaignDraft {
  if (!input || typeof input !== "object" || !input.studio || typeof input.studio !== "object") {
    throw new TypeError("buildCampaignDraft requires a studio");
  }
  const { studio } = input;
  const notes: string[] = [];

  const geo = buildGeo(studio, input.radiusMiles, notes);
  const creatives = pickCreatives(studio, input.portfolio, notes);
  const destinationUrl = httpUrl(studio.website);
  if (!destinationUrl) notes.push("Studio has no usable website; destinationUrl is null.");

  const objective: CampaignObjective = input.objective && OBJECTIVES.includes(input.objective) ? input.objective : "traffic";
  if (input.objective && !OBJECTIVES.includes(input.objective)) notes.push(`Unknown objective ignored; default "traffic" used.`);
  const budget = buildBudget(input.budget, notes);

  const candidates = resolveCopy(studio, input.copy);
  const sanitized = sanitizeCopy(candidates);
  const copy: CampaignCopy = input.keepFailingCopy
    ? candidates
    : { headlines: sanitized.headlines, bodies: sanitized.bodies, ctas: sanitized.ctas };
  const droppedCopy = input.keepFailingCopy ? [] : sanitized.dropped;

  const compliance = checkAdCompliance({ status: "draft", copy, destinationUrl, creatives });
  if (!input.keepFailingCopy && sanitized.dropped.length > 0) {
    // Keep a record of why candidates were removed, without failing the remaining draft copy.
    for (const d of sanitized.dropped) {
      for (const issue of d.issues) compliance.issues.push({ ...issue, severity: "warning", message: `Dropped copy candidate: ${issue.message}` });
    }
  }

  return {
    status: "draft",
    studio: {
      id: String(studio.id ?? ""),
      name: text(studio.name) ?? "",
      city: text(studio.city),
      state: text(studio.state),
    },
    objective,
    budget,
    geo,
    creatives,
    copy,
    destinationUrl,
    compliance,
    droppedCopy,
    notes,
  };
}
