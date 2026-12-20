(() => {
  "use strict";

  const STORAGE_THEME_KEY = "mta-review-color-scheme";
  const STORAGE_SIM_KEY = "mta-review-simulated-fixes-v2";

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
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Added batch getCardsByNames(client, names) and single-client transactional seeding in deck-service.ts, eliminating cross-connection pool deadlocks and N+1 lookups.",
      title: "Pool-starvation deadlock risk & N+1 queries inside getActiveDeck auto-seed",
      files: ["src/lib/decks/deck-service.ts"],
      summary:
        "getActiveDeck checked out a transaction client via pool.connect(), acquired pg_advisory_xact_lock, and then invoked getCardByName() in loops — checking out a SECOND connection from the outer pool.",
      impact:
        "Under concurrent first-user traffic when the pool reached max connections, every worker held one connection inside BEGIN and blocked indefinitely waiting for a second connection (classic pool deadlock), executing ~40 sequential queries while holding an advisory lock.",
      fix:
        "Added getCardsByNames(client, names) executing one WHERE lower(name) = ANY($1::text[]) query on the SAME PoolClient, and batch-inserted seeded rows inside the transaction.",
      snippet: `// Inside getActiveDeck transaction (same client, 1 lookup + batch insert)
const allNames = [...SAMPLE_DECK_SEED.commanderNames, ...SAMPLE_DECK_SEED.cardNames];
const byName = await getCardsByNames(client, allNames);`,
    },
    {
      id: "F02",
      severity: "critical",
      category: "Correctness",
      dimension: "correctness",
      points: 6,
      phase: 2,
      effort: "Medium",
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Added SELECT ... FOR UPDATE deck row locking in quickAddCard & approveProposal, immutable remove validation in proposeChanges, and coalesced stacked basic-land entries.",
      title: "TOCTOU singleton-rule bypass in quickAddCard & approveProposal",
      files: ["src/lib/decks/deck-service.ts"],
      summary:
        "quickAddCard checked inMainboard && !canHaveAnyNumber(card) before BEGIN, then upserted ON CONFLICT DO UPDATE SET qty = qty + 1. Similarly, approveProposal did not re-check singleton legality at commit time.",
      impact:
        "Double-clicking + in Goop Mode or approving a pending proposal after quick-adding the same card bumped singleton cards (e.g. Sol Ring) to qty = 2. Mutating mainboardQty before validating removes also allowed invalid same-batch add+remove pairs.",
      fix:
        "Locked the deck row (SELECT id FROM mta_decks WHERE id = $1 FOR UPDATE) inside quickAddCard and approveProposal, re-checked singleton constraints at commit time, and validated removes against an immutable pre-proposal snapshot.",
      snippet: `// Lock deck row first inside BEGIN, then enforce singleton rules atomically
await client.query("SELECT id FROM mta_decks WHERE id = $1 FOR UPDATE", [deckId]);
// Singleton cards reject duplicates with ConflictError; only canHaveAnyNumber() increments qty`,
    },
    {
      id: "F03",
      severity: "critical",
      category: "Security",
      dimension: "security",
      points: 7,
      phase: 1,
      effort: "Quick Win",
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Applied shared sliding-window rate limiter, clamped limit to [1, 30] and q to 300 chars, and returned { results, timing } directly without double-nesting.",
      title: "Unbounded paid embeddings & double-nested response on GET /api/cards/search",
      files: ["src/app/api/cards/search/route.ts"],
      summary:
        "GET /api/cards/search called OpenRouter embeddings + pgvector without rate limiting, without clamping limit (or checking NaN/<=0), and wrapped the { results, timing } return value in another { results } object.",
      impact:
        "Any authenticated user could pass ?limit=100000 to force massive vector scans and loop unlimited paid OpenRouter embedding requests, while callers received malformed { results: { results: [...], timing } }.",
      fix:
        "Applied the shared rate limiter, clamped limit to 1..30, bounded q length to 300 chars, and returned Response.json({ results, timing }) directly.",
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
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Restricted chatRequestSchema client message roles to z.enum(['user', 'assistant']).",
      title: "POST /api/chat accepts client-supplied role: 'system' messages",
      files: ["src/app/api/chat/route.ts"],
      summary:
        "chatRequestSchema validated message roles with z.enum(['system', 'user', 'assistant']), allowing a crafted HTTP request to inject arbitrary system-role instructions.",
      impact:
        "Weakened prompt-injection boundaries and scope enforcement by permitting untrusted callers to submit system-role messages directly into handleChatStream.",
      fix:
        "Restricted client-supplied roles to z.enum(['user', 'assistant']) in chatRequestSchema.",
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
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Refactored importDecklist to batch-resolve all card names upfront, merge quantities by resolved card.id, and commit deck + cards + active-deck switch in one atomic transaction.",
      title: "Non-transactional N+1 importDecklist with silent duplicate-land drop",
      files: ["src/lib/decks/deck-service.ts"],
      summary:
        "importDecklist resolved each line sequentially with getCardByName (100+ DB round trips), committed createDeck first, then inserted cards outside a transaction using ON CONFLICT DO NOTHING.",
      impact:
        "A mid-import DB failure left a half-populated deck set as the user's active deck, and duplicate lines resolving to the same basic land were silently dropped by DO NOTHING.",
      fix:
        "Batch-resolved all parsed names upfront, merged quantities by resolved card.id in memory, and inserted mta_decks + mta_deck_cards + mta_active_deck atomically in a single transaction.",
      snippet: `// Merge resolved entries by card.id before a single transactional insert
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
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Bounded all 3 Postgres pools (max 6 / 4 / 2 via env vars), added connectionTimeoutMillis + statement_timeout + pool.on('error') handlers, and cached globalThis pool across environments.",
      title: "Three separate unbounded Postgres pools risk Cloud SQL connection exhaustion",
      files: ["src/lib/db/pool.ts", "src/lib/mastra/storage.ts", "src/lib/mastra/vector.ts"],
      summary:
        "App queries (pool.ts), Mastra Memory (PostgresStore), and PgVector each instantiated an independent pg.Pool with default max=10, no connectionTimeoutMillis, no statement_timeout, and no pool.on('error') listener.",
      impact:
        "At Cloud Run's max instances, the app could open up to 300 simultaneous Postgres connections (exhausting small Cloud SQL tiers) and crash on unhandled idle-client errors.",
      fix:
        "Set explicit max caps per pool (6 / 4 / 2 via env vars), added connectionTimeoutMillis: 5000 and statement_timeout: 15000, attached pool.on('error', ...), and cached globalThis.__mtaPgPool in all environments.",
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
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Fixed deploy.sh (Artifact Registry, --timeout 180, removed reserved PORT & invalid flags) and PR #2 (1119a60) added keyless WIF GitHub Actions preprod/prod Cloud Run deploy workflows.",
      title: "scripts/deploy.sh has invalid gcloud flags & 60s vs. 120s timeout mismatch",
      files: ["scripts/deploy.sh", ".github/workflows/"],
      summary:
        "deploy.sh passed --timeout 60 (killing chat streams before route.ts's maxDuration = 120), pushed to deprecated gcr.io, passed invalid --build-arg to gcloud builds submit, and set reserved PORT=8080.",
      impact:
        "Running scripts/deploy.sh directly failed on modern gcloud CLI, and a 60-second Cloud Run timeout truncated multi-tool LLM streams.",
      fix:
        "Migrated image registry to Artifact Registry, raised --timeout 180, removed reserved PORT and invalid flags, and added keyless WIF Cloud Run workflows.",
      snippet: `IMAGE="\${REGION}-docker.pkg.dev/\${GCP_PROJECT_ID}/\${SERVICE}/\${SERVICE}:\${SHA}"
gcloud run deploy "\${SERVICE}" \\
  --region "\${REGION}" --image "\${IMAGE}" \\
  --timeout 180 --max-instances 5`,
    },
    {
      id: "F08",
      severity: "high",
      category: "Correctness",
      dimension: "correctness",
      points: 4,
      phase: 1,
      effort: "Quick Win",
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Moved section headerMatch ahead of generic '//' comment skipping in decklist-parser.ts and added unit tests covering // Sideboard, // Commander, and // Maybeboard.",
      title: "decklist-parser skips '// Sideboard' and '// Commander' before header check",
      files: ["src/lib/decks/decklist-parser.ts", "src/lib/decks/decklist-parser.test.ts"],
      summary:
        "Line 33 executed if (line.startsWith('//')) continue; BEFORE the headerMatch regex that tried to match leading slashes like '// Sideboard'.",
      impact:
        "MTGO/Moxfield/Archidekt exports using '// Sideboard' or '// Maybeboard' never switched section to 'skip', silently importing sideboard cards into the mainboard.",
      fix:
        "Ran headerMatch BEFORE skipping generic '//' comment lines so known section headers with '//' prefixes switch sections cleanly.",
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
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Lifted decks + activeDeck into ChatLayout, derived deckCardImages via useMemo, and threaded updated DeckDetail directly from approve/quick-add POST responses (0 extra GETs on card edits).",
      title: "Triple redundant /api/decks/active fetch waterfall on every deck change",
      files: ["src/app/chat/chat-layout.tsx", "src/app/chat/chat.tsx", "src/components/deck-panel/deck-panel.tsx"],
      summary:
        "ChatLayout, ChatSession, and DeckPanel each independently fetched /api/decks/active whenever a deck was switched, approved, or quick-added.",
      impact:
        "Every card edit triggered 4 HTTP requests (3 full deck hydrations from Postgres) and risked transient UI desync between sidebar cards and chat hover previews.",
      fix:
        "Lifted activeDeck and decks into ChatLayout, derived cardImages via useMemo, and passed the updated DeckDetail returned by approve/quick-add directly into state.",
      snippet: `// In ChatLayout: fetch once, pass activeDeck + decks down as props
const deckCardImages = useMemo(() => buildImagesFromDeck(activeDeck), [activeDeck]);
// On approve/quick-add: setActiveDeck(resJson.deck) — 0 extra GETs`,
    },
    {
      id: "F10",
      severity: "high",
      category: "Ops & Testing",
      dimension: "ops",
      points: 10,
      phase: 1,
      effort: "Medium",
      resolved: true,
      resolvedCommit: "b0a33cf",
      resolution: "Added ESLint 9 flat config (eslint.config.mjs), 26 offline unit tests across 12 suites, local npm run ci (scripts/ci.mjs), and WIF GitHub Actions CI.",
      title: "Broken npm run lint, zero unit tests, and missing CI workflow",
      files: ["package.json", "eslint.config.mjs", "scripts/ci.mjs"],
      summary:
        "package.json ran removed 'next lint' with no ESLint config, there were 0 offline unit tests for pure domain logic, and no automated CI pipeline.",
      impact:
        "Regressions like F08 (// Sideboard dead code) and F13 (lands in avg CMC) shipped undetected because all verification required live Postgres + OpenRouter + Clerk.",
      fix:
        "Added ESLint 9 flat config, 26 fast offline unit tests via node --import tsx --test, local npm run ci script, and GitHub Actions CI.",
      snippet: `// package.json scripts
"lint": "eslint .",
"typecheck": "tsc --noEmit",
"test": "node --import tsx --test 'src/**/*.test.ts'",
"ci": "node scripts/ci.mjs"`,
    },
    {
      id: "F11",
      severity: "medium",
      category: "Security",
      dimension: "security",
      points: 5,
      phase: 2,
      effort: "Medium",
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Extracted testable classifyTopic() removing overly generic English trigger words, enforced prompt-extraction/coding checks first, and typed TopicGateProcessor with Mastra's ProcessInputArgs/ProcessInputResult.",
      title: "TopicGateProcessor bypassable via generic words & pays LLM cost on refusals",
      files: ["src/lib/mastra/processors/topic-gate.ts", "src/lib/mastra/processors/topic-gate.test.ts"],
      summary:
        "ON_TOPIC_PATTERN matched common English words ('build', 'color', 'counter', 'card', 'land'), letting off-topic coding prompts slip past OFF_TOPIC_PATTERNS.",
      impact:
        "Off-topic bypasses, prompt-extraction edge cases, and 7 untyped any casts in the processor.",
      fix:
        "Tightened classifyTopic() to check prompt-extraction and off-topic coding intent accurately without generic word bypasses, typed processor args strictly, and added unit test coverage.",
      snippet: `// Pure classifyTopic() verified by topic-gate.test.ts
const verdict = classifyTopic(userText);
if (verdict.action === "block") { ... }`,
    },
    {
      id: "F12",
      severity: "medium",
      category: "Security",
      dimension: "security",
      points: 4,
      phase: 1,
      effort: "Quick Win",
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Extracted shared leak-free sliding-window rate limiter (src/lib/http/rate-limit.ts) with periodic empty-bucket sweeping, no lockout extension on 429, unit tests, and req.signal forwarding to withRetry.",
      title: "In-memory chat rate limiter leaks memory & penalizes 429 retries",
      files: ["src/lib/http/rate-limit.ts", "src/app/api/chat/route.ts"],
      summary:
        "requestTimestamps never pruned inactive users, pushed now BEFORE checking >= RATE_LIMIT_MAX_REQUESTS (extending lockouts on retry), and withRetry omitted { signal: req.signal }.",
      impact:
        "Long-lived processes accumulated unbounded Map entries, users clicking Retry after 429 extended their own lockout, and aborted streams continued retrying LLM calls server-side.",
      fix:
        "Created createSlidingWindowLimiter with periodic stale-bucket sweeping, non-penalizing 429 rejection, and req.signal propagation into withRetry.",
      snippet: `if (recent.length >= maxRequests) {
  buckets.set(key, recent);
  return { limited: true, retryAfterMs }; // do NOT push rejected timestamp
}
recent.push(now);`,
    },
    {
      id: "F13",
      severity: "medium",
      category: "Correctness",
      dimension: "correctness",
      points: 4,
      phase: 2,
      effort: "Quick Win",
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Extracted pure src/lib/decks/deck-analysis.ts computing averageCmc & curve strictly over nonland spells with density-based archetype thresholds (reused by both analyze-deck and DeckTelemetry).",
      title: "analyze-deck includes lands in average CMC & over-triggers high-power verdict",
      files: ["src/lib/decks/deck-analysis.ts", "src/lib/mastra/tools/analyze-deck.ts"],
      summary:
        "averageCmc averaged over allCards including 0-CMC lands, while archetype detection used allCards.some(...) — flagging a deck as 'cEDH-adjacent' from 3 single cards.",
      impact:
        "A 3.5 avg-CMC casual deck with 37 lands reported ~2.2 avg CMC, misleading mana-curve advice and over-rating casual decks.",
      fix:
        "Computed averageCmc and mana curve strictly over nonland cards (guarding empty lists) and required density thresholds per archetype.",
      snippet: `const nonLands = allCards.filter((c) => !isLandCard(c));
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
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Added getActiveDeckReadOnly for delete-deck post-delete lookup, scoped userConfirmedDeletion to the preceding assistant turn + matching deck name, and rejected empty needles in resolveDeckByName.",
      title: "Deleting last deck immediately auto-seeds Atraxa; unscoped delete confirmation",
      files: ["src/lib/mastra/tools/delete-deck.ts", "src/lib/decks/delete-confirmation.ts", "src/lib/mastra/tools/deck-resolution.ts"],
      summary:
        "delete-deck called getActiveDeck(userId) after deleting the last deck (triggering sample-deck auto-seeding), userConfirmedDeletion scanned the entire thread for any dry-run, and resolveDeckByName matched empty strings.",
      impact:
        "Deleting the final deck immediately created a surprise Atraxa deck, stale dry-runs could confirm later unrelated deletions, and whitespace names matched via .includes('').",
      fix:
        "Used getActiveDeckReadOnly post-delete, scoped userConfirmedDeletion to the preceding turn + deck name, and rejected empty names in resolveDeckByName.",
      snippet: `const needle = deckName.trim().toLowerCase();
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
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Stopped retrying non-retryable 4xx AI_APICallErrors, added jitter + abortable sleep in withRetry, added AbortSignal.timeout(15_000) in embedBatch, and added 3 unit tests.",
      title: "withRetry unconditionally retries 4xx AI_APICallError & lacks jitter/abort-sleep",
      files: ["src/lib/http/with-retry.ts", "src/lib/embeddings/openrouter-embed.ts"],
      summary:
        "err?.name === 'AI_APICallError' marked HTTP 400/401/403/404 as retryable; sleep(delay) ignored AbortSignal; openrouter-embed fetch had no timeout.",
      impact:
        "Invalid keys or 400s burned 3.5s and 3 failed upstream calls; aborted requests waited out backoff timers; hung embedding calls stalled indefinitely.",
      fix:
        "Only retried AI_APICallError on 408/429/5xx, added ±25% jitter + abortable sleep, and added AbortSignal.timeout(15_000) in embedBatch.",
      snippet: `const isRetryableStatus = status === 408 || status === 429 || (typeof status === "number" && status >= 500);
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
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Scoped combo_totals CTE to WHERE combo_id IN (SELECT combo_id FROM combo_owned) and added graceful 42P01 (undefined_table) fallback.",
      title: "Full combo_cards table scan per call & unmigrated legacy combo tables",
      files: ["src/lib/cards/combo-repo.ts"],
      summary:
        "combo_totals CTE grouped the entire combo_cards table on every findCombosForDeck call and crashed on fresh DBs without legacy combo tables.",
      impact:
        "Unnecessary full-table aggregation on hot tool paths and crashes on fresh Postgres deployments initialized via npm run db:migrate.",
      fix:
        "Computed combo_owned first, filtered combo_totals to matched combo_ids, and gracefully caught Postgres error 42P01 with a warning.",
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
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Added UUID validation + safe JSON parsing helpers in src/lib/decks/http.ts across all deck/proposal routes (mapping pg 22P02 to 400) and enforced fitsBudget on Phase 2 combos in fill-deck.ts.",
      title: "Unvalidated UUIDs & unchecked req.json() cause 500s; fill-deck ignores budget on combos",
      files: ["src/lib/decks/http.ts", "src/app/api/decks/route.ts", "src/lib/mastra/tools/fill-deck.ts"],
      summary:
        "Deck/proposal routes didn't validate UUID format or wrap req.json() in try/catch, turning bad input into Postgres 22P02 500 errors, and fill-deck Phase 2 skipped fitsBudget(card).",
      impact:
        "Noisy 500 error logs on malformed requests and budget-constrained fill-deck calls proposing $50+ combo cards.",
      fix:
        "Validated UUID route params and JSON request bodies across all deck/proposal routes, mapped 22P02 to 400, and filtered Phase 2 combo missing pieces by fitsBudget.",
      snippet: `// Shared helpers in src/lib/decks/http.ts
export function isValidUuid(value: string): boolean { ... }
// Plus pg error 22P02 -> 400 Bad Request`,
    },
    {
      id: "F18",
      severity: "medium",
      category: "Architecture",
      dimension: "architecture",
      points: 8,
      phase: 3,
      effort: "Large",
      resolved: true,
      resolvedCommit: "b0a33cf",
      resolution: "Decomposed chat.tsx (1,073 → 506 LOC) into 6 typed modules with 0 'any' warnings, memoized transport/MessageBubble, added 64-entry LRU regex cache + fenced-code protection in auto-link-cards.ts, and added per-commander dedup + advisory lock + single-query JOIN in synergy-repo.ts.",
      title: "1,073-LOC chat.tsx monolith, per-token regex recompilation & EDHREC race",
      files: ["src/app/chat/chat.tsx", "src/app/chat/message-bubble.tsx", "src/lib/text/auto-link-cards.ts", "src/lib/cards/synergy-repo.ts"],
      summary:
        "chat.tsx housed 7 components with 17 'any' casts, allocated new DefaultChatTransport per render, and recompiled autoLinkCardNames's ~100-card RegExp on every streamed token. synergy-repo lacked in-flight dedup and ran 3–4 DB queries per read.",
      impact:
        "High GC/CPU churn during token streaming, hidden tool schema drift, and concurrent EDHREC fetches racing DELETE+INSERT transactions.",
      fix:
        "Split chat.tsx into focused typed modules, memoized transport/cardImages/linkedText/markdownComponents, cached compiled regexes in auto-link-cards.ts, and deduplicated + collapsed synergy-repo.ts to 1 JOIN query.",
      snippet: `// In synergy-repo.ts: per-commander dedup + pg_advisory_xact_lock + single JOIN query
let pending = inFlightFetches.get(commander.id);
if (!pending) {
  pending = fetchAndStore(commander).finally(() => inFlightFetches.delete(commander.id));
  inFlightFetches.set(commander.id, pending);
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
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Updated --accent to #d4a329 with --accent-ink: #12100b (8.6:1 WCAG AAA), added '/' to isPublicRoute in src/proxy.ts, and disabled .thinking-dot animation under prefers-reduced-motion.",
      title: "WCAG AA contrast failure on --accent & unreachable signed-out landing page",
      files: ["src/app/globals.css", "src/proxy.ts"],
      summary:
        "#b8860b with white text measured 3.35:1 (failed WCAG AA 4.5:1); src/proxy.ts omitted '/' from isPublicRoute; mtaPulse wasn't disabled under prefers-reduced-motion.",
      impact:
        "Poor button/bubble readability for low-vision users, dead landing-page code, and unpaused pulse animation for motion-sensitive users.",
      fix:
        "Switched primary CTAs and user bubbles to obsidian ink (#12100b) on warm gold (#d4a329, 8.6:1 AAA), made '/' public in proxy.ts, and added .thinking-dot to prefers-reduced-motion.",
      snippet: `:root {
  --accent: #d4a329;
  --accent-ink: #12100b; /* 8.6:1 WCAG AAA */
}`,
    },
    {
      id: "F20",
      severity: "low",
      category: "UI & Design",
      dimension: "design",
      points: 5,
      phase: 2,
      effort: "Quick Win",
      resolved: true,
      resolvedCommit: "1ebd7c8",
      resolution: "Keyed ActiveDeckBody (RenameDeleteControls, CardList, inline filter) by activeDeck.id, wrapped rename in a form with Enter/Escape/Cancel, and coalesced stacked basic-land proposal entries.",
      title: "Deck switch UI bugs: stale rename input, 198-row animation storm & duplicate keys",
      files: ["src/components/deck-panel/deck-panel.tsx", "src/components/deck-panel/rename-delete-controls.tsx"],
      summary:
        "RenameDeleteControls and CardList were not keyed by activeDeck.id, causing stale rename inputs and 198-row flash storms on deck switch, plus duplicate React keys on stacked basic-land proposals.",
      impact:
        "Users could accidentally overwrite a deck with the previous deck's name, and switching decks triggered jarring full-list animations.",
      fix:
        "Keyed deck body components by activeDeck.id, added Enter/Escape/Cancel keyboard support on rename, and coalesced basic-land quantities in proposeChanges.",
      snippet: `<ActiveDeckBody key={activeDeck.id} deck={activeDeck} onDeckStateChange={onDeckStateChange} />`,
    },
    {
      id: "F21",
      severity: "low",
      category: "UI & Design",
      dimension: "design",
      points: 6,
      phase: 3,
      effort: "Medium",
      resolved: true,
      resolvedCommit: "b0a33cf",
      resolution: "Migrated CreateDeckModal to native <dialog> + showModal() + closedby='any' (with Safari fallback) + AbortController + accurate Partner copy, added Escape/scroll dismiss on CardNameSpan, added Goop Mode header toggle pill, enlarged Goop '+' to 36px with aria-label, and added DeckTelemetry + inline card filter.",
      title: "Modal/hover accessibility gaps, hidden Goop toggle & false Partner warning",
      files: ["src/components/deck-panel/create-deck-modal.tsx", "src/components/card-name-span.tsx", "src/components/goop-card-grid.tsx", "src/components/deck-panel/deck-telemetry.tsx"],
      summary:
        "CreateDeckModal used a raw <div> without focus trapping or AbortController and showed misleading Partner copy; CardNameSpan lacked Escape dismiss; Goop Mode had no visible UI toggle; Goop '+' was 28px with no aria-label.",
      impact:
        "Keyboard/screen-reader friction, search race conditions, misleading UX copy, and poor feature discoverability for Goop Mode.",
      fix:
        "Migrated CreateDeckModal to native <dialog> + showModal() + AbortController, updated Partner rules copy, added Escape/scroll dismiss to CardNameSpan, added a header Goop Mode toggle pill, and enlarged Goop '+' to 36px with aria-label.",
      snippet: `<dialog ref={dialogRef} className="mta-dialog" aria-labelledby="create-deck-title" onClose={onClose}>
  ...
</dialog>`,
    },
    {
      id: "F22",
      severity: "low",
      category: "Ops & Testing",
      dimension: "ops",
      points: 5,
      phase: 1,
      effort: "Quick Win",
      resolved: true,
      resolvedCommit: "d3ed36d",
      resolution: "Uninstalled unused 'clerk' package, fixed .gitignore to '*.tsbuildinfo' and untracked tsconfig.tsbuildinfo, added ?deep=1 DB probe to /api/health, and fixed macOS sed + DATABASE_URL in scripts/setup.sh.",
      title: "Repo hygiene: unused 'clerk' pkg, .gitignore typo, eval DB leaks & shallow healthcheck",
      files: ["package.json", ".gitignore", "src/app/api/health/route.ts", "scripts/setup.sh"],
      summary:
        "Unused 'clerk' package sat in dependencies; .gitignore had '.tsbuildinfo' instead of '*.tsbuildinfo'; /api/health skipped DB checks; setup.sh broke on macOS sed and omitted DATABASE_URL.",
      impact:
        "Bloated install surface, noisy git diffs, false-positive Cloud Run readiness probes, and broken onboarding on macOS.",
      fix:
        "Uninstalled 'clerk', fixed .gitignore to '*.tsbuildinfo', untracked tsconfig.tsbuildinfo, added SELECT 1 probe to /api/health?deep=1, and made setup.sh portable across Linux/macOS.",
      snippet: `// src/app/api/health/route.ts
if (url.searchParams.get("deep") === "1") {
  await pool.query("SELECT 1");
}`,
    },
  ];

  const PHASES = [
    {
      id: 1,
      title: "Phase 1 — Quick Wins & Critical Hardening",
      timeframe: "Completed · d3ed36d, 1f0cebe",
      subtitle: "Zero-risk security, pool-bounding, validation, parser, retry, lint, and CI fixes.",
    },
    {
      id: 2,
      title: "Phase 2 — Transactional Integrity & Core Performance",
      timeframe: "Completed · 1ebd7c8",
      subtitle: "Atomic FOR UPDATE locking, batch transactional imports, lifted deck state, domain logic, and AAA contrast.",
    },
    {
      id: 3,
      title: "Phase 3 — Architecture & UX Polish",
      timeframe: "Completed · b0a33cf",
      subtitle: "Chat decomposition, EDHREC dedup & JOIN, native <dialog>, Goop Mode toggle, and Deck Sidebar telemetry.",
    },
  ];

  // ---- State ----
  const state = {
    severity: "all",
    category: "all",
    query: "",
    // Default to all resolved findings checked so the report reflects the
    // live post-Phase 3 score (91/100); users can still toggle individual
    // fixes or click "View Baseline (56eae1b)" to compare before/after.
    simulated: new Set(FINDINGS.filter((f) => f.resolved).map((f) => f.id)),
  };

  try {
    const raw = localStorage.getItem(STORAGE_SIM_KEY);
    if (raw !== null) {
      const saved = JSON.parse(raw);
      if (Array.isArray(saved)) {
        state.simulated = new Set(saved);
      }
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
    if (score >= 90) return { label: "Grade A- · Hardened & Production Ready", short: "Grade A-" };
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
        ? `+${delta} pts vs 56eae1b · ${grade.short}`
        : `Baseline (56eae1b) · ${grade.short}`;
    }

    const mobileVal = document.getElementById("mobile-score-val");
    if (mobileVal) mobileVal.textContent = `${total}/100`;

    const simProj = document.getElementById("sim-projected");
    if (simProj) simProj.textContent = `${total} / 100`;

    const simDelta = document.getElementById("sim-delta");
    if (simDelta) {
      simDelta.textContent =
        state.simulated.size === 0
          ? `(Original 56eae1b baseline — 0 of ${FINDINGS.length} fixes applied)`
          : `(+${delta} pts vs 71 baseline · ${state.simulated.size} of ${FINDINGS.length} fixes applied)`;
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
        const hay = `${f.id} ${f.title} ${f.category} ${f.files.join(" ")} ${f.summary} ${f.impact} ${f.fix} ${f.resolution ?? ""} ${f.resolvedCommit ?? ""}`.toLowerCase();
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
      countEl.textContent = `Showing ${list.length} of ${FINDINGS.length} findings (all 22 resolved on main)`;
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
                ${f.resolved ? `<span class="badge badge-low">✓ Resolved · P${f.phase} (${escapeHtml(f.resolvedCommit)})</span>` : ""}
                <span class="badge badge-cat">${escapeHtml(f.category)}</span>
                <span class="finding-title">${escapeHtml(f.id)}: ${escapeHtml(f.title)}</span>
              </div>
              <div class="finding-files">${f.files.map((fp) => escapeHtml(fp)).join(" · ")}</div>
            </div>
          </summary>
          <div class="finding-body">
            ${
              f.resolution
                ? `<div class="finding-section-label" style="color: var(--good);">Shipped resolution (${escapeHtml(f.resolvedCommit)})</div>
                   <p style="margin: 0 0 8px;">${escapeHtml(f.resolution)}</p>`
                : ""
            }

            <div class="finding-section-label">Original finding (at 56eae1b)</div>
            <p style="margin: 0 0 8px;">${escapeHtml(f.summary)}</p>

            <div class="finding-section-label">Why it mattered</div>
            <p style="margin: 0 0 8px; color: var(--ink-soft);">${escapeHtml(f.impact)}</p>

            ${
              f.snippet
                ? `<div class="code-wrap">
                     <button type="button" class="copy-code-btn" data-copy-snippet="${f.id}">Copy</button>
                     <pre><code>${escapeHtml(f.snippet)}</code></pre>
                   </div>`
                : ""
            }

            <div class="finding-footer">
              <span>Effort: <strong>${escapeHtml(f.effort)}</strong> · Phase ${f.phase} · Lift: <strong>+${f.points} ${escapeHtml(f.dimension)}</strong></span>
              <label class="sim-toggle">
                <input type="checkbox" data-sim-id="${f.id}" ${checked ? "checked" : ""} />
                Include in score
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
            <span class="roadmap-phase-meta" style="color: var(--good);">${escapeHtml(phase.timeframe)} · ${doneCount}/${items.length} done</span>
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
                      <span class="roadmap-item-sub">${escapeHtml(f.files[0])} · ${escapeHtml(f.effort)} · commit ${escapeHtml(f.resolvedCommit)}</span>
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
      FINDINGS.filter((f) => f.phase === 1).forEach((f) => state.simulated.add(f.id));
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
        `Baseline (56eae1b): ${baseline}/100 | Post-Phase 3 (b0a33cf): ${total}/100`,
        "",
      ];
      for (const phase of PHASES) {
        lines.push(`## ${phase.title} (${phase.timeframe})`);
        for (const f of FINDINGS.filter((x) => x.phase === phase.id)) {
          const mark = state.simulated.has(f.id) ? "x" : " ";
          lines.push(`- [${mark}] **[${f.severity.toUpperCase()}] ${f.id}: ${f.title}** (\`${f.files[0]}\`, commit \`${f.resolvedCommit}\`)`);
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
