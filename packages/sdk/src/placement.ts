import type { PlacementMetadata } from "./types.js";

/** True when a result carries the opt-in `placement` extension (a promoted result). */
export function isPromoted<T extends object>(result: T): result is T & { placement: PlacementMetadata } {
  const placement = (result as { placement?: unknown }).placement;
  return Boolean(placement) && typeof placement === "object";
}

/**
 * Return the disclosure label ("Sponsored" or "Ad") a promoted result must show,
 * or `undefined` for organic results.
 */
export function disclosureLabel(result: object): string | undefined {
  if (!isPromoted(result)) return undefined;
  const label = result.placement.disclosure?.label;
  return typeof label === "string" ? label : undefined;
}
