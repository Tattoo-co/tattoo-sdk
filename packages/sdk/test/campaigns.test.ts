import { describe, expect, it } from "vitest";
import {
  buildCampaignDraft,
  checkAdCompliance,
  sanitizeCopy,
  COMPLIANCE_RULES,
  DEFAULT_RADIUS_MILES,
  MAX_RADIUS_MILES,
  MIN_RADIUS_MILES,
  type Studio,
} from "../src/index.js";

const studio: Studio = {
  id: "studio:abc?ttcgid=xyz",
  name: "Ink House",
  city: "Miami",
  state: "FL",
  latitude: 25.7617,
  longitude: -80.1918,
  website: "https://inkhouse.example",
  specialties: ["fine line", "blackwork"],
  images: ["https://img.example/studio-1.jpg"],
};

const codes = (input: Parameters<typeof checkAdCompliance>[0]) => checkAdCompliance(input).issues.map((i) => i.code);

describe("checkAdCompliance: rules", () => {
  it.each([
    ["Pay with Klarna today", "financing.bnpl_provider"],
    ["Split it with Afterpay", "financing.bnpl_provider"],
    ["Affirm monthly", "financing.bnpl_provider"],
    ["Buy now, pay later", "financing.hook"],
    ["buy-now-pay-later available", "financing.hook"],
    ["Flexible payment plans", "financing.hook"],
    ["0% APR on all tattoos", "financing.hook"],
    ["Financing available", "financing.hook"],
    ["Guaranteed results", "guarantee.claim"],
    ["100% satisfaction", "guarantee.claim"],
    ["Painless tattoos", "guarantee.claim"],
    ["You won't regret it", "guarantee.claim"],
    ["Are you looking for ink?", "personal_attribute.question"],
    ["Love your skin again", "personal_attribute.your_attribute"],
    ["Worried about your weight?", "personal_attribute.your_attribute"],
    ["Made for people like you", "personal_attribute.your_attribute"],
    ["Before & After", "before_after.comparison"],
    ["before/after gallery", "before_after.comparison"],
    ["We cover scars safely", "health_claim.medical"],
    ["Helps your tattoo heal", "health_claim.medical"],
  ])("flags %j as %s", (copy, code) => {
    const result = checkAdCompliance(copy);
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain(code);
    const issue = result.issues.find((i) => i.code === code)!;
    expect(issue.severity).toBe("error");
    expect(issue.field).toBe("copy");
    expect(issue.match).toBeTruthy();
    expect(copy.toLowerCase()).toContain(issue.match!.toLowerCase());
  });

  it("reports age references as warnings that do not fail the check", () => {
    const result = checkAdCompliance("Not for minors");
    expect(result.issues.map((i) => i.code)).toContain("age.reference");
    expect(result.issues.every((i) => i.severity === "warning")).toBe(true);
    expect(result.ok).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(codes("KLARNA")).toContain("financing.bnpl_provider");
    expect(codes("gUaRaNtEeD")).toContain("guarantee.claim");
  });

  it("exposes a documented, data-driven rule table", () => {
    expect(COMPLIANCE_RULES.length).toBeGreaterThanOrEqual(8);
    for (const rule of COMPLIANCE_RULES) {
      expect(rule.code).toMatch(/^[a-z_]+\.[a-z0-9_]+$/);
      expect(rule.message.length).toBeGreaterThan(10);
      expect(["error", "warning"]).toContain(rule.severity);
    }
  });
});

describe("checkAdCompliance: false positives", () => {
  it.each([
    "Plan your design with our artists",
    "Planning a sleeve? Book a consultation",
    "Fine line tattoos in Miami",
    "Healthy skin starts with good aftercare tips",
    "Affirmation art and lettering",
    "Our plant wall and planters",
    "Your next tattoo starts here",
    "Book now",
    "Learn more",
    "Healthcare-inspired flash sheet",
  ])("does not flag %j", (copy) => {
    const errors = checkAdCompliance(copy).issues.filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
  });

  it("does not match substrings inside words", () => {
    expect(codes("healthcare")).toEqual([]);
    expect(codes("healthy")).toEqual([]);
    expect(codes("affirmations")).toEqual([]);
    expect(codes("kidskin")).toEqual([]);
  });
});

