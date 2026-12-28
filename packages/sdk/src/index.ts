export {
  TattooClient,
  TattooApiError,
  createTattooClient,
  encodePathId,
  DEFAULT_BASE_URL,
  API_PREFIX,
  SDK_VERSION,
} from "./client.js";
export type { TattooClientOptions, RequestOptions } from "./client.js";
export { isPromoted, disclosureLabel } from "./placement.js";
export type * from "./types.js";
