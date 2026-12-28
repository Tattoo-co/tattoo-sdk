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
export {
  buildCampaignDraft,
  checkAdCompliance,
  sanitizeCopy,
  COMPLIANCE_RULES,
  DEFAULT_RADIUS_MILES,
  MIN_RADIUS_MILES,
  MAX_RADIUS_MILES,
  MAX_CREATIVES,
} from "./campaigns/index.js";
export type {
  BuildCampaignDraftInput,
  CampaignBudget,
  CampaignCopy,
  CampaignCopyInput,
  CampaignCreative,
  CampaignDraft,
  CampaignObjective,
  PortfolioItem,
  RadiusGeoTarget,
  ComplianceCopyInput,
  ComplianceDraftInput,
  ComplianceInput,
  ComplianceIssue,
  ComplianceResult,
  SanitizedCopy,
  ComplianceCategory,
  ComplianceRule,
  ComplianceSeverity,
} from "./campaigns/index.js";