describe("checkAdCompliance: drafts and structure", () => {
  it("reports missing destination URL and missing creative as errors", () => {
    const result = checkAdCompliance({ status: "draft", copy: { headlines: ["Ink House"] }, destinationUrl: null, creatives: [] });
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => [i.code, i.field])).toEqual([
      ["structure.missing_destination_url", "destinationUrl"],
      ["structure.missing_creative", "creatives"],
    ]);
    expect(result.issues.every((i) => i.match === null)).toBe(true);
  });

  it("labels the field of each copy issue", () => {
    const result = checkAdCompliance({
      status: "draft",
      copy: { headlines: ["Ink House", "Guaranteed"], bodies: ["Pay later"], ctas: ["Book now"] },
      destinationUrl: "https://inkhouse.example",
      creatives: [{ imageUrl: "https://img.example/a.jpg" }],
    });
    expect(result.issues.map((i) => i.field).sort()).toEqual(["copy.bodies[0]", "copy.headlines[1]"]);
  });

  it("does not run structural checks on plain copy objects", () => {
    expect(checkAdCompliance({ headlines: ["Ink House"] })).toEqual({ ok: true, issues: [] });
  });

  it("is deterministic", () => {
    const a = checkAdCompliance("Klarna and guaranteed and Klarna");
    const b = checkAdCompliance("Klarna and guaranteed and Klarna");
    expect(a).toEqual(b);
  });
});

describe("sanitizeCopy", () => {
  it("drops failing candidates without rewriting the rest", () => {
    const out = sanitizeCopy({
      headlines: ["Ink House", "Guaranteed ink", "Plan your design"],
      bodies: ["Financing available", "Browse the portfolio"],
      ctas: ["Book now"],
    });
    expect(out.headlines).toEqual(["Ink House", "Plan your design"]);
    expect(out.bodies).toEqual(["Browse the portfolio"]);
    expect(out.ctas).toEqual(["Book now"]);
    expect(out.dropped.map((d) => d.text)).toEqual(["Guaranteed ink", "Financing available"]);
  });

  it("keeps candidates that only have warnings", () => {
    expect(sanitizeCopy({ headlines: ["Not for minors"] }).headlines).toEqual(["Not for minors"]);
  });
});

