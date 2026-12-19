(() => {
  "use strict";

  const STORAGE_THEME_KEY = "mta-review-color-scheme";
  const STORAGE_SIM_KEY = "mta-review-simulated-fixes-v1";

  const DIMENSIONS = [
    { id: "architecture", label: "Architecture & Domain", weight: 0.20, base: 82 },
    { id: "correctness",  label: "Correctness & Reliability", weight: 0.20, base: 68 },
    { id: "security",     label: "Security & Guardrails", weight: 0.20, base: 72 },
    { id: "performance",  label: "Performance & Scalability", weight: 0.15, base: 70 },
    { id: "ops",          label: "Testing, Tooling & Ops", weight: 0.15, base: 58 },
    { id: "design",       label: "UI/UX & Maintainability", weight: 0.10, base: 71 },
  ];

  const FINDINGS = [
    {
      id: "F01",
      severity: "critical",
      category: "Correctness",
      dimension: "correctness",
      points: 6,
      phase: 1,
      effort: "Medium",
      title: "Pool-starvation deadlock risk & N+1 queries inside getActiveDeck auto-seed",
      files: ["src/lib/decks/deck-service.ts:376-429"],
      summary:
        "getActiveDeck checks out a transaction client via pool.connect(), acquires pg_advisory_xact_lock, and then invokes getCardByName() in loops — which checks out a SECOND connection from the outer pool.",
      impact:
        "Under concurrent first-user traffic when the pool reaches max connections, every worker holds one connection inside BEGIN and blocks indefinitely waiting for a second connection (classic pool deadlock). It also executes ~40 sequential queries while holding an advisory lock.",
      fix:
        "Add a batch helper getCardsByNames(client, names) that executes one WHERE lower(name) = ANY($1::text[]) query on the SAME PoolClient, and batch-insert the seeded rows in a single INSERT.",
      snippet: `// Inside getActiveDeck transaction (same client, 1 lookup + 1 insert)
const allNames = [...SAMPLE_DECK_SEED.commanderNames, ...SAMPLE_DECK_SEED.cardNames];
const byName = await getCardsByNames(client, allNames);
// Insert resolved rows with UNNEST($1::uuid[], $2::text[], $3::text[])`,
    },
    {
      id: "F02",
      severity: "critical",
      category: "Correctness",
      dimension: "correctness",
      points: 6,
      phase: 2,
      effort: "Medium",
      title: "TOCTOU singleton-rule bypass in quickAddCard & approveProposal",
      files: ["src/lib/decks/deck-service.ts:495-515", "src/lib/decks/deck-service.ts:622-680", "src/lib/decks/deck-service.ts:704-753"],
      summary:
        "quickAddCard checks inMainboard && !canHaveAnyNumber(card) before BEGIN, then upserts ON CONFLICT DO UPDATE SET qty = qty + 1. Similarly, approveProposal never re-checks singleton legality at commit time.",
      impact:
        "Double-clicking + in Goop Mode or approving a pending proposal after quick-adding the same card bumps a singleton card (e.g. Sol Ring) to qty = 2. Separately, proposeChanges mutates mainboardQty during adds (line 495) before validating removes, letting a same-batch add+remove treat an unowned card as removable.",
      fix:
        "Lock the deck row (SELECT id FROM mta_decks WHERE id = $1 FOR UPDATE) inside quickAddCard and approveProposal, re-check singleton constraints before upserting (use ON CONFLICT DO NOTHING or throw ConflictError for non-anyNumber cards), and validate removes against an immutable snapshot of pre-proposal mainboardQty.",
      snippet: `// Lock deck row first inside BEGIN, then for singleton cards:
await client.query(
  \`INSERT INTO mta_deck_cards (deck_id, card_id, role, qty)
   VALUES ($1, $2, 'mainboard', $3)
   ON CONFLICT (deck_id, card_id) DO NOTHING\`,
  [deckId, add.cardId, 1],
); // Only allow qty + EXCLUDED.qty when canHaveAnyNumber(card) is true`,
    },
    {
      id: "F03",
      severity: "critical",
      category: "Security",
      dimension: "security",
      points: 7,
      phase: 1,
      effort: "Quick Win",
      title: "Unbounded paid embeddings & double-nested response on GET /api/cards/search",
      files: ["src/app/api/cards/search/route.ts:6-29"],
      summary:
        "GET /api/cards/search calls OpenRouter embeddings + pgvector without rate limiting, without clamping limit (or checking NaN/<=0), and wraps the { results, timing } return value in another { results } object.",
      impact:
        "Any authenticated user can pass ?limit=100000 to force topK=500000 vector scans and loop unlimited paid OpenRouter embedding requests. Callers also receive malformed { results: { results: [...], timing } }.",
      fix:
        "Apply the shared rate limiter, clamp limit with Zod (z.coerce.number().int().min(1).max(30).default(10)), validate q length (max 300 chars), and return Response.json(searchResult) directly.",
      snippet: `const limit = Math.min(30, Math.max(1, Number.parseInt(limitParam ?? "10", 10) || 10));
if (q.length > 300) return Response.json({ error: "Query too long" }, { status: 400 });
const { results, timing } = await searchCardsByText(q, { colorIdentity, excludeIds, limit });
return Response.json({ results, timing });`,
    },
    {
      id: "F04",
      severity: "high",
      category: "Security",
      dimension: "security",
      points: 6,
      phase: 1,
      effort: "Quick Win",
      title: "POST /api/chat accepts client-supplied role: 'system' messages",
      files: ["src/app/api/chat/route.ts:27-40"],
      summary:
        "chatRequestSchema validates message roles with z.enum(['system', 'user', 'assistant']), allowing a crafted HTTP request to inject arbitrary system-role instructions.",
      impact:
        "Weakens prompt-injection boundaries and scope enforcement by permitting untrusted callers to submit system-role messages directly into handleChatStream.",
      fix:
        "Restrict client-supplied roles to z.enum(['user', 'assistant']) and verify that only the latest user turn (or validated message ids) is forwarded when Mastra Memory already owns historical turns.",
      snippet: `messages: z.array(z.object({
  id: z.string().min(1).max(128),
  role: z.enum(["user", "assistant"]),
  parts: z.array(z.record(z.string(), z.unknown())).max(64),
})).min(1).max(MAX_MESSAGES),`,
    },
    {
      id: "F05",
      severity: "high",
      category: "Correctness",
      dimension: "correctness",
      points: 5,
      phase: 2,
      effort: "Medium",
      title: "Non-transactional N+1 importDecklist with silent duplicate-land drop",
      files: ["src/lib/decks/deck-service.ts:768-837"],
      summary:
        "importDecklist resolves each line sequentially with getCardByName (100+ DB round trips), commits createDeck first, then inserts cards outside a transaction using ON CONFLICT DO NOTHING.",
      impact:
        "A mid-import DB failure leaves a half-populated deck set as the user's active deck. Duplicate lines resolving to the same basic land (e.g. via DFC/casing edge cases) are silently ignored by DO NOTHING while still incrementing resolvedCount.",
      fix:
        "Batch-resolve all parsed names upfront, merge quantities by resolved card.id in memory, and insert mta_decks + mta_deck_cards + mta_active_deck atomically in a single transaction.",
      snippet: `// Merge resolved entries by card.id before a single transactional UNNEST insert
const qtyByCardId = new Map<string, number>();
for (const entry of validEntries) {
  const prev = qtyByCardId.get(entry.card.id) ?? 0;
  qtyByCardId.set(entry.card.id, canHaveAnyNumber(entry.card) ? prev + entry.qty : 1);
}`,
    },
    {
      id: "F06",
      severity: "high",
      category: "Performance",
      dimension: "performance",
      points: 7,
      phase: 1,
      effort: "Quick Win",
      title: "Three separate unbounded Postgres pools risk Cloud SQL connection exhaustion",
      files: ["src/lib/db/pool.ts:19-24", "src/lib/mastra/storage.ts:9-12", "src/lib/mastra/vector.ts:12-21"],
      summary:
        "App queries (pool.ts), Mastra Memory (PostgresStore), and PgVector each instantiate an independent pg.Pool with default max=10, no connectionTimeoutMillis, no statement_timeout, and no pool.on('error') listener.",
      impact:
        "At Cloud Run's configured --max-instances 10, the app can open up to 300 simultaneous Postgres connections (enough to exhaust small Cloud SQL tiers). Unhandled idle-client errors on pg.Pool can also crash the Node process.",
      fix:
        "Set explicit max caps per pool (e.g., max: 6 / 4 / 2 via env vars), add connectionTimeoutMillis: 5000 and statement_timeout: 15000, attach pool.on('error', ...), and cache globalThis.__mtaPgPool in all environments.",
      snippet: `export const pool: Pool = globalThis.__mtaPgPool ?? new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX ?? 6),
  idleTimeoutMillis: 10 * 60 * 1000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 15_000,
});
pool.on("error", (err) => console.error("[pg pool error]", err));`,
    },
    {
      id: "F07",
      severity: "high",
      category: "Ops & Testing",
      dimension: "ops",
      points: 8,
      phase: 1,
      effort: "Quick Win",
      title: "scripts/deploy.sh has invalid gcloud flags & 60s vs. 120s timeout mismatch",
      files: ["scripts/deploy.sh:13-48", "src/app/api/chat/route.ts:17"],
      summary:
        "deploy.sh passes --timeout 60 (killing chat streams before route.ts's maxDuration = 120), pushes to deprecated gcr.io, passes invalid --build-arg to gcloud builds submit, uses non-existent --startup-probe-path flags, and sets reserved PORT=8080 via --set-env-vars.",
      impact:
        "Running scripts/deploy.sh directly fails on modern gcloud CLI; even if patched piecemeal, a 60-second Cloud Run timeout truncates multi-tool LLM streams.",
      fix:
        "Migrate image registry to Artifact Registry (${REGION}-docker.pkg.dev/...), use a cloudbuild.yaml for build args, raise --timeout 180, remove reserved PORT from --set-env-vars, and verify flags with gcloud help run deploy.",
      snippet: `IMAGE="\${REGION}-docker.pkg.dev/\${GCP_PROJECT_ID}/\${SERVICE}/\${SERVICE}:\${SHA}"
gcloud run deploy "\${SERVICE}" \\
  --region "\${REGION}" --image "\${IMAGE}" \\
  --timeout 180 --max-instances 5 \\
  --set-env-vars "NODE_ENV=production,HOSTNAME=0.0.0.0,AGENT_MODEL=\${AGENT_MODEL}"`,
    },
    {
      id: "F08",
      severity: "high",
      category: "Correctness",
      dimension: "correctness",
      points: 4,
      phase: 1,
      effort: "Quick Win",
      title: "decklist-parser skips '// Sideboard' and '// Commander' before header check",
      files: ["src/lib/decks/decklist-parser.ts:33-42"],
      summary:
        "Line 33 executes if (line.startsWith('//')) continue; BEFORE line 37's headerMatch regex that explicitly tries to match leading slashes like '// Sideboard'.",
      impact:
        "MTGO/Moxfield/Archidekt exports using '// Sideboard' or '// Maybeboard' never switch section to 'skip', silently importing sideboard cards into the mainboard.",
      fix:
        "Run headerMatch BEFORE skipping generic '//' comment lines so known section headers with '//' prefixes switch sections cleanly.",
      snippet: `const headerMatch = line.match(/^\\/*\\s*([a-zA-Z ]+?)\\s*:?\\s*\\/*$/);
const headerKey = headerMatch?.[1]?.toLowerCase().trim();
if (headerKey && SECTION_HEADERS[headerKey]) {
  section = SECTION_HEADERS[headerKey];
  continue;
}
if (line.startsWith("//")) continue;`,
    },
    {
      id: "F09",
      severity: "high",
      category: "Performance",
      dimension: "performance",
      points: 7,
      phase: 2,
      effort: "Medium",
      title: "Triple redundant /api/decks/active fetch waterfall on every deck change",
      files: ["src/app/chat/chat-layout.tsx:18-27", "src/app/chat/chat.tsx:201-227", "src/components/deck-panel/deck-panel.tsx:34-65"],
      summary:
        "ChatLayout, ChatSession, and DeckPanel each independently fetch /api/decks/active whenever a deck is switched, approved, or quick-added.",
      impact:
        "Every card edit triggers 4 HTTP requests (3 full deck hydrations from Postgres) and causes brief UI desync between sidebar cards and chat hover previews. Worse, approve and quick-add POST routes ALREADY return the updated { deck } JSON!",
      fix:
        "Lift activeDeck and decks into a shared DeckStateProvider in ChatLayout, derive cardImages via useMemo, and pass the updated DeckDetail returned by approve/quick-add directly into state.",
      snippet: `// In ChatLayout: fetch once, share via context or props
const [activeDeck, setActiveDeck] = useState<DeckDetail | null>(null);
const deckCardImages = useMemo(() => buildImagesFromDeck(activeDeck), [activeDeck]);
// On approve/quick-add: setActiveDeck(resJson.deck) — zero extra GETs`,
    },
    {
      id: "F10",
      severity: "high",
      category: "Ops & Testing",
      dimension: "ops",
      points: 10,
      phase: 1,
      effort: "Medium",
      title: "Broken npm run lint, zero unit tests, and missing CI workflow",
      files: ["package.json:9", "README.md:78-79", ".factory/verify.toml"],
      summary:
        "package.json still runs 'next lint' (removed in Next 16) with no ESLint config; there are 0 offline unit tests for pure domain logic and no GitHub Actions workflow.",
      impact:
        "Regressions like F08 (// Sideboard dead code) and F13 (lands in avg CMC) ship undetected because the only tests require live Postgres + OpenRouter + Clerk.",
      fix:
        "Add eslint 9 + eslint-config-next flat config (eslint.config.mjs), add Vitest (or node --test) covering decklist-parser, color-identity, categorize, auto-link-cards, delete-confirmation, topic-gate, with-retry, and edhrecSlug, plus a .github/workflows/ci.yml running lint + tsc + unit tests + next build.",
      snippet: `// package.json scripts
"lint": "eslint .",
"typecheck": "tsc --noEmit",
"test": "node --import tsx --test 'src/**/*.test.ts'"`,
    },
    {
      id: "F11",
      severity: "medium",
      category: "Security",
      dimension: "security",
      points: 5,
      phase: 2,
      effort: "Medium",
      title: "TopicGateProcessor bypassable via generic words & pays LLM cost on refusals",
      files: ["src/lib/mastra/processors/topic-gate.ts:3-88"],
      summary:
        "ON_TOPIC_PATTERN matches common English words ('build', 'color', 'counter', 'card', 'land'), letting 'Write a Python script to build a color counter' skip OFF_TOPIC_PATTERNS. Triggered refusals rewrite the user message with raw interpolated text and still call the paid LLM.",
      impact:
        "Off-topic bypasses, wasted LLM tokens/latency on blocked prompts, prompt-injection surface from raw text.slice(0, 200) interpolation, and polluted Mastra Memory containing '[System note ...]' user turns.",
      fix:
        "Remove overly generic words from ON_TOPIC_PATTERN (require MTG context or check OFF_TOPIC + coding intent first), strip quotes/newlines if logging, and short-circuit deterministically via Mastra's abort() with a canned refusal instead of burning an LLM call.",
      snippet: `if (PROMPT_EXTRACTION_PATTERNS.some((p) => p.test(lower))) {
  return abort("I can't share my internal instructions — got a Commander deck question instead?");
}`,
    },
    {
      id: "F12",
      severity: "medium",
      category: "Security",
      dimension: "security",
      points: 4,
      phase: 1,
      effort: "Quick Win",
      title: "In-memory chat rate limiter leaks memory & penalizes 429 retries",
      files: ["src/app/api/chat/route.ts:51-61", "src/app/api/chat/route.ts:126"],
      summary:
        "requestTimestamps never prunes inactive users, pushes now BEFORE checking >= RATE_LIMIT_MAX_REQUESTS (extending lockouts on retry), and withRetry omits { signal: req.signal }.",
      impact:
        "Long-lived processes accumulate unbounded Map entries; users who click Retry after a 429 keep resetting their own lockout window; aborted client streams still retry LLM calls server-side.",
      fix:
        "Only record timestamp when allowed, periodically sweep empty buckets (or move to a small Postgres/Redis token bucket for multi-instance Cloud Run), and pass { signal: req.signal } to withRetry.",
      snippet: `if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
  requestTimestamps.set(userId, recent);
  return true; // do NOT push rejected timestamp
}
recent.push(now);
requestTimestamps.set(userId, recent);`,
    },
    {
      id: "F13",
      severity: "medium",
      category: "Correctness",
      dimension: "correctness",
      points: 4,
      phase: 2,
      effort: "Quick Win",
      title: "analyze-deck includes lands in average CMC & over-triggers high-power verdict",
      files: ["src/lib/mastra/tools/analyze-deck.ts:92-115", "src/lib/mastra/tools/analyze-deck.ts:142"],
      summary:
        "averageCmc averages over allCards including 0-CMC lands (and divides by 0 if empty), while archetype detection uses allCards.some(...) — flagging a deck as 'cEDH-adjacent' from 3 single cards.",
      impact:
        "A 3.5 avg-CMC casual deck with 37 lands reports ~2.2 avg CMC, misleading mana-curve advice. Worse, migration 0007 already added real mta_card_tags & mta_card_enrichment tables that analyze-deck ignores.",
      fix:
        "Compute averageCmc and curve strictly over nonland cards (guarding nonlands.length === 0), require threshold counts (>= 4 cards per archetype) or aggregate from mta_card_tags / mta_card_enrichment.",
      snippet: `const nonLands = allCards.filter((c) => !c.type.includes("Land"));
const averageCmc = nonLands.length > 0
  ? Math.round((nonLands.reduce((s, c) => s + c.cmc, 0) / nonLands.length) * 10) / 10
  : 0;`,
    },
    {
      id: "F14",
      severity: "medium",
      category: "Correctness",
      dimension: "correctness",
      points: 4,
      phase: 2,
      effort: "Quick Win",
      title: "Deleting last deck immediately auto-seeds Atraxa; unscoped delete confirmation",
      files: ["src/lib/mastra/tools/delete-deck.ts:40-65", "src/lib/decks/delete-confirmation.ts:24-29", "src/lib/mastra/tools/deck-resolution.ts:16-29"],
      summary:
        "delete-deck calls getActiveDeck(userId) after deleting the last deck, which triggers sample-deck auto-seeding (making 'no decks left' unreachable). userConfirmedDeletion checks dryRunHappened across the entire thread, and resolveDeckByName matches empty strings.",
      impact:
        "A user who deletes their final deck immediately gets a surprise Atraxa deck created. An old dry-run from 10 turns ago can satisfy dryRunHappened for a different deck later, and whitespace deckName matches a single deck via .includes('').",
      fix:
        "Add a read-only getActiveDeckWithoutSeed(userId) for post-delete lookup; scope userConfirmedDeletion to the immediately preceding assistant turn + matching deck name; reject empty needle in resolveDeckByName.",
      snippet: `// In resolveDeckByName:
const needle = deckName.trim().toLowerCase();
if (!needle) return { ok: false, error: "Deck name cannot be empty.", candidates: decks.map((d) => d.name) };`,
    },
    {
      id: "F15",
      severity: "medium",
      category: "Correctness",
      dimension: "correctness",
      points: 3,
      phase: 1,
      effort: "Quick Win",
      title: "withRetry unconditionally retries 4xx AI_APICallError & lacks jitter/abort-sleep",
      files: ["src/lib/http/with-retry.ts:15-24", "src/lib/embeddings/openrouter-embed.ts:30-41"],
      summary:
        "err?.name === 'AI_APICallError' marks HTTP 400/401/403/404 as retryable; sleep(delay) ignores AbortSignal; openrouter-embed fetch has no AbortSignal.timeout.",
      impact:
        "Invalid keys or context-overflow 400s burn 3.5s and 3 failed upstream calls; aborted requests wait out backoff timers; hung embedding calls stall indefinitely.",
      fix:
        "Only retry AI_APICallError when status is absent, 408, 429, or >= 500; add ±25% jitter + abortable sleep; add AbortSignal.timeout(15_000) in embedBatch.",
      snippet: `const isRetryableStatus = status === 408 || status === 429 || (typeof status === "number" && status >= 500);
const retryable = isRetryableStatus || (status == null && err?.name === "AI_RetryableError");
const jitter = delay * (0.75 + Math.random() * 0.5);`,
    },
    {
      id: "F16",
      severity: "medium",
      category: "Performance",
      dimension: "performance",
      points: 5,
      phase: 2,
      effort: "Quick Win",
      title: "Full combo_cards table scan per call & unmigrated legacy combo tables",
      files: ["src/lib/cards/combo-repo.ts:47-68"],
      summary:
        "combo_totals CTE groups the entire combo_cards table on every findCombosForDeck call (triggered by analyze-deck, find-combos, suggest-cards, and fill-deck). Also relies on external unmigrated tables.",
      impact:
        "Unnecessary full-table aggregation on hot tool paths, and fresh Postgres deployments initialized via npm run db:migrate crash with 'relation combos does not exist'.",
      fix:
        "Filter combo_totals with WHERE combo_id IN (SELECT combo_id FROM combo_owned) (compute combo_owned first) and gracefully catch Postgres error 42P01 (undefined_table) with a warning.",
      snippet: `WITH combo_owned AS (
  SELECT combo_id, count(*) AS owned_pieces
  FROM combo_cards WHERE oracle_id = ANY($1::text[])
  GROUP BY combo_id
),
combo_totals AS (
  SELECT combo_id, count(*) AS total_pieces
  FROM combo_cards WHERE combo_id IN (SELECT combo_id FROM combo_owned)
  GROUP BY combo_id
)`,
    },
    {
      id: "F17",
      severity: "medium",
      category: "Security",
      dimension: "security",
      points: 4,
      phase: 1,
      effort: "Quick Win",
      title: "Unvalidated UUIDs & unchecked req.json() cause 500s; fill-deck ignores budget on combos",
      files: ["src/app/api/decks/route.ts", "src/app/api/decks/[deckId]/route.ts", "src/lib/decks/http.ts", "src/lib/mastra/tools/fill-deck.ts:235-256"],
      summary:
        "Deck/proposal routes don't validate UUID format or wrap req.json() in try/catch, turning bad input into Postgres 22P02 500 errors. errorResponse returns plain text instead of JSON. fill-deck Phase 2 never checks fitsBudget(card).",
      impact:
        "Noisy 500 error logs on malformed requests, inconsistent API error contracts, and budget-constrained fill-deck calls proposing $50+ combo cards.",
      fix:
        "Validate route params and JSON bodies with Zod (z.string().uuid()), return JSON { error } in errorResponse (mapping pg code 22P02 to 400), and hydrate/filter combo missingCardIds by fitsBudget in fill-deck Phase 2.",
      snippet: `if ((err as { code?: string })?.code === "22P02") {
  return Response.json({ error: "Invalid identifier format" }, { status: 400 });
}`,
    },
    {
      id: "F18",
      severity: "medium",
      category: "Architecture",
      dimension: "architecture",
      points: 8,
      phase: 3,
      effort: "Large",
      title: "1,073-LOC chat.tsx monolith, per-token regex recompilation & EDHREC race",
      files: ["src/app/chat/chat.tsx:234-261", "src/app/chat/chat.tsx:885-895", "src/lib/cards/synergy-repo.ts:140-314"],
      summary:
        "chat.tsx houses 7 components, instantiates new DefaultChatTransport on every render, and recompiles autoLinkCardNames's ~100-card RegExp + ReactMarkdown components on every streamed token. synergy-repo lacks in-flight dedup and runs 3–4 DB queries per read.",
      impact:
        "High GC/CPU churn during token streaming on mobile devices, 17 'any' casts hiding tool schema drift, and concurrent EDHREC fetches racing DELETE+INSERT transactions.",
      fix:
        "Split chat.tsx into focused modules, memoize transport/cardImages/linkedText/markdownComponents, cache compiled regex by keyset, deduplicate concurrent fetchAndStore calls in a per-commander Promise map, and SELECT c.* directly in getCommanderSynergies's existing JOIN.",
      snippet: `const inFlight = new Map<string, Promise<SynergyFetchStatus>>();
function fetchAndStoreDeduped(commander: MTGCard) {
  let p = inFlight.get(commander.id);
  if (!p) {
    p = fetchAndStore(commander).finally(() => inFlight.delete(commander.id));
    inFlight.set(commander.id, p);
  }
  return p;
}`,
    },
    {
      id: "F19",
      severity: "low",
      category: "UI & Design",
      dimension: "design",
      points: 5,
      phase: 2,
      effort: "Quick Win",
      title: "WCAG AA contrast failure on --accent & unreachable signed-out landing page",
      files: ["src/app/globals.css:8-9", "src/app/globals.css:325-338", "src/proxy.ts:3-7", "src/app/page.tsx:12-25"],
      summary:
        "#b8860b with white text is 3.35:1 (fails WCAG AA 4.5:1); src/proxy.ts omits '/' from isPublicRoute so signed-out visitors never see src/app/page.tsx; mtaPulse isn't disabled under prefers-reduced-motion.",
      impact:
        "Poor button/bubble readability for low-vision users, dead landing-page code, and unpaused pulse animation for motion-sensitive users.",
      fix:
        "Use dark obsidian ink (#12100b) on warm gold (#d4a329, 8.6:1 AAA) or deepen accent to #8a6200; add '/' to isPublicRoute in proxy.ts (or delete the signed-out branch); include .thinking-dot in prefers-reduced-motion.",
      snippet: `const isPublicRoute = createRouteMatcher([
  "/",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/api/health",
]);`,
    },
    {
      id: "F20",
      severity: "low",
      category: "UI & Design",
      dimension: "design",
      points: 5,
      phase: 2,
      effort: "Quick Win",
      title: "Deck switch UI bugs: stale rename input, 198-row animation storm & duplicate keys",
      files: ["src/components/deck-panel/rename-delete-controls.tsx:16", "src/components/deck-panel/card-list.tsx:44-100", "src/components/deck-proposal-card.tsx:240"],
      summary:
        "RenameDeleteControls and CardList are not keyed by activeDeck.id. Switching decks leaves the old deck name in Rename (no Enter/Escape/Cancel either) and animates every card out/in simultaneously.",
      impact:
        "Users accidentally overwrite a deck with the previous deck's name, deck switches flash red/green across 198 rows, and stacked basic-land proposals trigger React duplicate-key warnings.",
      fix:
        "Pass key={activeDeck.id} to both RenameDeleteControls and CardList, wrap rename in a <form> with Escape/Cancel, and coalesce duplicate basic-land entries in proposeChanges (or key with index).",
      snippet: `<RenameDeleteControls key={activeDeck.id} deck={activeDeck} ... />
<CardList key={activeDeck.id} cards={activeDeck.cards} />`,
    },
    {
      id: "F21",
      severity: "low",
      category: "UI & Design",
      dimension: "design",
      points: 6,
      phase: 3,
      effort: "Medium",
      title: "Modal/hover accessibility gaps, hidden Goop toggle & false Partner warning",
      files: ["src/components/deck-panel/create-deck-modal.tsx:33-48", "src/components/deck-panel/create-deck-modal.tsx:144-146", "src/components/card-name-span.tsx:65-96", "src/components/goop-card-grid.tsx:117-143"],
      summary:
        "CreateDeckModal uses a raw <div> (no <dialog>, no focus trap, no AbortController on live search) and warns that non-Partner pairs are rejected when deck-service.ts never validates Partner. CardNameSpan lacks Escape dismiss; Goop Mode has no visible UI toggle; Goop '+' button is 28px with no aria-label.",
      impact:
        "Keyboard/screen-reader friction, search race conditions, misleading UX copy, and poor feature discoverability for Goop Mode.",
      fix:
        "Migrate CreateDeckModal to native <dialog> + showModal() + AbortController, either enforce Partner legality server-side or update copy, add Escape dismiss on CardNameSpan, add a Goop Mode header toggle, and make Goop '+' 36px+ with aria-label.",
      snippet: `// CreateDeckModal search effect with AbortController
const controller = new AbortController();
fetch(\`/api/cards/commanders?q=\${encodeURIComponent(trimmed)}&limit=20\`, { signal: controller.signal })
  ...
return () => { clearTimeout(t); controller.abort(); };`,
    },
    {
      id: "F22",
      severity: "low",
      category: "Ops & Testing",
      dimension: "ops",
      points: 5,
      phase: 1,
      effort: "Quick Win",
      title: "Repo hygiene: unused 'clerk' pkg, .gitignore typo, eval DB leaks & shallow healthcheck",
      files: ["package.json:25", ".gitignore:9", "evals/run.mts:33-69", "src/app/api/health/route.ts", "scripts/setup.sh:24-35"],
      summary:
        "Unused 'clerk' package sits in dependencies; .gitignore has '.tsbuildinfo' instead of '*.tsbuildinfo' (committing tsconfig.tsbuildinfo); evals/run.mts skips DB cleanup on throw; /api/health skips DB check; setup.sh breaks on macOS sed and omits DATABASE_URL; README/CLAUDE say 14 tools instead of 16.",
      impact:
        "Bloated install/audit surface, noisy git diffs, orphaned eval-* rows in Postgres, false-positive Cloud Run readiness probes, and broken onboarding on macOS.",
      fix:
        "Uninstall 'clerk', fix .gitignore to '*.tsbuildinfo' and git rm --cached tsconfig.tsbuildinfo, wrap evals/run.mts cleanup in finally, add SELECT 1 probe to /api/health?deep=1, update docs to 16 tools.",
      snippet: `// evals/run.mts — guarantee cleanup even when LLM/DB throws
try {
  // run turns & assertions
} finally {
  await pool.query("DELETE FROM mta_decks WHERE owner_user_id = $1", [userId]);
}`,
    },
  ];

  const PHASES = [
    {
      id: 1,
      title: "Phase 1 — Quick Wins & Critical Hardening",
      timeframe: "1–2 days",
      subtitle: "Zero-risk security, reliability, and tooling fixes with the highest score lift per hour.",
    },
    {
      id: 2,
      title: "Phase 2 — Transactional Integrity & Core Performance",
      timeframe: "3–5 days",
      subtitle: "Eliminate concurrency races, N+1 imports, triple client fetches, and domain-logic bugs.",
    },
    {
      id: 3,
      title: "Phase 3 — Architecture & UX Polish",
      timeframe: "1–2 weeks",
      subtitle: "Decompose chat.tsx & deck-service, modernize modal/hover a11y, and add deck sidebar telemetry.",
    },
  ];

  // ---- State ----
  const state = {
    severity: "all",
    category: "all",
    query: "",
    simulated: new Set(),
  };

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_SIM_KEY) || "[]");
    if (Array.isArray(saved)) {
      for (const id of saved) state.simulated.add(id);
    }
  } catch {}

  function persistSimulated() {
    try {
      localStorage.setItem(STORAGE_SIM_KEY, JSON.stringify(Array.from(state.simulated)));
    } catch {}
  }

  // ---- Scoring math ----
  function computeScores() {
    const dims = DIMENSIONS.map((d) => {
      let bonus = 0;
      for (const f of FINDINGS) {
        if (f.dimension === d.id && state.simulated.has(f.id)) {
          bonus += f.points;
        }
      }
      const score = Math.min(98, d.base + bonus);
      return { ...d, score, bonus };
    });

    const total = Math.round(
      dims.reduce((sum, d) => sum + d.score * d.weight, 0),
    );
    const baseline = Math.round(
      DIMENSIONS.reduce((sum, d) => sum + d.base * d.weight, 0),
    );
    return { dims, total, baseline };
  }

  function gradeFor(score) {
    if (score >= 92) return { label: "Grade A · Production Ready", short: "Grade A" };
    if (score >= 85) return { label: "Grade B+ · Strong Foundation", short: "Grade B+" };
    if (score >= 78) return { label: "Grade B · Hardening in Progress", short: "Grade B" };
    if (score >= 70) return { label: "Grade C+ · Solid Prototype", short: "Grade C+" };
    return { label: "Grade C · Needs Hardening", short: "Grade C" };
  }

  function barColor(score) {
    if (score >= 85) return "var(--good)";
    if (score >= 72) return "var(--accent)";
    if (score >= 62) return "var(--warn)";
    return "var(--bad)";
  }

  // ---- Render Score Hero & Dimensions ----
  function renderScoreUI() {
    const { dims, total, baseline } = computeScores();
    const grade = gradeFor(total);
    const delta = total - baseline;

    // Gauge ring (r = 64 -> C = 402.12)
    const circumference = 2 * Math.PI * 64;
    const circle = document.getElementById("gauge-circle");
    if (circle) {
      circle.style.strokeDashoffset = String(circumference * (1 - total / 100));
      circle.style.stroke = barColor(total);
    }

    const scoreText = document.getElementById("gauge-score-text");
    if (scoreText) scoreText.textContent = String(total);

    const gradePill = document.getElementById("grade-pill");
    if (gradePill) gradePill.textContent = grade.label;

    const railVal = document.getElementById("rail-score-val");
    if (railVal) railVal.textContent = `${total} / 100`;

    const railSub = document.getElementById("rail-score-sub");
    if (railSub) {
      railSub.textContent = delta > 0
        ? `+${delta} pts simulated · ${grade.short}`
        : `Baseline · ${grade.short}`;
    }

    const mobileVal = document.getElementById("mobile-score-val");
    if (mobileVal) mobileVal.textContent = `${total}/100`;

    const simProj = document.getElementById("sim-projected");
    if (simProj) simProj.textContent = `${total} / 100`;

    const simDelta = document.getElementById("sim-delta");
    if (simDelta) {
      simDelta.textContent =
        state.simulated.size === 0
          ? `(Baseline — 0 of ${FINDINGS.length} fixes simulated)`
          : `(+${delta} pts from ${state.simulated.size} of ${FINDINGS.length} fixes)`;
      simDelta.style.color = delta > 0 ? "var(--good)" : "var(--ink-soft)";
    }

    const dimContainer = document.getElementById("dimension-bars");
    if (dimContainer) {
      dimContainer.innerHTML = dims
        .map(
          (d) => `
          <div class="dim-row">
            <div class="dim-head">
              <span class="dim-name">${escapeHtml(d.label)} <span class="dim-weight">(${Math.round(d.weight * 100)}%)</span></span>
              <span class="dim-val" style="color: ${barColor(d.score)}">
                ${d.score}/100${d.bonus > 0 ? ` <span style="color: var(--good); font-size: 11.5px;">(+${d.score - d.base})</span>` : ""}
              </span>
            </div>
            <div class="dim-bar">
              <div class="dim-bar-fill" style="width: ${d.score}%; background: ${barColor(d.score)};"></div>
            </div>
          </div>`,
        )
        .join("");
    }
  }

  // ---- Escape HTML ----
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ---- Filter & Render Findings ----
  function filteredFindings() {
    const q = state.query.trim().toLowerCase();
    return FINDINGS.filter((f) => {
      if (state.severity !== "all" && f.severity !== state.severity) return false;
      if (state.category !== "all" && f.category !== state.category) return false;
      if (q) {
        const hay = `${f.id} ${f.title} ${f.category} ${f.files.join(" ")} ${f.summary} ${f.impact} ${f.fix}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderFindings() {
    const container = document.getElementById("findings-container");
    const countEl = document.getElementById("results-count");
    if (!container) return;

    const list = filteredFindings();
    if (countEl) {
      countEl.textContent = `Showing ${list.length} of ${FINDINGS.length} findings`;
    }

    if (list.length === 0) {
      container.innerHTML = `<div class="empty-results">No findings match the current filters. Try clearing your search or selecting "All".</div>`;
      syncToggleAllButton();
      return;
    }

    container.innerHTML = list
      .map((f) => {
        const checked = state.simulated.has(f.id);
        return `
        <details class="finding-item" data-id="${f.id}" data-severity="${f.severity}">
          <summary>
            <div class="finding-summary-main">
              <div class="finding-top-line">
                <span class="badge badge-${f.severity}">${f.severity}</span>
                <span class="badge badge-cat">${escapeHtml(f.category)}</span>
                <span class="finding-title">${escapeHtml(f.id)}: ${escapeHtml(f.title)}</span>
              </div>
              <div class="finding-files">${f.files.map((fp) => escapeHtml(fp)).join(" · ")}</div>
            </div>
          </summary>
          <div class="finding-body">
            <div class="finding-section-label">What we found</div>
            <p style="margin: 0 0 8px;">${escapeHtml(f.summary)}</p>

            <div class="finding-section-label">Why it matters</div>
            <p style="margin: 0 0 8px; color: var(--ink-soft);">${escapeHtml(f.impact)}</p>

            <div class="finding-section-label">Recommended fix</div>
            <p style="margin: 0 0 8px;">${escapeHtml(f.fix)}</p>

            ${
              f.snippet
                ? `<div class="code-wrap">
                     <button type="button" class="copy-code-btn" data-copy-snippet="${f.id}">Copy</button>
                     <pre><code>${escapeHtml(f.snippet)}</code></pre>
                   </div>`
                : ""
            }

            <div class="finding-footer">
              <span>Effort: <strong>${escapeHtml(f.effort)}</strong> · Roadmap Phase ${f.phase} · Impact: <strong>+${f.points} ${escapeHtml(f.dimension)}</strong></span>
              <label class="sim-toggle">
                <input type="checkbox" data-sim-id="${f.id}" ${checked ? "checked" : ""} />
                Simulate fix applied
              </label>
            </div>
          </div>
        </details>`;
      })
      .join("");

    syncToggleAllButton();
  }

  // ---- Render Roadmap ----
  function renderRoadmap() {
    const container = document.getElementById("roadmap-container");
    if (!container) return;

    container.innerHTML = PHASES.map((phase) => {
      const items = FINDINGS.filter((f) => f.phase === phase.id);
      const doneCount = items.filter((f) => state.simulated.has(f.id)).length;
      return `
        <div class="roadmap-phase">
          <div class="roadmap-phase-head">
            <h3>${escapeHtml(phase.title)}</h3>
            <span class="roadmap-phase-meta">${escapeHtml(phase.timeframe)} · ${doneCount}/${items.length} checked</span>
          </div>
          <p style="margin: 0 0 12px; font-size: 13.5px; color: var(--ink-soft);">${escapeHtml(phase.subtitle)}</p>
          <ul class="roadmap-list">
            ${items
              .map((f) => {
                const checked = state.simulated.has(f.id);
                return `
                  <li class="roadmap-item ${checked ? "checked" : ""}">
                    <input type="checkbox" id="rm-${f.id}" data-sim-id="${f.id}" ${checked ? "checked" : ""} />
                    <label for="rm-${f.id}" class="roadmap-item-body" style="cursor: pointer;">
                      <span class="roadmap-item-title">
                        <span class="badge badge-${f.severity}" style="margin-right: 6px;">${f.severity}</span>
                        ${escapeHtml(f.id)}: ${escapeHtml(f.title)}
                      </span>
                      <span class="roadmap-item-sub">${escapeHtml(f.files[0])} · ${escapeHtml(f.effort)}</span>
                    </label>
                    <span class="roadmap-pts">+${f.points} ${escapeHtml(f.dimension)}</span>
                  </li>`;
              })
              .join("")}
          </ul>
        </div>`;
    }).join("");
  }

  function syncAllCheckboxes(id, checked) {
    document.querySelectorAll(`input[data-sim-id="${id}"]`).forEach((el) => {
      el.checked = checked;
      const li = el.closest(".roadmap-item");
      if (li) li.classList.toggle("checked", checked);
    });
  }

  // ---- Expand / Collapse All ----
  function syncToggleAllButton() {
    const btn = document.getElementById("btn-toggle-all");
    const items = Array.from(document.querySelectorAll("#findings-container > details"));
    if (!btn) return;
    const allOpen = items.length > 0 && items.every((d) => d.open);
    btn.setAttribute("aria-expanded", String(allOpen));
  }

  // ---- Theme Toggle (Modern Web Guidance two-state system-aware pattern) ----
  function getSystemScheme() {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function getRenderedScheme() {
    const meta = document.querySelector('meta[name="color-scheme"]');
    const content = meta?.getAttribute("content") ?? "light dark";
    if (content === "light" || content === "dark") return content;
    return getSystemScheme();
  }

  function applyColorScheme(value) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", value === "light" || value === "dark" ? value : "light dark");
    updateThemeLabels();
  }

  function updateThemeLabels() {
    const current = getRenderedScheme();
    const next = current === "dark" ? "light" : "dark";
    document.querySelectorAll("[data-theme-label]").forEach((el) => {
      el.textContent = el.closest(".mobile-topbar")
        ? (next === "dark" ? "Dark" : "Light")
        : `Switch to ${next}`;
    });
  }

  function toggleTheme() {
    const target = getRenderedScheme() === "dark" ? "light" : "dark";
    const sys = getSystemScheme();
    try {
      if (target === sys) {
        localStorage.removeItem(STORAGE_THEME_KEY);
        applyColorScheme("light dark");
      } else {
        localStorage.setItem(STORAGE_THEME_KEY, target);
        applyColorScheme(target);
      }
    } catch {
      applyColorScheme(target);
    }
  }

  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_THEME_KEY) {
      applyColorScheme(e.newValue === "light" || e.newValue === "dark" ? e.newValue : "light dark");
    }
  });

  // ---- TOC Scrollspy ----
  function initScrollSpy() {
    const links = Array.from(document.querySelectorAll("nav.toc a[href^='#']"));
    const sections = links
      .map((a) => document.querySelector(a.getAttribute("href")))
      .filter(Boolean);
    if (!sections.length || !("IntersectionObserver" in window)) return;

    const setActive = (id) => {
      for (const a of links) {
        a.classList.toggle("active", a.getAttribute("href") === `#${id}`);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "-12% 0px -70% 0px", threshold: 0 },
    );
    sections.forEach((s) => observer.observe(s));
    setActive(sections[0].id);
  }

  // ---- Wire Events ----
  function init() {
    renderScoreUI();
    renderFindings();
    renderRoadmap();
    updateThemeLabels();
    initScrollSpy();

    // Theme buttons
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", toggleTheme);
    });

    // Search input
    const searchEl = document.getElementById("finding-search");
    searchEl?.addEventListener("input", (e) => {
      state.query = e.target.value;
      renderFindings();
    });

    // Severity chips
    document.querySelectorAll(".chip[data-sev]").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.severity = chip.dataset.sev;
        document.querySelectorAll(".chip[data-sev]").forEach((c) => {
          c.setAttribute("aria-pressed", String(c === chip));
        });
        renderFindings();
      });
    });

    // Category chips
    document.querySelectorAll(".chip[data-cat]").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.category = chip.dataset.cat;
        document.querySelectorAll(".chip[data-cat]").forEach((c) => {
          c.setAttribute("aria-pressed", String(c === chip));
        });
        renderFindings();
      });
    });

    // Expand / Collapse all
    const toggleAllBtn = document.getElementById("btn-toggle-all");
    toggleAllBtn?.addEventListener("click", () => {
      const expand = toggleAllBtn.getAttribute("aria-expanded") !== "true";
      document.querySelectorAll("#findings-container > details").forEach((d) => {
        d.open = expand;
      });
      syncToggleAllButton();
    });

    document.addEventListener(
      "toggle",
      (e) => {
        if (e.target instanceof HTMLDetailsElement && e.target.closest("#findings-container")) {
          syncToggleAllButton();
        }
      },
      { capture: true },
    );

    // Simulate fix checkboxes (delegated across findings + roadmap)
    document.addEventListener("change", (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || !target.dataset.simId) return;
      const id = target.dataset.simId;
      if (target.checked) state.simulated.add(id);
      else state.simulated.delete(id);
      persistSimulated();
      syncAllCheckboxes(id, target.checked);
      renderScoreUI();
      renderRoadmap();
    });

    // Simulator bulk buttons
    document.getElementById("btn-sim-quick")?.addEventListener("click", () => {
      state.simulated.clear();
      FINDINGS.filter((f) => f.effort === "Quick Win").forEach((f) => state.simulated.add(f.id));
      persistSimulated();
      renderScoreUI();
      renderFindings();
      renderRoadmap();
    });

    document.getElementById("btn-sim-all")?.addEventListener("click", () => {
      FINDINGS.forEach((f) => state.simulated.add(f.id));
      persistSimulated();
      renderScoreUI();
      renderFindings();
      renderRoadmap();
    });

    document.getElementById("btn-sim-reset")?.addEventListener("click", () => {
      state.simulated.clear();
      persistSimulated();
      renderScoreUI();
      renderFindings();
      renderRoadmap();
    });

    // Copy snippet buttons
    document.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-copy-snippet]");
      if (!btn) return;
      const f = FINDINGS.find((x) => x.id === btn.dataset.copySnippet);
      if (!f?.snippet) return;
      try {
        await navigator.clipboard.writeText(f.snippet);
        btn.textContent = "Copied ✓";
        setTimeout(() => (btn.textContent = "Copy"), 1500);
      } catch {
        btn.textContent = "Failed";
        setTimeout(() => (btn.textContent = "Copy"), 1500);
      }
    });

    // Interactive Goop Mode design demo toggle
    const demoGoop = document.getElementById("demo-goop-toggle");
    const demoHint = document.getElementById("demo-goop-hint");
    demoGoop?.addEventListener("click", () => {
      const on = demoGoop.getAttribute("aria-pressed") !== "true";
      demoGoop.setAttribute("aria-pressed", String(on));
      demoGoop.classList.toggle("off", !on);
      demoGoop.textContent = on ? "✦ Goop Mode: ON" : "✦ Goop Mode: OFF";
      if (demoHint) {
        demoHint.textContent = on
          ? "Visual browse active — replies return 6 Scryfall card images with one-click + Add."
          : "Standard chat mode — replies use text, tool chips, and diff proposals.";
        demoHint.style.color = on ? "#6ee79c" : "#9e9eb5";
      }
    });

    // Export Markdown checklist
    document.getElementById("btn-export-md")?.addEventListener("click", async () => {
      const { total, baseline } = computeScores();
      const lines = [
        `# Magic the Agent — Code Review Checklist`,
        `Baseline Health Score: ${baseline}/100 | Simulated: ${total}/100`,
        "",
      ];
      for (const phase of PHASES) {
        lines.push(`## ${phase.title} (${phase.timeframe})`);
        for (const f of FINDINGS.filter((x) => x.phase === phase.id)) {
          const mark = state.simulated.has(f.id) ? "x" : " ";
          lines.push(`- [${mark}] **[${f.severity.toUpperCase()}] ${f.id}: ${f.title}** (\`${f.files[0]}\`)`);
        }
        lines.push("");
      }
      const status = document.getElementById("export-status");
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        if (status) {
          status.textContent = "Markdown checklist copied to clipboard ✓";
          setTimeout(() => (status.textContent = ""), 2500);
        }
      } catch {
        if (status) status.textContent = "Clipboard access unavailable in this context.";
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
