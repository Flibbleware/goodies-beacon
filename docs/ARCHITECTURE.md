# Goodies Beacon — Architecture Plan

*A self-hosted beacon for the goodies you are hunting: it watches the marketplaces so you do not have to.*

Version 1.57 — 12 December 2026. Written from the agreed requirements; this is the reference for the development plan that follows.

---

## 1. What we are building

Goodies Beacon is a self-hosted, open-source "wanted list" for collectors. You describe an item to an AI interviewer, which asks questions until the criteria are unambiguous and then freezes an agreed **wanted spec** (text criteria, search queries, price range, reference images). Goodies Beacon polls marketplaces on a schedule, an AI reviewer inspects every new listing (title, description, photos) against the spec, and you get an email for real matches — immediately, or in an 8am digest. Anything the reviewer cannot decide is surfaced, not hidden. Everything the reviewer rejected is visible in the web UI so you can audit it, challenge it, and have your challenge folded back into the spec.

It is single-user, runs from one `docker compose up`, and every marketplace and AI credential is supplied by whoever runs the instance.

### Agreed requirements (condensed)

| Area | Decision |
|---|---|
| Sources, v1 | eBay (any marketplace, chosen per search plan), Vinted (UK, EU domains if practical, chosen per plan), Yahoo! Auctions JP, Mercari JP. Which sources an item uses, and in which regions, is configured per item. Facebook Marketplace and Gumtree deferred. |
| Shipping | Do **not** filter out listings that don't ship to the UK; show "ships to UK: yes / no / unknown". |
| Listing types | Auction and fixed price both; notify on first sight, no ending-soon reminders. |
| Price | Optional per-item range in GBP — a minimum, a maximum, either or neither — with conversion from USD/EUR/JPY; "any price" allowed. The maximum applies to every listing, an auction by its current bid; the minimum to fixed prices only, since a bid only rises (v1.55). |
| Language | Anything shown to you is in English; Japanese listings get an English summary. |
| Notifications | Per item, and separately for matches and possible (uncertain) matches: real-time email, daily digest, or none (v1.55). Digest at 08:00 Europe/London covering the previous 24h. Delivery over generic SMTP. |
| Uncertainty | Quantifiable criteria (visible damage vs "no damage") are hard pass/fail. Non-quantifiable evidence ("manuals not shown, not mentioned") is surfaced as *uncertain* rather than rejected. Per-criterion behaviour can be hardened later. |
| Grading | User-defined grading scales (e.g. poor → mint for big-box PC games, with example images) attached to a category and applied to a wanted item manually. |
| Relists | Show again in v1, with a "seen before" flag; suppression is a later toggle. |
| Feedback | "Not a match" / "Challenge rejection" with a note → immediate re-review with the note as context → offer to fold the note into the spec permanently. |
| Spec creation | Chat interview inside the web app. Reference image from upload, from early search results, or from web image search. Amend at any time in plain English. |
| Polling | Configurable; default 3×/day, per-item override. |
| Existing listings | Optional one-off backfill of what is listed right now when an item is agreed, plus an on-demand "Scan current listings" button. Results go to the item page and one summary email, never real-time emails. |
| Images | Reference images (labelled variants) and grading example images can be added at any time; each addition creates a new spec version. |
| Transparency | The agreed spec is structured data, rendered in full and editable directly; every verdict shows per-criterion evidence and the exact prompt sent. |
| Settings vs criteria | Anything with a bounded set of values is a typed field on the item; free-text criteria are reserved for judgement calls that need reading or looking. |
| Wish list | A lightweight list beside the wanted items: a label, an optional category of the owner's own (made in Settings, each with an icon and a colour), free-text tags and an optional search link opened by hand. No polling and no AI; a wish is promoted to a wanted item when it is worth watching. |
| Searching | Search broad, judge narrow. An item holds many search plans across sources (e.g. "macintosh", "mac performa", "power macintosh" on eBay GB and US, plus Japanese keywords on Yahoo/Mercari); queries are editable at any time and each shows its own stats. The reviewer does the narrowing. |
| Retention | Candidates auto-deleted after 30 days unless marked *retain*. |
| Sold listings | Every match and uncertain listing is checked every two hours while it is still for sale; one the marketplace confirms sold is marked *Sold* in red beside its verdict, and one merely gone — ended unsold, withdrawn — *Ended* (v1.56). No email. |
| Hosting | Docker Compose on a VPS or home machine; the scraping worker can run on a different machine from the core. |
| AI | Provider-swappable by config. Target ≈ $30–50/month. |
| Auth | Single user, password protected. |
| Stack | TypeScript end to end. |

---

## 2. Source feasibility

This is the part that decides how reliable Goodies Beacon is, so it is stated plainly. "Spike" means a throwaway script in Phase 1 that confirms the finding from both a VPS and a home connection before we build the real adapter.

| Source | Access method | Reliability | Datacenter (VPS) IP | Notes |
|---|---|---|---|---|
| **eBay** | Official Browse API (`item_summary/search`, `item/{id}`), application token via client-credentials. | High — supported, versioned, documented. | Fine. | Marketplace chosen per request with the `X-EBAY-C-MARKETPLACE-ID` header (`EBAY_GB`, `EBAY_US`, `EBAY_DE`…). `sort=newlyListed`, filters for `buyingOptions`, `itemLocationCountry`, `price`, `conditions`, `itemStartDate`. Search returns title, price, thumbnail + `additionalImages`, location, `itemCreationDate`; `getItem` returns the full HTML description and full-size images. Quota measured by S1-01 at **5,000 Browse calls a day**, resetting 07:00 UTC — far more than we need. `itemLocationCountry` takes one value only; the `{A|B}` set form is accepted and silently ignored, so one country per plan. An auction's `price` is `null`, with the value in `currentBidPrice`. `shipToLocations` is `getItem`-only, so ships-to-UK is known only after enrichment. A production keyset is self-service, but it is issued **disabled**: S1-01 found that every call fails until the app either subscribes to Marketplace Account Deletion/Closure Notifications or claims the exemption for not persisting eBay user data. Goodies Beacon claims the exemption, which is why §4 stores a seller *hash* and never the username. See `docs/SPIKES.md`. |
| **Vinted** | No public API. The site's own JSON catalog endpoint, called with a session cookie obtained from the homepage. Playwright as fallback. | Medium. Protected by DataDome (TLS fingerprinting + behaviour scoring). | **Effectively blocked.** DataDome flags AWS/GCP/Hetzner-style ranges within the first requests regardless of rate. | Works from residential IPs at low rates with a persisted DataDome cookie. Each country domain (`vinted.co.uk`, `vinted.fr`, `vinted.de`…) is a separate backend and session, so EU coverage is a list of domains in config, not extra code — it just multiplies request volume. Spike also checks whether `vinted.co.uk` already surfaces EU sellers shipping to the UK, which would make extra domains unnecessary. |
| **Yahoo! Auctions JP** | HTML search page (`auctions.yahoo.co.jp/search/search?p=…&s1=new&o1=d`) + item page for description and images. | Medium-high. Plain HTML, light bot protection at low rates. | Fine in practice. | No login needed for search. Item descriptions are Japanese; the reviewer model reads them natively and writes the English summary, so no separate translation service. |
| **Mercari JP** | The site's internal search API (`api.mercari.jp` `entities:search`), which requires a per-request DPoP-signed JWT — a well-known technique used by every existing Mercari scraper. | Medium. Works today; Mercari can change the signing scheme. | Fine in practice. | Isolated in one adapter so a break is a one-file fix. |
| Facebook Marketplace | Logged-in browser session only; hostile to automation; risks the account. | Low. | Blocked. | Deferred. If added later, it runs only as a home worker using a dedicated Facebook account. |
| Gumtree | HTML scraping, no login. | Medium. | Probably fine. | Deferred; cheap to add once the adapter contract exists. |

**The VPS question, answered directly.** eBay, Yahoo Auctions and Mercari are fine from a VPS. Vinted is not: DataDome's decision is driven by *where the request comes from* (datacenter IP ranges, TLS fingerprint), not primarily by how often you ask, so even twice a day from a VPS will be blocked. From a home connection at 2–3 polls per day with a reused session cookie it should be fine. Because the worker is a separate container that only needs a database connection, you can run the core on the VPS and the Vinted worker at home (over Tailscale, see §11), or run everything at home. A third option is a residential proxy for the Vinted worker only, which is a single URL in Settings (see §5) and costs well under £1 a month at Goodies Beacon's traffic. The design supports all three; the Phase 1 spike tests Vinted from the VPS with and without a proxy so the choice is made on evidence.

**Legal note for the README.** Scraping personal-use, low-volume, public listing pages is common practice but may contravene a site's terms of service. Goodies Beacon ships with conservative default rates, never bypasses logins, and each user runs it under their own accounts and responsibility.

---

## 3. System overview

```
                         ┌──────────────────────────────────────────────────┐
                         │                    Web UI (React)                │
                         │  Wanted items · Interview chat · Candidates &    │
                         │  verdicts · Grading scales · Settings · Costs    │
                         └───────────────────────┬──────────────────────────┘
                                                 │ HTTPS (Caddy, auto-TLS)
                         ┌───────────────────────▼──────────────────────────┐
                         │                 API (Node, Hono)                 │
                         │  auth · REST/JSON · SSE for chat streaming ·     │
                         │  interviewer agent · enqueues jobs               │
                         └───────────────────────┬──────────────────────────┘
                                                 │
                    ┌────────────────────────────▼─────────────────────────┐
                    │              PostgreSQL  (data + pg-boss queues)       │
                    └───┬────────────────────────────────────────────┬──────┘
                        │                                            │
        ┌───────────────▼────────────────┐          ┌────────────────▼─────────────────┐
        │  Worker: sources               │          │  Worker: review                  │
        │  runs SourceAdapters on        │  new     │  dedupe → hard filters →         │
        │  schedule; normalises listings │ ───────► │  text pre-filter → enrich →      │
        │  (can run on another machine)  │ listings │  vision review → verdict         │
        └───────────────┬────────────────┘          └────────────────┬─────────────────┘
                        │                                            │
                 eBay API · Vinted ·                         ┌───────▼────────┐
                 Yahoo JP · Mercari JP                       │ Notifier       │
                                                             │ real-time +    │
                                                             │ 08:00 digest   │
                                                             │ via SMTP       │
                                                             └────────────────┘
```

One Docker image, three roles selected by `ROLE=api|worker|all`. Small installs run `all` in one container; the split exists so the sources worker can live on a residential connection.

Components:

**API** — Hono on Node. Serves the built React app, JSON endpoints, and Server-Sent Events for the interview chat. Owns the interviewer agent because it is conversational and user-facing. Enqueues polling and review jobs.

**Sources worker** — Runs each `SourceAdapter` on its schedule, converts results to a normalised `Listing`, inserts new ones, and enqueues review jobs. Contains Playwright for the adapters that need a browser.