describe("buildCampaignDraft", () => {
  it("builds a plain JSON draft with status draft and no provider ids", () => {
    const draft = buildCampaignDraft({ studio });
    expect(draft.status).toBe("draft");
    expect(draft.studio).toEqual({ id: "studio:abc?ttcgid=xyz", name: "Ink House", city: "Miami", state: "FL" });
    expect(draft.geo).toEqual({
      type: "radius",
      latitude: 25.7617,
      longitude: -80.1918,
      radiusMiles: DEFAULT_RADIUS_MILES,
      requestedRadiusMiles: null,
      clamped: false,
    });
    expect(draft.destinationUrl).toBe("https://inkhouse.example/");
    expect(draft.creatives).toEqual([{ id: null, imageUrl: "https://img.example/studio-1.jpg", title: null, consent: null }]);
    expect(draft.copy.headlines.length).toBeGreaterThan(0);
    expect(draft.copy.ctas).toEqual(["Book now", "Learn more"]);
    expect(draft.compliance).toEqual({ ok: true, issues: [] });
    const json = JSON.stringify(draft);
    expect(JSON.parse(json)).toEqual(draft);
    expect(json).not.toMatch(/whop|meta_|facebook|ad_account|campaign_id|adset/i);
  });

  it("is deterministic", () => {
    expect(buildCampaignDraft({ studio, radiusMiles: 12 })).toEqual(buildCampaignDraft({ studio, radiusMiles: 12 }));
  });

  it.each([
    [0.2, MIN_RADIUS_MILES],
    [-5, MIN_RADIUS_MILES],
    [0, MIN_RADIUS_MILES],
    [500, MAX_RADIUS_MILES],
    [25, 25],
    [1, 1],
    [50, 50],
  ])("clamps radius %d mi to %d mi", (input, expected) => {
    const draft = buildCampaignDraft({ studio, radiusMiles: input });
    expect(draft.geo?.radiusMiles).toBe(expected);
    expect(draft.geo?.requestedRadiusMiles).toBe(input);
    expect(draft.geo?.clamped).toBe(input !== expected);
  });

  it("uses the default radius for non-finite input", () => {
    const draft = buildCampaignDraft({ studio, radiusMiles: Number.NaN });
    expect(draft.geo?.radiusMiles).toBe(DEFAULT_RADIUS_MILES);
  });

  it("omits geo when coordinates are missing or invalid", () => {
    const draft = buildCampaignDraft({ studio: { ...studio, latitude: null, longitude: null } });
    expect(draft.geo).toBeNull();
    expect(draft.notes.some((n) => n.includes("latitude"))).toBe(true);
    expect(buildCampaignDraft({ studio: { ...studio, latitude: 120 } }).geo).toBeNull();
  });

  it("prefers portfolio items with consent/approved metadata and excludes revoked ones", () => {
    const draft = buildCampaignDraft({
      studio,
      portfolio: [
        { id: "d1", image_url: "https://img.example/1.jpg" },
        { id: "d2", image_url: "https://img.example/2.jpg", consentLevel: "marketing_ok", title: "Rose" },
        { id: "d3", image_url: "https://img.example/3.jpg", consentLevel: "revoked" },
        { id: "d4", image_url: "https://img.example/4.jpg", approved: true },
        { id: "d5", title: "No image" },
      ],
    });
    expect(draft.creatives.map((c) => c.id)).toEqual(["d2", "d4"]);
    expect(draft.creatives[0]).toEqual({ id: "d2", imageUrl: "https://img.example/2.jpg", title: "Rose", consent: "marketing_ok" });
  });

  it("never invents creatives", () => {
    const draft = buildCampaignDraft({ studio: { ...studio, images: [] }, portfolio: [] });
    expect(draft.creatives).toEqual([]);
    expect(draft.compliance.ok).toBe(false);
    expect(draft.compliance.issues.map((i) => i.code)).toContain("structure.missing_creative");
  });

  it("flags a missing destination URL", () => {
    const draft = buildCampaignDraft({ studio: { ...studio, website: null } });
    expect(draft.destinationUrl).toBeNull();
    expect(draft.compliance.issues.map((i) => i.code)).toContain("structure.missing_destination_url");
  });

  it("normalizes a bare website domain and rejects non-http URLs", () => {
    expect(buildCampaignDraft({ studio: { ...studio, website: "inkhouse.example" } }).destinationUrl).toBe("https://inkhouse.example/");
    expect(buildCampaignDraft({ studio: { ...studio, website: "javascript:alert(1)" } }).destinationUrl).toBeNull();
  });

  it("drops supplied copy candidates that fail compliance and records them", () => {
    const draft = buildCampaignDraft({
      studio,
      copy: { headlines: ["Ink House", "Guaranteed tattoos"], bodies: ["Pay with Klarna", "Plan your design with us"] },
    });
    expect(draft.copy.headlines).toEqual(["Ink House"]);
    expect(draft.copy.bodies).toEqual(["Plan your design with us"]);
    expect(draft.droppedCopy.map((d) => d.text)).toEqual(["Guaranteed tattoos", "Pay with Klarna"]);
    expect(draft.compliance.ok).toBe(true);
    expect(draft.compliance.issues.every((i) => i.severity === "warning")).toBe(true);
    expect(draft.compliance.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["guarantee.claim", "financing.bnpl_provider"]));
  });

  it("can keep failing copy so compliance reports the errors", () => {
    const draft = buildCampaignDraft({ studio, copy: "Financing available", keepFailingCopy: true });
    expect(draft.copy.bodies).toEqual(["Financing available"]);
    expect(draft.compliance.ok).toBe(false);
  });

  it("normalizes budget and objective", () => {
    expect(buildCampaignDraft({ studio, budget: 20 }).budget).toEqual({ amount: 20, currency: "USD", period: "daily" });
    expect(buildCampaignDraft({ studio, budget: { amount: 300, currency: "eur", period: "lifetime" }, objective: "bookings" })).toMatchObject({
      budget: { amount: 300, currency: "EUR", period: "lifetime" },
      objective: "bookings",
    });
    expect(buildCampaignDraft({ studio, budget: -1 }).budget).toBeNull();
  });

  it("requires a studio", () => {
    expect(() => buildCampaignDraft({} as never)).toThrow(TypeError);
  });
});
