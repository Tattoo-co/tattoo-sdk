import { COMPLIANCE_RULES, type ComplianceRule, type ComplianceSeverity } from "./rules.js";
import type { CampaignCopy, CampaignDraft } from "./draft.js";

export interface ComplianceIssue {
  code: string;
  severity: ComplianceSeverity;
  /** Where the issue was found, e.g. `copy.headlines[1]`, `destinationUrl`, `creatives`, or `copy`. */
  field: string;
  message: string;
  /** The exact text that matched, or `null` for structural issues. */
  match: string | null;
}

export interface ComplianceResult {
  /** `true` when there are no `error` issues. Warnings do not make a result fail. */
  ok: boolean;
  issues: ComplianceIssue[];
}

/** Copy fields that can be checked on their own. */
export interface ComplianceCopyInput {
  headlines?: readonly string[];
  bodies?: readonly string[];
  ctas?: readonly string[];
  headline?: string;
  body?: string;
  cta?: string;
}

/** A draft-like object. Structural checks run only when the object looks like a draft. */
export interface ComplianceDraftInput extends ComplianceCopyInput {
  status?: string;
  copy?: string | ComplianceCopyInput | CampaignCopy;
  destinationUrl?: string | null;
  creatives?: readonly unknown[];
  [key: string]: unknown;
}

export type ComplianceInput = string | ComplianceDraftInput | CampaignDraft;

interface CompiledRule {
  rule: ComplianceRule;
  regexes: RegExp[];
}

const WORD = "[\\p{L}\\p{N}_]";

function compile(pattern: string): RegExp {
  // Whitespace in a pattern also matches hyphens ("buy now pay later" == "buy-now-pay-later").
  const body = pattern.replace(/\\s([+*])/g, "[\\s-]$1");
  return new RegExp(`(?<!${WORD})(?:${body})(?!${WORD})`, "giu");
}

const COMPILED: readonly CompiledRule[] = COMPLIANCE_RULES.filter((r) => r.patterns.length > 0).map((rule) => ({
  rule,
  regexes: rule.patterns.map(compile),
}));

function structural(code: string): ComplianceRule {
  const rule = COMPLIANCE_RULES.find((r) => r.code === code);
  if (!rule) throw new Error(`Unknown compliance rule ${code}`);
  return rule;
}

/** Run every text rule against one string. */
export function checkText(text: string, field = "copy"): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  if (typeof text !== "string" || text.length === 0) return issues;
  for (const { rule, regexes } of COMPILED) {
    const seen = new Set<string>();
    for (const re of regexes) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const match = m[0];
        const key = match.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push({ code: rule.code, severity: rule.severity, field, message: rule.message, match });
      }
    }
  }
  return issues;
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function collectCopy(input: ComplianceDraftInput): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const addGroup = (prefix: string, group: ComplianceCopyInput) => {
    strings(group.headlines).forEach((t, i) => out.push([`${prefix}headlines[${i}]`, t]));
    strings(group.bodies).forEach((t, i) => out.push([`${prefix}bodies[${i}]`, t]));
    strings(group.ctas).forEach((t, i) => out.push([`${prefix}ctas[${i}]`, t]));
    if (typeof group.headline === "string") out.push([`${prefix}headline`, group.headline]);
    if (typeof group.body === "string") out.push([`${prefix}body`, group.body]);
    if (typeof group.cta === "string") out.push([`${prefix}cta`, group.cta]);
  };
  addGroup("copy.", input);
  if (typeof input.copy === "string") out.push(["copy", input.copy]);
  else if (input.copy && typeof input.copy === "object") addGroup("copy.", input.copy as ComplianceCopyInput);
  return out;
}

function looksLikeDraft(input: ComplianceDraftInput): boolean {
  return input.status === "draft" || "destinationUrl" in input || "creatives" in input;
}

/**
 * Pre-check ad copy, or a campaign draft, against the tattoo ad-compliance rules.
 *
 * - A string is checked as copy.
 * - An object is checked across its copy fields (`copy`, `headlines`, `bodies`, `ctas`, ...).
 * - When the object looks like a draft (`status: "draft"`, or has `destinationUrl`/`creatives`),
 *   a missing destination URL and missing creatives are reported as errors.
 *
 * Pure and local: no network, no secrets.
 */
export function checkAdCompliance(input: ComplianceInput): ComplianceResult {
  const issues: ComplianceIssue[] = [];
  if (typeof input === "string") {
    issues.push(...checkText(input, "copy"));
  } else if (input && typeof input === "object") {
    const obj = input as ComplianceDraftInput;
    for (const [field, text] of collectCopy(obj)) issues.push(...checkText(text, field));
    if (looksLikeDraft(obj)) {
      const url = obj.destinationUrl;
      if (typeof url !== "string" || url.trim() === "") {
        const rule = structural("structure.missing_destination_url");
        issues.push({ code: rule.code, severity: rule.severity, field: "destinationUrl", message: rule.message, match: null });
      }
      if (!Array.isArray(obj.creatives) || obj.creatives.length === 0) {
        const rule = structural("structure.missing_creative");
        issues.push({ code: rule.code, severity: rule.severity, field: "creatives", message: rule.message, match: null });
      }
    }
  } else {
    throw new TypeError("checkAdCompliance expects a string or an object");
  }
  return { ok: !issues.some((i) => i.severity === "error"), issues };
}

export interface SanitizedCopy {
  headlines: string[];
  bodies: string[];
  ctas: string[];
  /** Candidates removed because they had at least one `error` issue, with the issues found. */
  dropped: Array<{ field: string; text: string; issues: ComplianceIssue[] }>;
}

/**
 * Drop copy candidates that fail the compliance check (any `error` issue).
 * Text is never rewritten; candidates with only warnings are kept.
 */
export function sanitizeCopy(copy: { headlines?: readonly string[]; bodies?: readonly string[]; ctas?: readonly string[] }): SanitizedCopy {
  const dropped: SanitizedCopy["dropped"] = [];
  const keep = (group: "headlines" | "bodies" | "ctas"): string[] => {
    const kept: string[] = [];
    strings(copy?.[group]).forEach((text, i) => {
      const issues = checkText(text, `copy.${group}[${i}]`);
      if (issues.some((x) => x.severity === "error")) dropped.push({ field: `copy.${group}[${i}]`, text, issues });
      else kept.push(text);
    });
    return kept;
  };
  return { headlines: keep("headlines"), bodies: keep("bodies"), ctas: keep("ctas"), dropped };
}
