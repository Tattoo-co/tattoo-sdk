/**
 * Data-driven tattoo ad-compliance rule table.
 *
 * Each rule is a list of case-insensitive patterns. Patterns are matched with
 * Unicode-aware word boundaries on both sides, so "heal" never matches
 * "health" or "healthy", and "plan your design" never matches the financing
 * rules (only "payment plan(s)" does). Patterns are plain strings written in
 * regex syntax; whitespace in a pattern also matches hyphens, so
 * "buy now pay later" matches "buy-now-pay-later".
 *
 * These checks are a pre-screen, not legal advice or an ad-platform review.
 */

export type ComplianceSeverity = "error" | "warning";

export type ComplianceCategory =
  | "financing"
  | "guarantee"
  | "personal_attribute"
  | "before_after"
  | "health_claim"
  | "age"
  | "structure";

export interface ComplianceRule {
  /** Stable issue code, e.g. `financing.bnpl_provider`. */
  code: string;
  category: ComplianceCategory;
  severity: ComplianceSeverity;
  /** Human-readable explanation returned with each issue. */
  message: string;
  /** Case-insensitive patterns (regex syntax, word-bounded). Empty for structural rules. */
  patterns: readonly string[];
}

export const COMPLIANCE_RULES: readonly ComplianceRule[] = [
  {
    code: "financing.bnpl_provider",
    category: "financing",
    severity: "error",
    message: "Buy-now-pay-later and financing providers must not be promoted in tattoo ads.",
    patterns: [
      "klarna",
      "afterpay",
      "affirm",
      "sezzle",
      "zip\\s*pay",
      "quadpay",
      "paypal\\s+pay\\s+in\\s+\\d+",
      "pay\\s+in\\s+(?:2|3|4|four)(?:\\s+(?:interest\\s+free\\s+)?(?:payments|installments))?",
    ],
  },
  {
    code: "financing.hook",
    category: "financing",
    severity: "error",
    message: "Financing, payment-plan, and buy-now-pay-later hooks are not allowed.",
    patterns: [
      "buy\\s+now[\\s,-]+pay\\s+later",
      "bnpl",
      "pay\\s+later",
      "payment\\s+plans?",
      "installment\\s+plans?",
      "financing(?:\\s+(?:available|options|plans?))?",
      "financed",
      "\\d+(?:\\.\\d+)?\\s*%\\s*apr",
      "zero\\s+(?:percent|%)\\s+apr",
      "no\\s+interest",
      "interest\\s+free",
      "easy\\s+payments",
      "low\\s+monthly\\s+payments",
      "credit\\s+(?:available|options)",
    ],
  },
  {
    code: "guarantee.claim",
    category: "guarantee",
    severity: "error",
    message: "Guarantees and outcome promises are not allowed.",
    patterns: [
      "guarantee(?:d|s)?",
      "100\\s*%\\s*(?:satisfaction|happy|pain\\s*free|safe)",
      "satisfaction\\s+guaranteed",
      "money\\s+back",
      "risk\\s+free",
      "painless",
      "pain\\s+free",
      "no\\s+pain",
      "(?:won['’]?t|will\\s+not|never)\\s+regret",
      "no\\s+regrets?",
      "regret\\s+free",
    ],
  },
  {
    code: "personal_attribute.question",
    category: "personal_attribute",
    severity: "error",
    message: 'Questions like "Are you ..." imply a personal attribute of the viewer.',
    patterns: ["(?:are|aren['’]?t)\\s+(?:you|u)"],
  },
  {
    code: "personal_attribute.your_attribute",
    category: "personal_attribute",
    severity: "error",
    message: "Referring to the viewer's body, skin, weight, identity, or health implies a personal attribute.",
    patterns: [
      "your\\s+(?:body|skin|weight|ethnicity|race|religion|faith|health|medical\\s+condition|disability|age|gender|sexuality|insecurities|imperfections|flaws)",
      "(?:people|folks|someone|anyone)\\s+like\\s+you",
      "(?:ashamed|embarrassed|insecure|unhappy|self\\s+conscious)\\s+(?:of|about|with)\\s+your",
      "(?:tired|sick)\\s+of\\s+your",
    ],
  },
  {
    code: "before_after.comparison",
    category: "before_after",
    severity: "error",
    message: "Before/after comparisons are not allowed.",
    patterns: ["before\\s*(?:and|&|n|/|-)?\\s*after", "before\\s*/\\s*after"],
  },
  {
    code: "health_claim.medical",
    category: "health_claim",
    severity: "error",
    message: "Health, healing, scar-treatment, and medical claims are not allowed.",
    patterns: [
      "cover(?:s|ing)?\\s+(?:up\\s+)?(?:your\\s+)?scars?(?:\\s+safely)?",
      "scar\\s+(?:treatment|removal|therapy|cover(?:age)?)",
      "heal(?:s|ed|ing)?",
      "cure(?:s|d)?",
      "medical(?:ly)?(?:\\s+grade)?",
      "therapeutic",
      "therapy",
      "clinically\\s+(?:proven|tested)",
      "fda\\s+approved",
      "treat(?:s|ment)?\\s+(?:your\\s+)?(?:scars?|skin|acne|condition)",
    ],
  },
  {
    code: "age.reference",
    category: "age",
    severity: "warning",
    message: "Age-related wording: tattoo services are for adults; confirm the audience is 18+ and avoid appealing to minors.",
    patterns: [
      "minors?",
      "under\\s*18",
      "underage",
      "teens?",
      "teenagers?",
      "kids?",
      "children",
      "for\\s+all\\s+ages",
      "\\d+\\s*(?:years?\\s+old|yo|yrs?\\s+old)",
    ],
  },
  {
    code: "structure.missing_destination_url",
    category: "structure",
    severity: "error",
    message: "The draft has no destination URL.",
    patterns: [],
  },
  {
    code: "structure.missing_creative",
    category: "structure",
    severity: "error",
    message: "The draft has no creative (portfolio image).",
    patterns: [],
  },
];