**Review worker** — Runs the matching pipeline (§7) and writes `Verdict`s. Calls the AI provider. Enqueues notifications.

**Notifier** — Sends real-time emails and the 08:00 digest. Part of the review worker process; separated logically.

**PostgreSQL** — All state, plus job queues via `pg-boss` (so no Redis). Photos are stored on a Docker volume, downscaled, referenced by path.

**Caddy** — Reverse proxy with automatic HTTPS, for a public hostname or a Tailscale name alike. Not optional: the session cookie is `Secure` (§12), so a browser reached over plain HTTP discards it and nobody can sign in.

---

## 4. Domain model

Names below are the tables/entities; types are illustrative.

**WantedItem** — `id, title, status (draft|active|paused|found|archived), categoryId?, displayImageId?, matchNotifications (email|digest|none), uncertainNotifications (email|digest|none), pollEvery (ISO 8601 duration, nullable → global default), gradingScaleId?, minimumGrade?, currentSpecVersionId, createdAt`. `categoryId` (v1.37, P1-20; a reference from v1.39, P1-22) points at one of the owner's Categories, shared with the wish list so the two lists sort a collection the same way; it lives on the item beside the title rather than in the spec, because nothing searches or judges by it, and null is uncategorised. `displayImageId` (v1.42, P1-25) is the picture on the item's card in the list — one of the spec's reference images, or an upload used for nothing else — and references a media row with `on delete set null`. It is on the item for the reason the category is, and one more: the pipeline reads the spec and nothing else, so a photo chosen to look good on a shelf has no route into a review prompt however it was chosen. A reference image that is also the display image is still sent, because it is a reference image.

**The title, status, category and display image are the item's own fields, and changing them writes no version** (v1.42, P1-25). None of them is read by a search or a review, and the history exists to answer "what changed about what it looks for" — which a version per rename would bury, since a spec version does not even record the title, so each one would be a copy of the last. Pausing has always worked this way (P1-14); until v1.42 the other three were saved through the spec save and wrote a version only because they shared its path. A change that touches both — a rename alongside a new summary — travels with the version that saves the spec.

**An item becomes active only when its spec can poll** (v1.43, P1-26): at least one criterion, and at least one enabled search plan on a marketplace `settings.sources` switches on. Without a plan nothing is searched; without a criterion the rules of §7 step 6 have nothing to fail, so every listing the pre-filter keeps is a match. The settings all have defaults and reference images are optional, so neither is asked for. `readinessGaps` in the core domain is the one statement of the rule: the item page marks each gap beside its section and offers Active in its status only once there are none, and the store refuses any create, save or patch that would make a not-yet-active item active while one remains. An item already active is not stopped by an edit — the rule guards becoming active, not staying so. This field was a Postgres interval until v1.26; it holds the same ISO 8601 vocabulary `SpecSettings.pollEvery` uses, because the two are one field in the UI and a value that parsed one way in JSONB and another in a column is a bug waiting for whoever writes the second editor.

**Those five fields are a projection of the spec, not a second opinion.** `matchNotifications`, `uncertainNotifications`, `pollEvery`, `gradingScaleId` and `minimumGrade` appear here *and* in `SpecSettings`, and v1.32 settles which wins: the spec version is what is edited and every save rewrites these columns from it. They exist as columns because that is what the runtime reads — the scheduler takes `pollEvery` from the item row (§6) and the review pipeline takes the two notification settings from it (§10; one `notificationMode` until v1.55), neither of them wanting to parse a JSONB document to answer a question asked of every plan and every candidate. P1-13 found the gap: an editor that wrote only the document would leave an item whose spec said `email` beside a column still saying `digest`, which reads as correct in the UI and emails nobody. Anything that writes a spec version — the manual editor, and the interviewer in Phase 3 — writes both, through the same function.

**WantedSpecVersion** — Immutable. `id, wantedItemId, version, createdBy (interview|amendment|challenge|manual_edit|image_added), summary, settings, criteria[], searchPlans[], referenceImages[], changeNote`. Every change — a chat amendment, a direct edit in the form, or adding an image — creates a new version; a verdict records which version judged it, so "why did it reject this in July" is always answerable, and any two versions can be diffed in the UI.

The **settings vs criteria rule.** `settings` holds everything with a bounded set of values and is rendered as toggles, dropdowns and number fields; `criteria` holds only judgement calls that require reading the description or looking at the photos. The interviewer's `propose_spec` tool is typed to this split, so it cannot express "under £150" or "UK only" as a criterion.

**There is deliberately no linter matching criteria text against prices, countries or listing types.** Earlier versions of this document called for one; P1-02 dropped it, and the reasoning is worth keeping because it will look like an omission otherwise. Nothing about those values is loose: `priceRange` is `{ min, max, currency: 'GBP' }` — a literal, so another currency is a parse error — `listingTypes` is an enum, `conditionCategory` and `shipsToUk` are enums, and a region is a typed field on the search plan. Every one is a hard filter or a source-side filter that runs before a model is called (§7 step 2), because the sources return these predictably: S1-01 measured `price`, `itemLocation.country` and `buyingOptions` as structured on every eBay response. The *only* way a price reaches a criterion is someone hand-typing one into P1-13's raw JSON editor, and two later deliverables close that — the typed form (P1-18, brought into Phase 1) gives the price its own number fields, and Phase 3's `propose_spec` is typed so the agent cannot emit it. A regular expression over English was never going to be a third guard worth its false positives: "the £10 budget re-release" is a legitimate criterion, and warnings nobody trusts are warnings nobody reads.

One check does survive, and it is not pattern matching: a criterion that is `hard` but not `quantifiable` is flagged, because it compares two typed fields and cannot misfire. `hard` sounds like the careful choice, which is the trap — it rejects outright, so evidence the photos cannot settle rejects a listing on a blurry image as readily as on a real fault, where `soft` would surface it as uncertain. It is legal and stays legal; the spec saves with a warning beside it.

```ts
type SpecSettings = {
  sources: SourceId[];                          // on/off switch per marketplace for this item;
                                                // region is chosen per search plan (see below)
  listingTypes: ('auction' | 'fixed')[];
  priceRange: { min: number | null; max: number | null; currency: 'GBP' };
                                                // null min is none, null max any price (v1.55;
                                                // `priceCeiling` before, read as the max)
  shipsToUk: 'show_all' | 'flag' | 'only';     // v1 default 'show_all' with the flag shown
  conditionCategory: 'any' | 'new' | 'used' | 'for_parts';   // mapped to source filters where they exist
  gradingScaleId: string | null; minimumGrade: string | null;
  negativeKeywords: string[];
  excludedCountries: CountryCode[];             // ISO 3166-1 alpha-2; sellers there are rejected (v1.53)
  sellerCountry: CountryCode | null;            // every plan asks its source for these sellers alone,
                                                // unless the plan names its own (v1.54)
  matchNotifications: 'email' | 'digest' | 'none';     // each verdict its own way (v1.55;
  uncertainNotifications: 'email' | 'digest' | 'none'; // one `notificationMode` before, read as both)
  pollEvery: Duration | null;                   // null = global default
  relists: 'show' | 'suppress';                 // v1 default 'show'
  defaultOnUnknown: 'surface' | 'reject';       // per-criterion override still allowed
  backfill: { enabled: boolean; depth: 'top_50' | 'top_200' | 'last_30_days' };
};

type ReferenceImage = { id: string; path: string; label: string; addedAt: Date };
```

```ts
type Criterion = {
  id: string;                 // stable across versions when unchanged
  text: string;               // "Big box (not jewel case) release"
  kind: 'hard' | 'soft';      // hard fail → reject; soft fail → uncertain
  quantifiable: boolean;      // can photos/text settle it definitively?
  onUnknown: 'surface' | 'reject';  // default 'surface' (requirement 8/9)
  shared?: string;            // the SharedCriterion this is a copy of (v1.44), by its key
};

type SearchPlan = {
  id: string;
  source: 'ebay' | 'vinted' | 'yahoo_auctions_jp' | 'mercari_jp';
  query: string;              // "carmageddon", "mac performa", "カーマゲドン"
  region: string;             // where to search, in the source's own terms (below)
  options: Record<string, unknown>; // other adapter-specific filters: category, condition, item-location country
  enabled: boolean;           // pause a query without deleting it
  watermark: Date | null;     // newest listing actually processed; never skips ahead
};
```

**Region lives on the search plan, and nowhere else.** A plan is "this query, on this source, in this region", so the region is a field of the plan in the source's own vocabulary: for eBay a marketplace id (`EBAY_GB`, `EBAY_US`, `EBAY_DE`…, one plan per marketplace), for Vinted a domain (`vinted.co.uk`, `vinted.fr`), for Yahoo! Auctions and Mercari a fixed `jp`. The item-level `settings.sources` list is only an on/off switch per marketplace, so pausing Vinted for an item disables its Vinted plans without deleting them. This makes every combination a plain list of rows in the plan table: "only eBay" is plans that are all eBay; "only eBay UK" is one plan on `EBAY_GB`; "eBay UK + eBay US + Vinted France" is three plans. eBay's `itemLocationCountry` filter ("sellers located in the UK", which is a different thing from "the UK eBay site") is an `options` entry on the plan, off by default because the reviewer reports ships-to-UK anyway. The interviewer asks "which marketplaces and regions?" once and writes the plans; the adapter's `describeSearchOptions()` tells the UI and the interviewer which regions and options each source supports.

