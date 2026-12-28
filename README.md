# tattoo-sdk

Official TypeScript SDK and standalone MCP server for the [Tattoo API](https://tattoo.dev).

| Package | What it is |
| --- | --- |
| [`@tattoo-dev/sdk`](packages/sdk) | Zero-dependency TypeScript client (native `fetch`, Node 18+) for studios, artists, designs, and search, with Saved Catalog (`catalog_id`) and placement-disclosure types. |
| [`@tattoo-dev/mcp`](packages/mcp) | Standalone, read-only [Model Context Protocol](https://modelcontextprotocol.io) server (`tattoo-mcp`) for Cursor, Claude Desktop, and other MCP clients. Wraps `@tattoo-dev/sdk`. |

Both packages are MIT licensed and contain only client code. They call the public Tattoo API over HTTPS.

## API access

- Canonical API origin: `https://api.tattooapi.com` (resource routes under `/api/v1`).
- **Public, no credential:** health checks and studio discovery (`GET /api/v1/studios`).
- **Approved credential required:** artists, unified search, designs, and studio detail currently return `401` without an approved partner key. Get access through [partners.tattoo.dev](https://partners.tattoo.dev).
- Docs: [docs.tattoo.dev](https://docs.tattoo.dev).

## TypeScript SDK

```bash
npm install @tattoo-dev/sdk
```

> Until the packages are published to npm, install from this repository or use the MCP server from a local build (see [Local development](#local-development)).

### Search studios

```ts
import { createTattooClient } from "@tattoo-dev/sdk";

const tattoo = createTattooClient(); // https://api.tattooapi.com

const studios = await tattoo.listStudios({ city: "Miami", limit: 5 });
for (const studio of studios.data) {
  console.log(studio.id, studio.name, studio.city);
}
```

### Search artists (approved credential)

```ts
const tattoo = createTattooClient({ apiKey: process.env.TATTOO_API_KEY });

const artists = await tattoo.listArtists({ search: "irezumi", limit: 10 });
const results = await tattoo.search({ q: "rose", type: "all", styles: ["traditional"] });
```

Send a bearer token instead with `createTattooClient({ accessToken })`.

### Saved Catalogs (`catalog_id`)

Partners can save a catalog (geo, styles, consent level) in the partner console and reuse it by id. Pass `catalog_id` (or the nested `catalog: { catalog_id }`) to studio, artist, and search calls:

```ts
const scoped = await tattoo.listStudios({ catalog_id: "cat_xxxxxxxxxxxxxxxxxxxxxx" });

if (scoped.catalog) {
  // applied: true  -> the catalog's overrides were applied
  // applied: false -> unknown or unauthorized catalog; organic results are returned (never an error)
  console.log(scoped.catalog.status, scoped.catalog.message);
}
```

A catalog only applies when the caller authenticates as the partner that owns it. Catalog-scoped responses are marked `Cache-Control: private, no-store`; do not store them in shared caches.

### Placement disclosures

When an owned catalog has opted in to promoted placements and the result qualifies, a studio or artist result carries a `placement` object. Organic results omit `placement` entirely.

```ts
import { disclosureLabel, isPromoted } from "@tattoo-dev/sdk";

for (const studio of scoped.data) {
  if (isPromoted(studio)) {
    // Show this label next to the result itself, and disclose the paid
    // relationship before the user books or requests a quote.
    console.log(`[${disclosureLabel(studio)}] ${studio.name}`);
    console.log(studio.placement.disclosure.statement);
  } else {
    console.log(studio.name);
  }
}
```

Disclosure rules for calling agents (draft, pending legal review):

1. Label every promoted result distinctly (for example "Sponsored" or "Ad") next to the result itself.
2. State the paid relationship, and that a commission may be earned, before the user acts.
3. Never bury the disclosure in a footer, terms, or policy page, or behind a hover or tooltip only.
4. Make no misleading claims about promoted results.
5. Keep promoted results visually distinguishable from organic results.
6. Do not cache or reuse placement or disclosure data across requests.

### Opaque IDs

IDs are opaque and may carry attribution, for example `studio:abc?ttcgid=...`. The SDK encodes every ID as exactly one path component (`encodeURIComponent`), so `?`, `#`, `/`, and `&` inside an ID never change the request. Pass IDs back exactly as you received them.

### Errors and metadata

```ts
import { TattooApiError } from "@tattoo-dev/sdk";

try {
  await tattoo.listArtists();
} catch (error) {
  if (error instanceof TattooApiError) console.error(error.status, error.code, error.message);
}

const { data, meta } = await tattoo.listStudiosWithMeta({ catalog_id: "cat_..." });
console.log(meta.cacheControl, meta.dataUse);
```

### SDK methods

| Method | Endpoint | Auth |
| --- | --- | --- |
| `health()`, `healthLive()` | `GET /health`, `GET /health/live` | Public |
| `listStudios(params)` | `GET /api/v1/studios` | Public |
| `getStudio(id)` | `GET /api/v1/studios/{id}` | Approved credential |
| `listArtists(params)` | `GET /api/v1/artists` | Approved credential |
| `getArtist(id)` | `GET /api/v1/artists/{id}` | Approved credential |
| `search(params)` | `GET /api/v1/search` | Approved credential |
| `listDesigns(params)`, `getDesign(id)` | `GET /api/v1/designs`, `GET /api/v1/designs/{id}` | Approved credential |

`listStudios`, `listArtists`, and `search` accept `catalog_id`. `*WithMeta` variants also return response headers (`cacheControl`, `vary`, `dataUse`).

## MCP server

```bash
npx -y @tattoo-dev/mcp
```

The server speaks stdio by default.

### Cursor

`.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "tattoo": {
      "command": "npx",
      "args": ["-y", "@tattoo-dev/mcp"],
      "env": {
        "TATTOO_API_KEY": "YOUR_PARTNER_API_KEY"
      }
    }
  }
}
```

### Claude Desktop

`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "tattoo": {
      "command": "npx",
      "args": ["-y", "@tattoo-dev/mcp"],
      "env": {
        "TATTOO_API_KEY": "YOUR_PARTNER_API_KEY",
        "TATTOO_API_BASE_URL": "https://api.tattooapi.com"
      }
    }
  }
}
```

`TATTOO_API_KEY` is optional for studio search and required for artist, search, and detail tools.

### Streamable HTTP

```bash
npx -y @tattoo-dev/mcp --http --port 3333
# POST http://127.0.0.1:3333/mcp   (stateless; GET /healthz for liveness)
```

### MCP tools

| Tool | Description | Key arguments |
| --- | --- | --- |
| `search_studios` | Search the studio directory (public). | `query`, `city`, `state`, `latitude`, `longitude`, `radius`, `page`, `limit`, `catalog_id` / `catalog.catalog_id` |
| `search_artists` | Search the artist directory (approved credential). | `query`, `studio_id`, `specialty`, `page`, `limit`, `catalog_id` / `catalog.catalog_id` |
| `get_studio` | Fetch one studio by opaque id. | `id` |
| `get_artist` | Fetch one artist by opaque id (approved credential). | `id` |
| `search_tattoo_catalog` | Unified search across artists, studios, and designs (approved credential). | `query`, `type`, `city`, `state`, `country`, `styles`, `specialties`, `min_rating`, `verified_only`, `page`, `limit`, `catalog_id` / `catalog.catalog_id` |
| `check_ad_copy_compliance` | Local tattoo ad-copy / draft compliance pre-check. No network calls, no writes. | `copy`, `headlines`, `bodies`, `ctas`, `check_draft_structure`, `destination_url`, `creatives` |

All tools are read-only. Each result returns a short text summary plus the full JSON response (also as `structuredContent`). API errors are returned as tool errors with the HTTP status.

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `TATTOO_API_KEY` | unset | Partner API key, sent as `X-API-Key`. |
| `TATTOO_ACCESS_TOKEN` | unset | Bearer access token, alternative to `TATTOO_API_KEY`. |
| `TATTOO_API_BASE_URL` | `https://api.tattooapi.com` | API origin. |
| `PORT` | `3333` | HTTP port in `--http` mode. |

## Campaign drafts and ad-compliance pre-check

`@tattoo-dev/sdk` includes a local, provider-agnostic campaign-draft builder and a tattoo ad-compliance pre-check. Both are pure functions: no network calls, no runtime dependencies, and no secrets.

> **Drafts only. Launching ads happens server-side on Tattoo API; this package never holds ad-platform keys.**

```ts
import { buildCampaignDraft, checkAdCompliance, sanitizeCopy } from "@tattoo-dev/sdk";

const { data: studio } = await tattoo.getStudio("studio_123"); // optional; any Studio object works

const draft = buildCampaignDraft({
  studio,
  portfolio: [
    { id: "d1", image_url: "https://cdn.example/1.jpg", consentLevel: "marketing_ok" },
    { id: "d2", image_url: "https://cdn.example/2.jpg" },
  ],
  radiusMiles: 15,
  budget: 25, // USD per day by default
});

draft.status;         // "draft"
draft.geo;            // { type: "radius", latitude, longitude, radiusMiles, ... } or null without coordinates
draft.creatives;      // portfolio picks; consented/approved items preferred, revoked items excluded, nothing invented
draft.copy;           // { headlines, bodies, ctas } candidates (failing candidates are dropped into draft.droppedCopy)
draft.destinationUrl; // from studio.website
draft.compliance;     // { ok, issues: [{ code, severity, field, message, match }] }

checkAdCompliance("Financing available with Klarna"); // { ok: false, issues: [...] }
sanitizeCopy({ headlines: ["Guaranteed ink", "Ink House"] }).headlines; // ["Ink House"]
```

Radius defaults to 10 miles and is clamped to 1-50 miles. The draft never contains provider-specific IDs.

### Compliance rules

Rules live in the exported `COMPLIANCE_RULES` table. Matching is case-insensitive and word-bounded, so "plan your design" does not trip the financing rules and "health" does not trip "heal".

| Code | Severity | Flags |
| --- | --- | --- |
| `financing.bnpl_provider` | error | Klarna, Afterpay, Affirm, Sezzle, Quadpay, "pay in 4" |
| `financing.hook` | error | buy now pay later, BNPL, pay later, payment plans, installment plans, financing, "0% APR", no interest, interest free |
| `guarantee.claim` | error | guaranteed, 100% satisfaction, money back, risk free, painless, pain free, won't regret |
| `personal_attribute.question` | error | "Are you ...", "Do you have/struggle ..." |
| `personal_attribute.your_attribute` | error | your body/skin/weight/ethnicity/religion/health, "people like you", "insecure about your ..." |
| `before_after.comparison` | error | before and after, before/after, before & after |
| `health_claim.medical` | error | cover scars, scar treatment, heal/healing, cure, medical, therapy, clinically proven |
| `age.reference` | warning | minors, under 18, teens, kids, children, "N years old" (confirm an 18+ audience) |
| `structure.missing_destination_url` | error | draft has no destination URL |
| `structure.missing_creative` | error | draft has no creative |

`ok` is `false` only when there is at least one `error`; warnings do not fail a check. The pre-check is a screen, not legal advice or an ad-platform review.

The MCP server adds one local, read-only tool, `check_ad_copy_compliance`, which runs the same check in-process and makes no network calls. It cannot create, launch, or spend on ads.

## Local development

Requires Node 18.17 or newer.

```bash
git clone https://github.com/Tattoo-co/tattoo-sdk.git
cd tattoo-sdk
npm install
npm run typecheck
npm test
npm run build

# Run the MCP server from the local build
node packages/mcp/dist/cli.js
```

## Data use

Use Tattoo API data under the Tattoo API terms: no bulk harvesting or scraping, no model training on the data or media without written consent, no redistribution or resale, and respect rate limits. See [docs.tattoo.dev](https://docs.tattoo.dev).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Tattoo Company