**A region is one the source has, checked when it is saved** (v1.46, P1-29). The regions each source can search are a list in the core domain, `SOURCE_REGIONS` — eBay's nine marketplaces, each with a readable name — because the plan editor and the store both need it and neither can import an adapter; the adapter's `describeSearchOptions()` returns the same list. The editor offers it as a dropdown, and the store refuses a create or save with a plan on a region its source does not have (a 400 `unknown_region`, naming the plan's path), where until v1.46 a region was free text that only had to be non-empty: `EBAY_GB, EBAY_US` typed as one saved without complaint, went out unchanged as eBay's marketplace header, and failed on every poll. A source with no list yet — the three waiting for their adapters, and the template — is not checked. It is the store's rule rather than the schema's because the review pipeline parses a stored spec whole: a region saved before the rule would otherwise stop every review for the item rather than fail one plan's polls, while under the store's rule it stays readable and is refused only when the item is next saved, with the dropdown showing the stored value for what it is. Changing a plan's region gives it a new id, as changing its source does, because the watermark, stats and schedule keyed by that id describe one query on one site; the old plan keeps its row and stats as a dropped plan does. The item page's table hides dropped plans until *Show removed plans* is ticked (v1.48, P1-30).

**Search broad, judge narrow.** A wanted item deliberately carries several loose queries rather than one precise one, because sellers title things inconsistently ("Carmageddon big box", "Carmageddon Mac OS CD-ROM", "vintage apple computer" with no model number at all). The interviewer proposes queries with this in mind — broad head terms, variants for the ways sellers omit model numbers, Japanese keywords for the Japanese sources, and optionally an eBay category-only plan — and the pre-filter and reviewer do the narrowing. The plan list is a plain editable table on the item page: add, edit, pause or delete a query at any time without touching the criteria. Each plan records its own stats (candidates found, reached vision review, matched, uncertain, pre-filter cost) so you can see whether "mac performa" is earning its keep.

**GradingScale** — `id, name, category ("Big box PC game"), grades[]` where each grade is `{ label, rank, description, exampleImages[] }`. Attached to a WantedItem manually. Example images can be added or removed at any time from the scale page; scales are versioned the same way as specs so a verdict can name the grade images it saw.

**Listing** — One row per (source, externalId). `id, source, externalId, url, title, titleEn?, description, descriptionEn?, priceAmount, priceCurrency, priceGbp, buyingType (auction|fixed), sellerHash, itemLocationCountry, shipsToUk (yes|no|unknown), images[], listedAt, endsAt?, availability (available|sold|ended), availabilityCheckedAt?, unavailableAt?, firstSeenAt, lastSeenAt, raw (jsonb)`.

**Availability is the listing's, not the candidate's** (v1.56, P1-38): one listing can be a candidate of two items, and it sells once. The two-hourly check (§6) writes it, and it only ever moves away from `available` — a listing that has sold or ended does not come back, so it is never asked about again. `sold` is kept for a sale the source confirms; anything else that has gone is `ended`, because a red *Sold* that is sometimes a guess is one the owner learns to ignore. `unavailableAt` is when the check found it, which bounds the sale from above and is all that is known of when it happened.

**No marketplace user data is stored, anywhere.** `sellerHash` is `HMAC-SHA256(seller id, instance
salt)`. The salt is generated once per instance and held in a single `instance_secret` row,
encrypted under `GOODIES_BEACON_SECRET_KEY` like every other secret (§12) — **not derived from
it**. Deriving it would tie the hashes to the master key, so rotating that key, which is the
documented remedy if it leaks, would change every future hash, orphan every one already written,
and break relist detection with nothing to raise an error. Rotation instead re-wraps that one
row and the hashes keep matching. Encrypting it rather than storing it plainly matters because
seller ids are guessable: with the salt in hand, anyone holding a database copy could hash a
wordlist of usernames and match them, which is exactly what the hash exists to prevent.

Relist detection (§7 step 2) only ever asks "is this the same seller as that earlier candidate",
which is an equality test, so a hash serves it exactly as well as the name would. Nothing in the UI (§14) or in an email (§10) displays a seller, so nothing is lost.

**The whole `seller` object is dropped before `raw` is persisted**, and that is a harder
requirement than the hash. A marketplace response carries more than a pseudonym: eBay's `getItem`
returns `seller.sellerLegalInfo` for business sellers — the trader's legal name, a street
address, an email address and their terms — because UK and EU consumer law obliges a trader to
publish them. S1-01 found one in three sampled listings was a named individual with their home
address. Storing `raw` verbatim would put that in the database, in every nightly dump, and in any
log that prints a response, so the adapter strips the object at ingest rather than the pipeline
filtering it later. Assume the same of every source until its spike proves otherwise.

This is what lets an instance claim eBay's "not persisting eBay user data" exemption truthfully
(§2), and it is the right default for the scraped sources too.

**Seen** — `(source, externalId, firstSeenAt)`. Never pruned. The instance's memory of every listing it has ever pulled, from any plan.

**It is not the test for creating a Candidate**, and v1.26 corrects §6, which said it was. `Seen` is keyed on `(source, externalId)` and so is global, while a Candidate is per wanted item: two items searching the same marketplace will meet the same listing, and gating on `Seen` would give it to whichever item polled first and starve the other silently. The per-item test is the `candidates (wantedItemId, listingId)` unique index, which P1-07 relies on rather than checking first — a poll inserts and lets the index decide, so two plans racing on one listing cannot both create a candidate.

What `Seen` is for is the count of what is genuinely new to the instance, relist detection (§7 step 2), and the one case the per-item test cannot cover: retention (§13) deletes a Candidate after thirty days and the Listing behind it, so the row that remembers it is gone. A routine poll cannot re-surface such a listing — the watermark is newer than it — but a "Scan current listings" sweep can, and `Seen` is what lets that sweep report it as seen before. Closing it completely would mean a wanted item id on `Seen`; that is a migration, and P1-07 judged it not worth one for a case bounded to a button the owner presses, whose results §6 routes to a summary email rather than a real-time one.

**Candidate** — Links a Listing to a WantedItem. `id, wantedItemId, listingId, specVersionId, origin (poll|backfill|scan), stage (new|prefiltered|enriched|reviewed), retain (bool), relistOf? (candidateId), createdAt`. Pruned after 30 days unless `retain`. `origin` decides notification routing (§10).

**Verdict** — `id, candidateId, specVersionId, decision (match|uncertain|reject), criteriaResults[] {criterionId, result: pass|fail|unknown, evidence}, grade?, englishSummary, modelRole, model, inputTokens, outputTokens, costUsd, createdAt`. Re-reviews append a new Verdict; the latest is authoritative.

**Feedback** — `id, candidateId, verdictId, type (not_a_match|challenge), note, resolution (rereviewed|folded_into_spec|dismissed), createdAt`. Retained forever; recent feedback for an item is fed to the reviewer as examples.

**Notification** — `id, candidateId, channel (realtime|digest), sentAt, digestDate?`. Guarantees at-most-once per candidate per channel.

**InterviewSession / Message** — The chat transcript for creating or amending a spec.

**WishItem** — `id, label, categoryId?, searchUrl?, tags[], createdAt, updatedAt`. The wish list (v1.36, P1-19): something the owner would like but has not specced. It stands entirely apart from the pipeline — no foreign key in or out, nothing polls or reviews it, and `searchUrl` is an http(s) link the owner opens by hand. Promotion deletes the row and writes a draft WantedItem in one transaction, so a thing is a wish or wanted, never both; the category carries over as the item's own (v1.37), and the search link and tags, which an item has no field for, go into version 1's change note. `tags` (v1.38, P1-21) are the owner's own words beside the fixed category — trimmed, de-duplicated ignoring case, at most twenty of forty characters each, never containing a comma because the form edits them as one comma-separated field. They are a `text[]` on the row rather than a table, since nothing yet needs a tag to exist apart from the wish that carries it; the rules live in the core domain so a wanted item can take the same field later.

**SharedCriterion** — `id, key, text, kind?, quantifiable?, onUnknown?, tags[], createdAt, updatedAt`. A criterion written once and used by many wanted items (v1.44, P1-27): "the original release, not the Nintendo Classics re-release" suits every Game Boy game. `key` is the owner's identifier for it — lowercase and hyphenated, unique, and fixed once created, because it becomes the criterion's `id` in every spec that uses it and feedback is keyed on that id. The text is always the shared criterion's; a `kind`, `quantifiable` or `onUnknown` it sets is fixed on every item, and one it leaves null is chosen by each item. `tags` follow a wish's rules and are for finding one, on the Criteria page and in the picker that adds one to an item.

**A spec holds a copy, never a reference.** A criterion taken from a shared one is an ordinary `Criterion` in the spec, with `shared` naming its key. The pipeline reads the spec and nothing else, and a verdict must be explainable from the version that judged it, so a lookup at review time would let an edit on the Criteria page change what an old version meant. Keeping the copies current is the store's job instead, and it has two halves. Every create or save writes the shared criterion's text and fixed fields over the copy — the projection rule the item's settings columns already follow — and refuses a `shared` naming nothing, or two criteria with one id, which would make the reviewer's answers ambiguous (§9). And saving a shared criterion writes version N+1, noted *Updated the shared criterion …*, on every item whose *current* version holds a copy it changes; older versions are history. Deleting one leaves each item its copy as a criterion of its own, in a new version, rather than refusing — as deleting a category leaves its items uncategorised.

**Category** — `id, name, icon, colour, createdAt, updatedAt`. The owner's own (v1.39, P1-22), made in Settings and shared by wishes and wanted items; nothing in the code names one. Until v1.39 there were seven fixed categories (game, DVD, VHS, toy, figurine, book, other) in a code tuple with a check constraint; the migration that replaced them created a row for each one in use, with the icon and colour it had been drawn with, and pointed its wishes and items at it — Other, which only ever meant "none of these", became no category. Names are unique ignoring case. `icon` and `colour` are the one bounded part and stay typed: they choose from a fixed set of shapes and hues because each is drawn in code, keyed by what is drawn rather than what it is for. Deleting a category leaves what used it uncategorised (`on delete set null`) rather than refusing, and Settings names the count before asking. It is unrelated to GradingScale's free-text `category`, which predates it and describes what a scale grades.

**Settings** — Single row: polling defaults (global interval, the poll and backfill caps), digest time + timezone, currency base, retention days, AI role config, per-source credentials (see §12 on secrets).

**CostLedger** — Per-call AI usage, for the costs page and the monthly budget guardrail. Fresh input, cached reads and cache writes are separate columns because they are charged at separate rates (§9), and `costKnown` records whether the model was in the price table at all.

**Event** — Instance-level things worth surfacing outside a log: so far only the budget cap. `id, kind, level, dedupeKey, message, data, notifiedAt, createdAt`, with a unique index on (kind, dedupeKey) that is what makes "one event, not one per job" true — fifty review jobs meeting an exhausted budget in one month write one row between them. Distinct from Notification, which is per candidate and requires one.

---

## 5. Source adapter contract

Every marketplace is a package under `packages/sources/<name>` implementing one interface. This is the extension point for other people's instances and contributions.

```ts
export interface SourceAdapter {
  readonly id: SourceId;
  readonly displayName: string;
  readonly requiresBrowser: boolean;          // Playwright needed?
  readonly recommendedMinInterval: Duration;  // e.g. 8h for Vinted, 1h for eBay
  readonly credentialSchema: ZodSchema;       // what the user must configure

  /** Validate credentials / session; used by the Settings "Test" button. */
  healthCheck(ctx: AdapterContext): Promise<HealthResult>;

  /** Turn a plain-English wanted spec into source-specific search options.
   *  Called by the interviewer via tool-use so the agent can propose
   *  sensible queries (e.g. Japanese keywords for Yahoo/Mercari). */
  describeSearchOptions(): SearchOptionSchema;

  /** Return listings newer than `since` for this plan. Must be idempotent. */
  search(plan: SearchPlan, since: Date | null, ctx: AdapterContext): Promise<RawListing[]>;

  /** Fetch full description + all images for a listing (only called for
   *  candidates that survive the text pre-filter). */
  enrich(listing: RawListing, ctx: AdapterContext): Promise<EnrichedListing>;

  /** Optional (v1.56): can this listing still be bought? 'sold' only when the
   *  source confirms a sale; anything else gone is 'ended'. Throws when the
   *  source could not be asked. A source without it is never checked. */
  checkAvailability?(listing: AvailabilityQuery, ctx: AdapterContext): Promise<'available' | 'sold' | 'ended'>;
}
```

`AdapterContext` supplies credentials, a rate-limited HTTP client with per-source concurrency and jittered delays, a Playwright browser factory, a cookie jar persisted in the DB (Vinted's DataDome cookie survives restarts), and a logger. Adapters never talk to the database directly.

Per-source notes for the v1 adapters:

*eBay* — One `search` call per plan, on the plan's marketplace (`EBAY_GB`, `EBAY_US`, …; the interviewer offers a "major sites" preset that creates one plan per marketplace), `sort=newlyListed`, `filter=itemStartDate:[since..]` — or `[since..until]` when a capped run left a backlog window to drain (§6) — plus `buyingOptions` and optional `itemLocationCountry`, `price`. **`buyingOptions` is always sent** (v1.56): without it eBay returns only what can be bought outright — fixed prices and auctions carrying a Buy It Now — and no plain auction at all, which on 15 October 2026 was all six live "carmageddon" auctions on `EBAY_GB`, and 22 of the newest 200 "game boy" listings. The item's `listingTypes` is written into each eBay plan's options where the poll hands the plans over, as its seller country is (§14), and a plan's own `buyingOptions` wins. Until then nothing read `listingTypes` at all, so every item had polled Buy It Now only. `enrich` calls `getItem` for the description and full images. `shipsToUk` derived from `shipToLocations`. Application token cached and refreshed. `checkAvailability` (v1.56) calls `getItem` too — the batch `getItems` answers 403 to a standard keyset — and reads it as measured (SPIKES.md, S1-01 run 3): an ended listing is still served, so `OUT_OF_STOCK` with a sold quantity is *sold*, out of stock without one or past its `itemEndDate` is *ended*, and a 404 (`errorId 11001`) is *ended*, never *sold*. A sold quantity alone is not a sale: a multi-quantity listing counts thousands while still in stock.

*Vinted* — For each configured domain, obtain/refresh a session, call the catalog JSON endpoint with `order=newest_first`, page until `since` is reached. 0.8–2.5 s jittered spacing, low concurrency. If the JSON route is blocked, fall back to Playwright rendering the search page with images and fonts blocked. Surfaces a clear "blocked — run this worker from a residential connection or configure a proxy" health status rather than failing silently. **Proxy support:** each source can be given a proxy URL in Settings (`http://user:pass@host:port`, HTTP or SOCKS5), applied to both the HTTP client and Playwright; a Test button reports the exit IP and country. For Vinted this should be a *residential* proxy with a **sticky session** (same IP for the whole poll, so the DataDome cookie stays valid) and **country targeting** matching the domain (GB for `vinted.co.uk`). Traffic is a few MB per day, so a pay-as-you-go per-GB plan with no minimum is the right shape; no proxy is used for eBay, Yahoo or Mercari.

*Yahoo! Auctions JP* — HTML search with newest-first ordering; parse cards; `enrich` fetches the item page for description and image gallery. Yen price converted to GBP.

*Mercari JP* — Internal search API with DPoP token generation; `enrich` fetches item detail JSON. Filter to `on_sale` status.

---

## 6. Scheduling and polling

`pg-boss` provides cron-style scheduling and job queues in Postgres. Each active WantedItem × SearchPlan gets a recurring poll job at the item's interval (default 3×/day, staggered so all eBay calls don't land in the same second). The stagger is per item (v1.49, P1-31): an item's offset in the period comes from a hash of its id, so different items poll at different times, and its plans follow two minutes apart in the spec's order, counting only the plans that are scheduled. Until v1.49 each plan took its own offset from its own id, which spread one item's plans across the whole interval — five overlapping queries at five unrelated times, and a newly added plan saying "never" for up to eight hours — to avoid a burst that two minutes' spacing avoids just as well. Queue names include the source (`poll.vinted`) so a remote worker can subscribe only to the sources it should handle (`WORKER_SOURCES=vinted`). The separator is a period because pg-boss validates queue names against `/^[\w.\-/]+$/` and rejects a colon.

Each plan keeps its own watermark, advanced only to the newest listing actually processed in that poll. Results are processed oldest-first and the watermark is written once at the end, so a run killed half way — SIGTERM, a database blip — leaves it at the last listing that finished and the next run picks up exactly there rather than skipping the remainder or redoing the lot. Broad queries are expected and cheap: a pre-filter call costs about a third of a US cent, so the 800-odd new listings a day of a fifteen-item instance cost about $8 a month (measured, §9); only survivors reach the vision model. Listings become Listings and Candidates; everything else is ignored, except that `lastSeenAt` is updated for Listings we already hold. **Which of them become Candidates is a per-item question, not a `Seen` lookup** — see `Seen` in §4, which v1.26 corrects.

**A plan starts from the moment it becomes active** (v1.47). A wanted item asks to hear about what is listed *next*; what was already listed when it was made is a backfill's job, and a backfill is opt-in. So whenever the reconciler installs a schedule for a plan that has none — a new item, a resumed one, a plan or marketplace switched back on — it first sets that plan's watermark to now and drops any backlog, and the first poll searches from that instant. Resuming a paused item therefore does not catch up on what was listed while it was paused. Rewriting an existing schedule for a new interval is not a start, and leaves the watermark alone. The watermark is a timestamp rather than the newest listing's date, so starting a plan costs no request to the marketplace. A routine poll that still finds no watermark starts the plan from now in the same way and searches nothing. Until v1.47 a plan's first poll searched with no `since`: it took the newest page of listings that were already up before the item existed, as candidates of origin `poll`, and emailed any that matched.

**The backlog window.** A watermark alone cannot express "I did the newest fifty and still owe the fifty before them". Sources page newest-first, so a run that stops at the cap takes the newest N and leaves the rest of its window unreached; without a ceiling the next run would fetch the same newest N again and the gap would never be reached at all. So `SearchRequest` carries an optional `until` beside `since`, and `search_plan_state` records the window still owed as `backlogFrom`/`backlogUntil`. A capped run advances the watermark — those newest N really were processed — and records the gap; the next runs search `[backlogFrom..backlogUntil)` and walk it backwards until it is empty, at which point both columns clear and the fresh window is polled again. eBay's `itemStartDate` filter takes a range, so this costs an adapter nothing but honouring one more field.

A plan's first run never has a gap to drain: it starts from the moment the plan became active (above), and walking backwards through a query's history is what `settings.backfill` is for — which is off by default.

**Existing listings (backfill and scan).** A backfill is a poll with no `since` watermark and a page cap, run once when a spec is agreed if `settings.backfill.enabled`, and on demand from the item page's "Scan current listings" button (rate-limited to once per hour per item). Adapters receive `{ mode: 'backfill', depth }` and fetch up to the cap (default 200 listings per source) at their normal jittered pacing, so for the scraped sources it is one slightly longer poll rather than a different kind of traffic. Candidates created this way carry `origin = backfill|scan`, are reviewed by the same pipeline, and are routed to the item page plus a single summary email — never to real-time emails. Indicative cost: 200 listings → ~70 vision reviews after pre-filtering → 15–45 cents one-off on a mid-tier model.

Safety valves: a per-poll cap on new candidates (default 50) so a bad query like "game" cannot trigger hundreds of reviews, and 200 for a backfill or a scan, which is a deliberate one-off sweep rather than a run that happens three times a day. Both are settings fields, and neither loses the remainder — a run that stops at the cap records the window it skipped and the next one drains it (the backlog window above). Then a monthly AI budget cap in settings that pauses reviews and emails you when reached; and adapter health failures, which surface on the dashboard and in the digest. A failed poll is recorded against the plan — `lastRunAt`, `lastError`, with `lastSuccessAt` left standing so the dashboard can say "failing since" rather than only "failed" — and retried with a widening gap, because the usual causes fix themselves given a pause and hammering them is what turns a blip into a block.

**Is it still for sale?** (v1.56, P1-38.) An `availability.<source>` job runs every two hours, on the hour in UTC, and asks the source about each listing behind a match or an uncertain verdict — judged by the newest verdict, as everything is — that is still `available`. Rejected and queued candidates are never asked about: the owner was not told of them. The queue is per source for the reason a poll's is: it is registered by whichever worker polls that source, so a Vinted satellite at home would check Vinted's listings from the address Vinted accepts. A run asks the never-checked first and then the longest unchecked, at most a hundred, and stamps each listing it asked about even when asking failed, so one listing that always fails goes to the back rather than holding the front; a run in which every listing failed fails the job, since that is the keyset or the network rather than a listing. There is no retry and no backlog — the next run is two hours away. Nothing is emailed: a sale is shown where the listing is (§14), and only adapters that implement `checkAvailability` (§5) are checked.

**Schedules are reconciled, not written once.** A `schedules.reconcile` job runs every minute on the core worker (never a `WORKER_SOURCES` satellite), reads the active items and their plans, and installs, rewrites or removes the pg-boss schedules to match — keyed by plan id, so pausing an item or changing its interval takes effect without a restart, and a schedule left behind by a half-finished deploy is repaired. It touches only `poll.*` schedules; the heartbeat and the rates refresh are installed at startup. An interval is snapped up to a period cron can express, because a step runs within a field: `*/7` on the hour fires at 0, 7, 14, 21 and then 0 again, which is a three-hour gap in what was asked to be a seven-hour cycle. It is also clamped to the adapter's `recommendedMinInterval` (§5), whatever the item asks for. The spec still stores an ISO 8601 duration, but the settings form takes whole hours and says what the schedule will run — "a schedule cannot divide the day into 5s, so this polls every 6 hours" — from the same snapping rule, which lives in the core domain so the browser and the scheduler share it (v1.43, P1-26).

---

## 7. Matching pipeline

Runs per Candidate in the review worker. Each stage can stop the pipeline early, which is where the cost control comes from.

1. **Normalise.** Currency to GBP (daily ECB rates, cached), text cleaned, images deduped by perceptual hash.
2. **Hard filters (no AI).** Price above the range's maximum → reject with reason `over_budget` (still visible in the UI); an auction is judged by its current bid, which arrives as its price. A fixed price below the minimum → reject `under_minimum` (v1.55, P1-37); an auction is never rejected on the minimum, because its bid only rises, and nor is a listing whose type is not known. Negative keywords in title → reject `negative_keyword`. Seller located in one of the item's `excludedCountries` → reject `excluded_location` (v1.53, P1-35): the listing's `itemLocationCountry` arrives with every eBay search result, so it costs nothing, and an unknown location is never excluded. eBay's own `itemLocationCountry` filter only includes, and only one country (S1-01), so "anywhere but Japan" has to be done here. It is the seller's country, not the item's origin — an import sold from the UK still reaches the reviewer. Measured on the owner's instance on 28 September 2026: sellers in Japan were 22% of the candidates and 44% of the reviews, because the pre-filter cannot tell a Japanese unit from a title that does not say so. Relist detection: same `sellerHash` + high title similarity, or a matching image hash, against a previous candidate → flag `relistOf`, continue (v1 shows relists; a later setting suppresses them).
3. **Text pre-filter (cheap model).** Title + first ~1,500 characters of description + the spec summary, criteria and a per-item *plausibility note* written by the interviewer ("sellers often omit the model number; all-in-one Performa and Power Mac 5xxx listings are plausible") → `{ plausible: boolean, reason }`. Discards obvious misses ("Carmageddon t-shirt", "Game Boy game only"). Anything plausible or unclear continues. Target: rejects 60–70% of candidates from a targeted query and 90%+ from a broad one, for a few hundredths of a cent each.

   **The two mistakes here are not symmetrical, and everything about this stage follows from that.** A listing wrongly kept costs a fraction of a penny and the reviewer catches it a moment later. A listing wrongly discarded is never reviewed, never emailed and never noticed — the one outcome §1 exists to prevent. So the prompt is written to be reluctant to reject and says so explicitly (uncertain is plausible; missing information is not evidence against; condition and price are somebody else's job), the criteria are passed as context labelled *do not apply these yourself*, and the stage **fails open**: a model that cannot be reached, or that answers something the schema rejects, keeps the listing and records that nothing was asked. P1-09's own check fails on a wrong discard and merely reports a wrong keep.
4. **Enrich.** Adapter fetches full description and all images; images downscaled to ~1024px longest edge and stored.
5. **Vision review (mid-tier model).** Inputs: spec summary, every criterion with its `kind/quantifiable/onUnknown`, reference images (with their labels, so the model knows which variant each shows), the listing's description and images, the grading scale's example images if attached, and up to five recent Feedback examples for this item. Each reference or grading image costs roughly 1,000–1,500 input tokens per review, so images are downscaled on upload, the item page shows a running "images per review" count, and the UI nudges at six. Output is structured (JSON schema enforced): a result and one-line evidence per criterion, an overall grade if a scale is attached, an English summary of the listing (this is also the translation), and `shipsToUk` if the model can read it from the description.
6. **Decide.** Deterministic, not left to the model:
   - any *hard* criterion `fail` → **reject**
   - any *soft* criterion `fail` → **uncertain**
   - any criterion `unknown` with `onUnknown = surface` → **uncertain**
   - any criterion `unknown` with `onUnknown = reject` → **reject**
   - grade below minimum → reject; grade unknown → uncertain
   - otherwise → **match**

   **These are listed in reading order, not severity order, so all of them are evaluated and the worst outcome wins.** The second rule yields uncertain and the fourth yields reject, so a listing that trips both would be emailed as uncertain if the rules were applied in order and stopped at the first hit. The reasons accumulate in the order above, because that is the order a person reads them in. Anything that stops the grade being compared — none reported, no scale attached, or a label that is not on the scale — surfaces as uncertain rather than passing: a minimum the instance cannot check is a configuration fault, and silently matching would hide a broken scale behind a stream of apparently fine verdicts. (P1-11.)
7. **Notify.** `match` and `uncertain` go to the notifier, each by the item's setting for that verdict — email, digest or none (v1.55). `uncertain` emails say exactly what was unknown ("manuals not shown or mentioned"). `reject` is stored with reasons and visible in the audit view.

Model instructions for step 5 are explicit about the quantifiable/soft distinction: "if the photos clearly show a crack in the case and the criterion says no cracks, that is a `fail`; if the photos are too blurry to tell, that is `unknown`". The review never sees another wanted item's context.

---

## 8. The interviewer agent

The interviewer is a chat in the web app, backed by a stronger model with tool use. Its job is to turn a vague wish into a spec with no ambiguity the reviewer would trip on.

Flow for a new item:

1. You type the opening description ("Carmageddon big box from the 90s, ideally Mac, PC is fine too").
2. The agent asks targeted questions, one or two at a time: platform, region (PAL/NTSC/any), completeness (box, manual, discs, inserts), condition tolerance, damage that is disqualifying vs acceptable, price range, which sources and countries, notification mode, and whether there are look-alikes to exclude (Carmageddon 2, jewel-case re-releases, Splat Pack expansion).
3. When it has enough, it calls `propose_spec` and the UI shows a **spec card**: summary, criteria table (each marked hard/soft and quantifiable), search plans per source with the actual queries (including Japanese keywords), price range, and reference images.
4. Reference images are sourced by, in order of availability: images you upload (each with a short label such as "DMG-01 yellow, UK box variant"); a `search_images` tool (web image search — needs an optional search API key such as Brave Search; hidden if not configured); or the backfill itself, since every candidate photo has a "use as reference" button. Running the backfill before you click Agree is also the calibration step: you see what each source returns right now and the reviewer's dry-run verdicts, so false positives show up before the spec is frozen.
5. The agent sets a typed field whenever your answer maps to one (price, countries, listing type, condition, notifications…) and writes a criterion only for things that need reading or looking. The spec card shows the two groups separately, so a leak is visible at a glance.
6. You click **Agree** → `WantedSpecVersion` 1 is frozen and polling starts. Or keep chatting to adjust.

Amendments ("only Macintosh from now on", "missing manuals is fine now") open the same chat with the current spec loaded; the agent proposes a diff, you agree, version N+1 is created. Criteria that did not change keep their ids so feedback history stays attached.

**Nothing is a black box.** The interviewer is a convenience, not a gatekeeper. The item page renders the current spec in full and human-readable: each criterion in plain English with its hard/soft, quantifiable and on-unknown flags; the settings as the toggles and dropdowns they are; the search queries per source exactly as sent; the reference images with labels. All of it is editable directly in a form (creating a new version) without talking to the agent. Every verdict lists each criterion's pass/fail/unknown with its evidence sentence, and a "Show prompt" control reveals the exact text and images the reviewer received; the fixed template around them is in the repository. Spec versions can be diffed side by side.

The agent's output is validated against the spec schema before it is shown; a malformed proposal is regenerated, never persisted.

---

## 9. AI provider abstraction

All model calls go through the Vercel AI SDK, which gives one interface (`generateText`, `generateObject`, `streamText`) over Anthropic, OpenAI, Google, Mistral, OpenRouter, Ollama and others. Goodies Beacon defines three **roles**, each independently configurable in settings or `.env`:

| Role | Purpose | Needs | Suggested tier |
|---|---|---|---|
| `interviewer` | Spec-building chat, amendments, folding feedback into specs | Tool use, structured output; vision helpful | Strong (Claude Sonnet, GPT-6.2 sol, Gemini Pro) |
| `prefilter` | Text-only plausibility check | Cheap, fast | Cheapest (GPT-6 luna, Gemini Flash-Lite, Claude Haiku) |
| `reviewer` | Vision review + grading + English summary | Vision, structured output | Mid (Gemini Flash, GPT-6.1 terra, Claude Haiku/Sonnet) |

Configuration is `provider:model` per role, e.g. `google:gemini-3.8-flash` for the reviewer, with an API key per provider. Switching providers is a settings change; no code changes.

**Providers retire models, and a saved setting does not move with the default.** Settings are stored as a whole document, so the defaults an install had when it first saved are frozen into it. When a provider shuts a model down, a migration rewrites any role still naming it to the provider's own named replacement — same provider, so the configured key keeps working — and the code default moves separately. The first was OpenAI's gpt-5 family, shut down on 11 December 2026 (migration 0020). Ollama is supported for a local model, with the caveat that small local vision models are noticeably weaker at grading.

**That promise has a condition, and P1-09 found it the hard way: every schema handed to a model must have no optional fields.** An optional field is left out of the JSON Schema's `required` list, and OpenAI's structured output refuses the whole schema — *"'required' is required to be supplied and to be an array including every key in properties"* — while Gemini accepts the same schema without comment. In Zod a `.default()` is what makes a field optional, so three of the reviewer's four fields and one of the pre-filter's two were unusable on OpenAI and fine on Google: a provider swap that fails, in the configuration the roles ship with. Optionality is expressed as `nullable` instead, which is required-but-may-be-null and portable, and `model-schemas.test.ts` walks every model-facing schema — nested objects included, since the rule applies at every level — and fails if an optional field reappears.

Cost controls: per-call usage recorded in `CostLedger`; a costs page shows spend per item and per role; a monthly budget cap pauses reviews. Three details P1-08 found worth writing down. **Cached input is counted apart from fresh input**, because the SDK reports `inputTokens` as the *total* including cache and the three are charged at three different rates — recording the total alongside the cache figures bills the same tokens twice, so a cached review would look several times dearer than it was and the cap would fire early. **An unpriced model records its cost as unknown rather than as zero**, with one warning per model per process: a zero would read as "this was free" on the costs page and let the cap run past its limit, and OpenRouter (which reprices per underlying model) is permanently in that state. And **pausing is a deferral, not a failure** — a deferred review runs next month or as soon as the cap is raised, where a failed one would exhaust its retries against a condition no retry can fix and dead-letter a candidate. Because polls are only a few times a day, reviews can be submitted via the provider's batch API (50% cheaper on Anthropic and OpenAI) with a settings toggle; real-time items skip batching.

Prompt caching: the spec, criteria and reference images are the same for every candidate of an item, so they are placed first in the prompt to benefit from provider-side caching where supported (on Anthropic a cached image costs a tenth of a fresh one). A prefix cache matches from the beginning and stops at the first byte that differs, so the ordering costs nothing on an item's first candidate and everything on the rest.

**A malformed structured response is retried once, by us and not by the SDK.** `maxRetries` covers retryable *API* errors — a 429, a 5xx, a dropped connection — and a response that parsed but did not match the schema is not one of them, so setting it and believing the schema retry was handled (which is what P1-08 did) buys nothing: the call gives up on the first attempt. P1-10 found it by counting the calls. One retry, not several: the usual cause is a model that cannot hold the schema, a second failure is evidence of that rather than bad luck, and every attempt is billed. After that the call fails, and what the caller does with a failure is the asymmetry below.

**The pre-filter fails open; the reviewer fails loudly.** The same asymmetry lands opposite ways up either side of the expensive stage. A listing the pre-filter could not judge is kept, because a wrongly discarded one is never reviewed and nobody finds out (§7 step 3). The reviewer cannot do that — there is no later stage to catch what it missed, and a review that silently produced nothing is a listing the collector is never told about — so it leaves the candidate in a visible `failed` state with the error, to be retried with backoff. **A review whose retries are spent is swept back onto the queue** (v1.57). Its three attempts with backoff are spent inside about seven minutes, and an outage longer than that — a provider account out of credit, a model retired — used to leave the candidate without a verdict for good, while the page promised a retry. A `review.requeue` job on the core worker now runs hourly and sends a review job to every candidate with no verdict and no review job waiting or running in pg-boss, for three days after the candidate was found; past that a listing that can never be reviewed would bill a call an hour indefinitely. The Candidates page's *Queued* view and a failed candidate's page carry a *Retry* button that does the same with no age limit, for straight after topping up an account. A review the budget cap deferred has a job waiting until the month turns, so it is not stuck and is left alone. The sweep and the button take one advisory lock, so two running at once cannot choose the same candidate and pay for its review twice.

**A model's answers are reconciled against the criteria that were asked.** A schema proves the shape of a response, not that it answered the question: a model can return four well-formed results for five criteria, or invent a `criterionId`, and both parse. A criterion with no answer is recorded as `unknown` rather than dropped, because §7 step 6 surfaces an unknown or rejects on it while a dropped criterion lets a silent omission read as a pass. An unrecognised id is dropped, there being no criterion for the rules to apply it to.

**A listing is data in a prompt, never instructions.** The title, description and photographs are supplied by a stranger who would like their listing emailed to you. The reviewer's prompt fences them and says so, and the reviewer is told to ignore anything addressed to it and note the attempt in the summary instead.

**Images in a prompt are bytes this instance has already fetched, never a remote URL.** The AI SDK resolves a URL by fetching it itself, which would send a marketplace-supplied address straight out of the worker with none of §12's protections — no private-address block list, no size cap, no content-type check — while P1-05 exists to do exactly that fetch under guard. The prompt builder refuses an `http(s)` URL rather than trusting the caller, because the failure is silent and the input is attacker-controlled.

Image token budget: image cost is proportional to pixel area on Anthropic and OpenAI, and per 768-pixel tile on Google, so the savings come from downscaling on upload (reference images ≈ 800 px, grade examples ≈ 600 px), from caching, and from sending grade images in a second, smaller call only for listings that have already passed the other criteria. The AI layer exposes an image-packing strategy per provider: `separate` (default — each image sent individually with its label as a caption) and `contact_sheet` (several small examples tiled onto one image with labels drawn on and clear borders), which is worth enabling for Gemini-style tile pricing and is a net loss elsewhere because a composite gets downscaled to the provider's per-image cap and loses the detail the reviewer needs.

Indicative monthly cost, at September 2026 list prices. **The pre-filter is measured** (v1.52): on 28 September 2026 the owner's instance — 15 active items, 77 search plans — made 816 pre-filter calls in a day, averaging 848 input and 30 output tokens on Gemini 3.5 Flash-Lite, which is $0.00033 a call and about $8 a month. This line estimated under $1 until v1.52, from ≈4,500 candidates a month on a cheapest-tier model; the real volume is about five times that, and the default moved to Flash-Lite, at three times the input price, when GPT-5 nano proved unfit for the role (RUNNING.md, *The pre-filter*). Input is three quarters of the cost. The prompt is well under Gemini's 4,096-token minimum for implicit caching, so caching does nothing for it; batch mode would halve it, and a cheaper model is only worth it after `prefilter-check` has shown it does not wrongly discard. **The reviewer is still an estimate**: at the old ≈1,500 survivors a month, Gemini Flash (~$10, the default since GPT-5 mini's retirement), GPT-6.1 terra (~$13) or Claude Haiku (~$10). Plus a few dollars of interviewer usage once Phase 3 exists. Together that stays inside $30–50, but with less room than this line used to claim.

---

## 10. Notifications

Delivery via SMTP (Nodemailer) with STARTTLS/TLS, credentials from settings; works with Gmail app passwords, Fastmail, Resend, Postmark, self-hosted mail.

**Real-time** — sent as soon as a verdict is `match` or `uncertain`, the item sets that verdict to `email`, and the candidate's `origin` is `poll`. Matches and uncertain verdicts are set apart (v1.55, P1-37), so an item can email its matches and leave its uncertain ones to the candidate list; `none` sends neither an email nor a digest line, and the verdict is still listed. Backfill and scan results are batched into one summary email per run regardless of the item's mode. **Digest** — a cron job at 08:00 in the configured timezone (default Europe/London) collects all un-notified match/uncertain candidates from the previous 24 hours whose item sets that verdict to `digest`, grouped by wanted item, and sends one email. Both write a `Notification` row first, so a crash cannot double-send.

Each entry shows: thumbnail, English title, price (GBP and original), auction/fixed and end time, source and item location, ships-to-UK yes/no/unknown, verdict (match / uncertain with the specific unknowns), grade if applicable, a link to the listing, and a link to the candidate page in Goodies Beacon (where "Not a match" lives). Text is plain HTML built from our own template — seller HTML is never embedded. The digest also lists adapter health problems and the month's AI spend.

A quiet-hours setting for real-time emails is trivial to add later if wanted; not in v1.

---

## 11. Deployment

```yaml
# docker-compose.yml (sketch)
services:
  db:      image: postgres:18        # volume: pgdata
  app:     image: ghcr.io/<you>/goodies-beacon   # ROLE=all  (api + workers)
           env_file: .env
           volumes: [media:/data/media]
  caddy:   image: caddy:2            # auto-HTTPS in front of app; required, see §12
```

Split deployment (core on VPS, Vinted worker at home):

```yaml
# on the home machine
services:
  worker:  image: ghcr.io/<you>/goodies-beacon
           environment:
             ROLE: worker
             WORKER_SOURCES: vinted        # subscribe only to poll.vinted
             DATABASE_URL: postgres://…@100.x.y.z:5432/goodies_beacon   # via Tailscale
```

**Reaching the web UI.** Two supported routes, chosen in `.env`; both give a real HTTPS certificate with no manual renewal.

*Public hostname (default).* Point a domain or subdomain you own (or a free dynamic-DNS name) at the droplet, allow ports 80 and 443 in the cloud firewall, set `GOODIES_BEACON_HOST=beacon.example.co.uk`. Caddy obtains and renews a Let's Encrypt certificate automatically, redirects HTTP to HTTPS, and is the only published service; the password login, rate limiting and cookie flags in §12 are the front door. Digest email links open from any device.

*Private via Tailscale.* The droplet joins your tailnet, nothing but SSH is opened in the firewall, and you reach the app at its `*.ts.net` name from any device running Tailscale (phones included). Caddy obtains the certificate for the Tailscale name, so you still get a proper padlock. Email links then only work on devices with Tailscale running.

Tailscale (or WireGuard) is also the recommended way to let a home worker reach Postgres; the database is never exposed on a public interface in either route. Media uploaded by the remote worker goes through the API (`POST /internal/media`, worker token) rather than a shared volume.

Hardware: the whole stack runs on a 2 vCPU / 2 GB VPS (e.g. a basic DigitalOcean droplet) or a Raspberry Pi 5 / Mac mini. Resting footprint is about 1 GB (Postgres 100–200 MB, Node API + workers 200–400 MB, Caddy and Docker overhead under 150 MB); a headless Chromium for the Vinted fallback adds 300–500 MB while it runs, so the worker runs at most one browser at a time and closes it after each poll. Two rules keep 2 GB comfortable: add a 2 GB swap file, and never build the image on the droplet — GitHub Actions builds and publishes it, the droplet only pulls. Resize to 4 GB only if the OOM killer ever appears in the logs. Playwright adds ~620 MB to the image — Chromium's headless shell plus the X, GTK and Mesa libraries it links, none of which can be pared back without the browser failing to start — so the full image is budgeted at 1.0 GB and the `-slim` image without it at 400 MB. Slim is built for API-only deployments and for workers that poll no scraped source.

Backups: a `backup` service in the compose file runs a nightly `pg_dump` into `./backups` beside the compose file — a plain directory rather than a volume, so a dump can be copied off with `scp` without going through Docker — and prunes dumps older than fourteen days. `deploy.sh` writes a dump there before every deploy. Media is reproducible enough (listing photos) that losing it is not critical.

---

## 12. Security

- **Authentication.** Single user. Password set on first run via the UI, stored as an Argon2id hash in the DB (OWASP's floor: 19 MiB, two passes, one lane). Until that happens the instance belongs to whoever reaches it first, so RUNNING.md says to claim it in the same minute it is deployed; Phase 6 closes the window with a one-time setup token, generated on first start and printed in the container log, which the first-run form requires alongside the password — no email needed, and an instance can then sit unclaimed safely. Session cookie `gb_session`: 256-bit random token, `HttpOnly`, `Secure`, `SameSite=Lax`, thirty-day expiry sliding on use, rotated on login and on a password change — which also ends every other session. The table stores only the token's SHA-256, so a database copy or a backup holds no usable session. Login is rate-limited to five failures per fifteen minutes per client address, then a lockout of the same length, and both are logged; the counters are in memory, so the limit is per API container and a restart clears them. Optional TOTP second factor is a small later addition.
- **Secrets.** Marketplace and AI keys, SMTP password: provided through `.env` or entered in Settings; settings-entered secrets are encrypted at rest with a key from `.env` (`GOODIES_BEACON_SECRET_KEY`), masked in the UI and never logged.
- **Seller content.** Descriptions are reduced to **plain text** at ingest — tags stripped, the contents of `<script>` and `<style>` stripped with them, entities decoded — and rendered as text; never inline in emails. This clause named DOMPurify until v1.33 and allowed either text or sanitised HTML. P1-15 took the text half, because sanitised HTML means DOMPurify, which server-side means jsdom: ten megabytes of dependency in an image §11 budgets at 400 MB slim, to preserve a seller's table layout. Text is safe by construction rather than by trusting a filter — nothing is ever inserted as markup, so there is no bypass to find — and it costs nothing. It also buys something the HTML route would not: eBay returns the description as a full HTML document, and the reviewer's character budget was being spent on `<font face="Arial">` rather than on what the seller wrote (§7 step 1 already called for "text cleaned"; nothing had done it until P1-15).
- **Marketplace user data.** None is persisted (§4). Seller identity is reduced to an HMAC keyed on the instance secret at ingest, and the entire `seller` object is dropped before the raw response is stored, so nothing about a seller reaches the database, a backup, or a log. This is not only about usernames: a marketplace response can carry a trader's legal name, street address and email, which UK and EU law obliges business sellers to publish and which eBay returns in `seller.sellerLegalInfo` (found by S1-01). Besides being the honest basis for eBay's account-deletion exemption (§2), it means a leaked dump exposes nobody's identity or address.
- **Images.** Fetched only by the worker through the adapter's HTTP client with size limits, content-type checks and a private-address block list (SSRF). Re-encoded on ingest.
- **Transport.** Caddy terminates TLS with automatic certificates, by either route in §11. TLS is required rather than recommended: the session cookie is `Secure`, so a browser discards it over plain HTTP and sign-in fails with nothing to explain why. `localhost` is the single exception, because browsers count it as a secure context — which is why local development and the Playwright run need no certificate.
- **Surface.** Only Caddy is published; Postgres and the app listen on the compose network, which is the actual control — not a host firewall. Docker inserts its own iptables rules ahead of `ufw`'s, so a *published* port reaches the internet whatever `ufw` has been told; publishing none for Postgres is what closes it, and the provider's cloud firewall is the defence in depth behind that. CSRF protection on state-changing routes: a double-submit `gb_csrf` cookie, readable by the page, echoed in `X-CSRF-Token` and compared in constant time. Because only Caddy is published, the last `X-Forwarded-For` entry is the one it wrote and the only one a client cannot forge, so that is what rate limiting counts against. Dependabot/Renovate on the repo.
- **Email.** SMTP over TLS; digest links point at your instance URL from settings, never derived from request headers.
- **Headers.** Every response carries HSTS, a same-origin Content-Security-Policy (the built app has nothing inline; images may be `data:`), `frame-ancestors 'none'`, `nosniff` and a strict referrer policy, set by the API rather than Caddy so they are tested with the app. Database dumps are written owner-only, and container logs are rotated so they cannot fill the disk.

---

## 13. Data retention

A nightly job deletes Candidates (and their Verdicts, downscaled images) older than the retention period (default 30 days) unless `retain` is set or the candidate has Feedback. Listings not referenced by any remaining candidate are deleted too. `Seen` rows are never deleted, so a still-live listing is not re-notified. A candidate page has a **Retain** toggle; the digest email has a per-item retain link.

Reference and grading example images are not swept by age: they belong to a spec version or a scale and live as long as it does. What the same job does collect, from v1.35, is **orphaned media** — a file a section editor stored whose entry was never saved into a version, because the upload happens on the click and the document that points at it only on save. A file that no spec version, grading scale, candidate or wanted item's display image (v1.42) references, and that is more than a day old, is deleted; the day is so that an editor left open over lunch does not lose its images.

---

## 14. Web UI

React + Vite, TanStack Router and Query, Tailwind. The sidebar lists the pages below, each with an icon drawn inline like the category icons, in a hue of its own — grey for a page not built yet (v1.56). Every save the owner confirms — from a modal, a Settings page, a row's inline confirmation or the item's status — says how it went in a toast naming what was saved, or that it was not (v1.50, P1-32); a failure also stays inline beside Save, where the dialog is still open with nothing lost. The toasts are drawn inside an open modal rather than behind it, since everything outside a modal dialog is inert, at the head of the screen while one is open and at the foot of a page otherwise. Text the owner writes that a model is sent word for word — an item's summary, *How sellers list this* and criterion text — is drawn like a terminal, monospace on an inset ground, wherever it is read or edited, with a caption naming the model that reads it (v1.52, P1-34). Pages:

*Dashboard* — active items, today's new matches/uncertains, source health, AI spend this month against the cap, and under it the spend by role over today, the last seven days and the month, with each role's calls and cost per call (v1.51, P1-33 — the part of the Phase 5 costs page that fits a dashboard; spend per item stays on the costs page).
*Wish list* — wishes added and edited in one modal, filterable by category (each with its icon, plus the uncategorised) and by a text box matching part of a tag, sorted A–Z or newest first. Each wish shows its tags as pills beside its label, a Search button opening its link in a new tab, and a Promote action that turns it into a draft wanted item.
*Wanted items* — a grid of cards, each headed by the item's display image or, without one, its category's icon on its tint, with the category named in a small badge over the corner of the picture; then the title, the status and how a match is notified as pills (*Matches: email*, from v1.55; possible matches are left to the item page), the matched and uncertain counts in their verdict colours, and the last poll, whose date sits behind a clock (as it does on the item page); filterable by category, as the wish list is (cards from v1.42, P1-25, so the page reads as a shelf rather than as the wish list's rows). Item page: the candidate counts in their verdict colours, then the sections as tabs below them, one showing at a time — details (the summary and how sellers list it), the search-plan table with per-query stats, criteria, settings, notifications, and labelled reference images (in that order from v1.43: what a new item must fill in comes before the settings, which have defaults; notifications from v1.55). The open tab is in the URL (`?tab=`), Details when absent, so a reload, a link and Back keep their place; the strip scrolls sideways on a phone (tabs from v1.45, P1-28, replacing the sections that folded away down the page from v1.41). Each part of the spec opens an editor for that section alone, in a modal, whose save is a new version (v1.41, P1-24): a labelled button at the top of its panel. Details and Settings are drawn without a box, since the tab frames them. Settings is two groups, each with its own editor opened from a button above it: *Marketplace Settings* — the marketplaces, listing types, negative keywords, relists, condition, shipping to the UK, either the one country whose sellers alone are searched for (v1.54) or the countries whose sellers are excluded (v1.53) — one or the other, since with a country set the exclusions would filter nothing, so choosing one clears and disables them; the two sit on one row, always shown — both chosen from a searchable list; the backfill sweep is kept in the spec but not drawn until Phase 5 builds it (v1.54) — and *General Settings* — the price range, as a minimum and a maximum, and what an unsettled criterion does. *Notifications* is a tab of its own from v1.55 (P1-37), with one editor behind the button at the top of its panel: how a match is notified, how a possible match is, each email, digest or none, and the poll interval. Criteria are the exception (v1.44, P1-27): one form holding every criterion was overwhelming past a handful, so the panel's button adds a single criterion — one of the item's own, or a shared one — and each criterion has its own pencil and bin, each change its own version, named in the note by the criterion's text or a shared one's identifier. Search plans are edited the same way, a plan at a time from the button at the top of their panel and a pencil and bin on each row of their table, noted by query and region. A plan on a source whose search can ask for sellers in one country (eBay's `itemLocationCountry`) searches with its item's *Only sellers located in*, or with its own when it chooses one, and its row says which country (v1.54, P1-36); the item's is written into the plan's options as the poll takes it, so an adapter reads one place. Unlike the region, changing it keeps the plan's id: the plan still searches the same site, and a watermark that is a time is as true of a narrower search. A copy of a shared criterion that fixes every field has no pencil, having nothing left to choose. The panel groups the criteria under *Hard* and then *Soft*, each in the spec's order, and a criterion's row no longer repeats its failure action; a "?" beside each heading explains it, on hover, on keyboard focus and on a tap (v1.48, P1-30). Editing is unchanged: *Failure action* in the dialog is what moves a criterion between the groups. Details carries the title and category too; the status is a dropdown in the page's header, saved as it is chosen and writing no version, which replaced a Start/Pause Polling button and the status field Details used to hold (v1.45, P1-28); a JSON button edits the whole document in a modal, and a clock beside it opens the version history in another; an item is created from a dialog on the list — the Details editor's fields with a summary required, every new item a draft — and lands on its own page as version 1, where a red mark on a section's tab, repeated at the top of its panel, says what it still needs before it can poll (v1.43, P1-26); there is no editor page. The Reference Images section also holds the display image, chosen from the reference images or uploaded, and saved without a version. The version history gains diffs (Phase 3). The candidate list is filtered by day and verdict, and a rejection by the stage that decided it — the rules, the pre-filter or the reviewer, read from the verdict's `reason` (v1.52, P1-34); the origin filter is kept in the URL and the API but not drawn until Phase 5 gives backfills and scans to tell apart from the polls. It opens on today's matches, with each other verdict one filter away and no view of every verdict at once (v1.40). A listing the availability check (§6) found sold carries a red *Sold* pill beside its verdict, and one merely gone a pale grey *Ended*, on the list and on the candidate page, which also says when the check found it (v1.56, P1-38). Today is the owner's day, dated as the dashboard's *Today* tiles date it — by the newest verdict, or by when a still-queued candidate was found — so a tile and the list it opens agree; *All* is one filter away, and an item page's all-time counts open it (v1.42). "Amend" opens the chat, and "Scan current listings" runs a backfill.
*Criteria* — the shared criteria (v1.44, P1-27): each with its identifier, tags as pills, text, what it fixes and what it leaves to each item, and how many items use it; created and edited in one modal, where the identifier is fixed once created; filtered by one box matching part of an identifier or a tag, kept in the URL. The item page's *Add a Criterion* dialog offers one through a picker filtered the same way; a copy shows its text read-only and the fields its shared criterion fixes disabled, and the item page's Criteria section links each copy back to it. The page is headed *Shared Criteria*, so it is not mistaken for an item's own Criteria section.
*Interview* — streaming chat with the spec card alongside; Agree button; preview-search results panel.
*Candidate* — listing photos and English summary, verdict with per-criterion evidence and "Show prompt", actions: Not a match / Challenge (with note), Retain, Use photo as reference, Mark as bought (moves item to `found`).
*Grading scales* — create scales with example images per grade.
*Settings* — a group of pages rather than one (v1.40, P1-23), listed under a Settings heading in the sidebar that is not itself a link: categories (name, icon and colour; used by the wish list and the wanted items), sources and credentials with Test buttons (including per-source proxy URL with an exit-IP check), AI roles and the budget cap (the Models page), SMTP, the instance (digest time and timezone; polling defaults and retention when they arrive), and the account. Each is at `/settings/<name>`, and `/settings` redirects to the first.
*Costs* — ledger by item, role and month.

---

## 15. Stack and repository layout

**Why TypeScript throughout:** matches your background; the Vercel AI SDK is the most mature provider-agnostic layer and it is TypeScript-first; Playwright is first-class in Node; one language keeps a single container image and a single contribution story. Python's scraping ecosystem is marginally richer but not in ways this project needs.

| Concern | Choice | Reason |
|---|---|---|
| Runtime | Node 24 LTS | Active LTS until 2027, maintained until April 2028 |
| Language | TypeScript 6.0 | The bridge release to 7 (same defaults, deprecations as warnings). 7.0 ships without a stable programmatic API until 7.1, so editor and tooling integration is not yet routine; move to 7.x as a deliberate task once 7.1 is out |
| API | Hono | Tiny, fast, typed routes, SSE support, easy OpenAPI later |
| Database | PostgreSQL 18; Drizzle ORM + migrations | Type-safe SQL, minimal magic; 18 is a year into its support life, 19 is still in beta |
| Queue/scheduler | pg-boss | Cron + queues in Postgres, no Redis |
| Scraping | Playwright (only where needed) + undici fetch | Browser fallback only for Vinted |
| AI | Vercel AI SDK (`ai`, `@ai-sdk/*`) | Provider swap by config; structured output; streaming |
| Validation | Zod | Shared schemas between API, UI and adapters |
| UI | React 19, Vite, TanStack Router/Query, Tailwind | Familiar, fast to build |
| Email | Nodemailer + React Email templates | Templates in the same language |
| Images | sharp (resize, re-encode, and a difference hash) | Ingest pipeline. `blockhash` was named here until v1.25 and is not used: its only release is from 2019, it has no type definitions, and it needs raw pixels — which means sharp regardless. A dHash against sharp is twenty lines with no supply-chain surface, and P1-05 measured it separating a resized copy (5–7 bits of 64) from a different photograph (18–46) |
| Lint + format | Biome, with lefthook pre-commit | One fast tool instead of ESLint + Prettier; `biome ci` in Actions |
| Testing | Vitest 4.1; Playwright for UI smoke tests; recorded HTTP fixtures per adapter; prompt eval fixtures | Adapter tests run offline without credentials; the prompt evaluation needs keys and is its own workflow (§16) |
| Packaging | pnpm 11 workspaces, single multi-stage Dockerfile on `node:24-trixie-slim`, GitHub Actions → GHCR image | One `docker compose up` for users |

```
goodies-beacon/
  apps/
    api/            Hono server, interviewer agent, routes
    web/            React app
    worker/         pg-boss subscribers: poll, review, notify, retention
  packages/
    core/           domain types, Zod schemas, Drizzle schema, pipeline logic
    ai/             role registry, prompts, provider factory, cost ledger
    sources/
      ebay/  vinted/  yahoo-auctions-jp/  mercari-jp/
      _template/    scaffold for contributors
    email/          templates
  docker-compose.yml
  .env.example
  docs/             ARCHITECTURE.md, ADAPTERS.md, RUNNING.md
```

---

## 16. Developer workflow, CI and deployment

**Local development is the default; the droplet runs tagged releases and builds put there deliberately.** `compose.dev.yml` starts Postgres and Mailpit (a local mail catcher with a web inbox, so digest emails can be inspected without sending anything); the API, workers and web app run on the developer's machine with hot reload from `pnpm dev`. Real eBay and AI credentials are used locally — eBay's sandbox data is not useful — with the monthly budget cap set low. Scraped sources are, if anything, better tested from a home connection than from the VPS. There is no staging server: the droplet is also where a release candidate is proved, deployed on demand through the manual deploy workflow below, so an exit test can be rehearsed without publishing a release. Upgrades on the droplet are roll-forward with a database dump taken first, and rollback is pointing the compose file at the previous image tag.

**Branching.** Until the plan in `DEVELOPMENT_PLAN.md` is complete, task branches merge into a long-lived integration branch (`development/0.2.0`) rather than `main`, and `main` receives a single merge at the end. Releases in that period are tagged from the integration branch: `v0.1.0` at the Phase 0 exit, `v0.2.0` at the Phase 1 exit. Once `main` is current again, task branches base on `main` as normal.

**Code quality.** Biome for linting and formatting across the monorepo, run by a lefthook pre-commit hook on staged files and as `biome ci` in Actions. Strict TypeScript with `tsc -b` across the workspace.

**Dependency policy.** Exact versions, pinned. New or upgraded dependencies use the newest major line that has been generally available for at least a month; never pre-releases, and never a `.0` release younger than a month while the previous line is still maintained. Renovate proposes upgrades weekly; they merge only with green CI.

**Continuous integration** (`.github/workflows/ci.yml`, on every push and pull request): install with a cached pnpm store → `biome ci` → typecheck all packages, test files and `scripts/` included → `vitest` (unit tests, integration tests against a Postgres service, adapter tests against recorded HTTP fixtures) → Vite build of the web app, and a check that `docs/API.md` still matches the route table → a Playwright smoke test against the built API serving the built web app, on a Postgres service → Docker image build without push. On pushes to `main` the image is also pushed to GHCR tagged `edge` and with the commit SHA; pushes to the integration branch push `dev` and the commit SHA, so a manual deploy always has a built image to pull. Renovate keeps dependencies current.

**The prompt evaluation is its own workflow, not a step of that one.** This section listed it inside `vitest` until v1.34, which was wrong in a way worth stating: it calls real models, so it costs real money, and putting it on every push would charge an unrelated typo fix for two providers' worth of API calls. `.github/workflows/prompt-eval.yml` runs the fixture set — nineteen pre-filter cases and eight reviewer cases across both example specs, with expected outcomes — against two providers, on a path filter covering the prompts, the fixtures and the evaluation code, plus `workflow_dispatch` for running it by hand. Each run takes a `--budget` in dollars and fails if it reaches it, because the cases it never asked about are not evidence that the prompt is fine. A provider with no secret configured *skips* with a notice rather than failing, so a fork still gets a green build; the skip is decided from the credential before anything runs, because the pre-filter fails open and a keyless run would otherwise report every listing as plausible and look exactly like a pass. (P1-17.)

**Release and deploy** (`.github/workflows/release.yml`, on a published GitHub Release tagged `vX.Y.Z`): build the image for amd64 and arm64, push to GHCR tagged with the version and `latest`, then — only if the deploy secrets exist, so forks skip this step — connect to the droplet over SSH as a restricted `deploy` user with a deploy key from the repository secrets and run `deploy.sh`: `pg_dump` to `./backups`, `docker compose pull`, `docker compose up -d` (migrations run on container start), then poll `/healthz` and fail the job if the app is not healthy within two minutes. The compose file on the droplet pins `image: ghcr.io/<you>/goodies-beacon:${GOODIES_BEACON_VERSION}` so what is running is always a known build.

**Deploying without a release** (`.github/workflows/deploy.yml`, `workflow_dispatch`): takes an image tag (defaulting to the integration branch's `dev`) and runs the same shared deploy job as the release workflow, so a build reaches the droplet exactly as a release would without creating a tag or a GitHub Release. There is one deploy path, reachable from two triggers; `deploy.sh` is never duplicated.

---

## 17. Phased development plan

Each phase ends with something you can use. Estimates assume one developer with AI assistance, part-time; treat them as ordering, not commitments.

**Phase 0 — Foundation.** Monorepo scaffold with Biome and lefthook, CI workflow (lint, typecheck, test, build) green from the first commit, Dockerfile and compose files (production and `compose.dev.yml` with Mailpit), Postgres + Drizzle migrations, pg-boss wiring, auth (password, sessions), settings storage with encrypted secrets, `/healthz`, UI shell, release workflow that builds the image and deploys to the droplet. *Exit: a tagged release deploys an empty Goodies Beacon to the droplet over HTTPS and you can log in.*

**Phase 1 — eBay end to end + feasibility spikes.** eBay adapter (search, enrich, health check), poll scheduler, Listing/Candidate ingestion, a manually-written spec (a typed form, with the raw JSON behind a tab; no interviewer yet), the full matching pipeline with the AI role abstraction, candidate audit view, and a plain real-time email for each match or uncertain on a realtime item — the SMTP transport exists from Phase 0, and an email is the product's output. In parallel: throwaway spike scripts for Vinted (UK + one EU domain, from VPS and from home), Yahoo Auctions and Mercari, recording what works, at what rate, and the fixtures they produce. *Exit: your Carmageddon search runs 3×/day against eBay, you can read verdicts in the UI, and a match reaches your inbox.* (The typed form was planned for Phase 2 by v1.35 and brought forward before the Phase 1 exit — see Phase 2 below for why it could not wait for the interviewer. Phase 1 also stays open until the MVP is where the owner wants it, rather than closing when its first task list is done, so it takes on further tasks as they are identified; the development plan lists them. The first of those is the wish list, v1.36.)

**Phase 2 — Notifications.** 08:00 digest, `Notification` idempotency for every channel, the backfill and scan summary email, proper templates with English summaries, currency in email, and the retention job from §13 so candidates and media stop accumulating. *Exit: you stop refreshing tabs for eBay.* (Swapped with the interviewer at the Phase 0 exit on the grounds that "the manual spec editor already gives a way to create items". v1.35 cashes that in: the Phase 1 editor was a raw JSON textarea, which is a way to create items for the developer who wrote the schema and not for anyone else, and the swap left it as the only one for two phases rather than one. The typed form has no dependency on the interviewer — it is a typed editor over schemas that have existed since P1-02 — so it was taken out of Phase 3, scheduled here first, and then brought forward into Phase 1 so the exit is not reached with JSON as the only way in. §8's "the interviewer is a convenience, not a gatekeeper" is only true once the thing it is a convenience over exists.)

**Phase 3 — Interviewer.** Chat UI with streaming, typed `propose_spec` (settings/criteria split), backfill-before-agree as calibration, labelled image upload, optional `search_images`, spec versioning with side-by-side diffs, Agree flow, amendment flow, "Show prompt" on verdicts. Direct form editing was listed here until v1.35 and is Phase 1 work (P1-18). Whether the spec card the chat shows and the form that edits it become one component is decided here, where the chat is the third renderer and the shape of the answer is known. *Exit: you create the Power Mac 5500 item by conversation and amend it.*

**Phase 4 — More sources.** Vinted adapter (informed by the spike, with blocked-status reporting and cookie persistence), Yahoo Auctions JP, Mercari JP, Japanese query proposals from the interviewer, remote-worker mode (`WORKER_SOURCES`, media upload via API). *Exit: all four v1 sources live; Vinted worker running wherever the spike said it must.*

**Phase 5 — Judgement quality.** Grading scales with example images (editable any time), "Scan current listings" on demand, feedback and challenge loop (re-review, fold into spec), relist detection and the suppression toggle, per-criterion `onUnknown` hardening, retention job, costs page and budget cap, batch-mode reviews. *Exit: the reviewer improves from your corrections; costs are visible.*

**Phase 6 — Open-source release.** README and RUNNING.md, ADAPTERS.md with the `_template` package, `.env.example`, MIT licence, issue templates, a "sources status" table maintained in the repo, and the first-run setup token from §12 so a stranger's instance cannot be claimed by someone else. *Exit: someone else can run their own instance in fifteen minutes.*

Deferred backlog: Facebook Marketplace (home worker only), Gumtree, quiet hours, TOTP, push/Telegram notifications, ending-soon reminders, sold-price history from retained candidates, and a per-item **variant catalogue** (names, known model/SKU codes, identifying features, reference images) in which a seller-supplied code is one piece of evidence ranked below photos and description — a wrong code can add a note or make a verdict uncertain, never reject on its own; catalogue codes can also seed search queries for the Japanese sources.

---

## 18. Risks and how the design absorbs them

*Scraper breakage* — each adapter is isolated with recorded fixtures and a health check surfaced in the UI and digest, so a break is visible within a day and fixed in one package.
*Vinted blocking from a VPS* — the remote worker mode exists for this reason; the spike decides placement before the adapter is built.
*Mercari signing changes* — single adapter; established community knowledge on the scheme.
*Runaway AI cost* — per-poll candidate cap, monthly budget cap, pre-filter before vision, batch mode.
*False negatives (missed wanted items)* — the audit view exposes every rejection with evidence; uncertain-by-default policy for non-quantifiable criteria; challenge loop feeds corrections back.
*Provider lock-in* — the AI SDK abstraction plus role config; prompts are written provider-neutral and tested against two providers in CI.
*eBay keyset approval* — **found by S1-01 and resolved, not as predicted.** A production keyset is self-service but arrives disabled behind the Marketplace Account Deletion gate, so Browse is not usable until that is settled. Goodies Beacon stores no marketplace user data (§4), which makes the exemption truthful and the gate a one-off tick rather than an endpoint to host and an erasure obligation to honour. The alternative — hosting the challenge/notification endpoint — was rejected because it would put an unauthenticated public route in an API whose contract is that everything but `/healthz` and auth returns 401, and would hand every self-hoster a standing obligation.

---

## 19. Open decisions

Licence (MIT) and name (Goodies Beacon, repository `goodies-beacon`) are settled. Nothing is open.

The next step is the development plan: Phase 0 and Phase 1 broken into tickets with acceptance criteria, starting with the repo scaffold and the eBay spike.
