# Deploying to GCP Cloud Run

This app is containerized for [Cloud Run](https://cloud.google.com/run). Single-region (`us-central1`), min-instances `0` (scales to zero), max 10 instances, 1 GiB memory.

## Prereqs

1. **`gcloud` CLI** authenticated against your GCP project:
   ```bash
   gcloud auth login
   gcloud config set project maxtory
   ```

2. **APIs enabled** on the project:
   ```bash
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com
   ```

3. **Access to the `maxtory-db` Cloud SQL Postgres instance.** This app shares
   it with the legacy backend (database `mtg`, user `maxtory_user`) — no new
   instance/database/user provisioning needed. Cloud Run reaches it over the
   Cloud SQL Unix socket (no VPC connector required), the same pattern
   already used by `mtg-backend`:
   ```bash
   gcloud sql instances describe maxtory-db --project=maxtory \
     --format='value(connectionName)'   # maxtory:us-central1:maxtory-db
   ```

4. **API keys** for Clerk (publishable + secret) and OpenRouter.

## One-time: populate GCP Secret Manager

The deploy script pulls secrets via `--set-secrets` rather than passing them as plain env vars.

```bash
# Clerk secret key (rotate any key that has been pasted in chat)
echo -n "sk_test_..."    | gcloud secrets create CLERK_SECRET_KEY --project=maxtory --data-file=-

# OpenRouter
echo -n "sk-or-v1-..."   | gcloud secrets create OPENROUTER_API_KEY --project=maxtory --data-file=-

# Postgres connection string. The `database-url` secret already exists
# (used by mtg-backend) — confirm it's shaped for the Cloud Run Unix socket
# (host=/cloudsql/maxtory:us-central1:maxtory-db) before reusing it here.
# If it isn't, create a Cloud-Run-specific variant instead of overwriting it:
#   postgresql://maxtory_user:<password>@/mtg?host=/cloudsql/maxtory:us-central1:maxtory-db
echo -n "postgresql://..." | gcloud secrets create database-url --project=maxtory --data-file=-

# Grant the Cloud Run runtime service account access to read these secrets.
# The default Compute service account is the one Cloud Run uses by default.
for s in CLERK_SECRET_KEY OPENROUTER_API_KEY database-url; do
  gcloud secrets add-iam-policy-binding "$s" \
    --project=maxtory \
    --member="serviceAccount:$(gcloud projects describe maxtory --format='value(projectNumber)')-compute@developer.gserviceaccount.com" \
    --role="roles/secretmanager.secretAccessor"
done
```

If any `create` fails with `AlreadyExists`, that secret is already there — skip it.

## Deploy

```bash
export NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_test_..."   # or pk_live_...
./scripts/deploy.sh
```

Optional overrides:

| Var | Default |
|---|---|
| `GCP_PROJECT_ID` | `maxtory` |
| `REGION` | `us-central1` |
| `SERVICE` | `magic-the-agent` |
| `AGENT_MODEL` | `mistralai/ministral-8b-2512` |

The script:
1. `gcloud builds submit` with `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` as a build arg.
2. `gcloud run deploy` with the secret references, `--allow-unauthenticated` (Clerk gates every page at the app layer), and a startup probe on `/api/health`.
3. Prints the deployed URL.

## Post-deploy

### Clerk: allow your Cloud Run URL

In the Clerk dashboard (https://dashboard.clerk.com), under **Configure → Domains**:

- Add the Cloud Run URL to **Allowed redirect URLs** (e.g. `https://magic-the-agent-xxxxxxxx.a.run.app/**`).
- Add it to **Allowed origins** for CORS.

Without this, sign-in will fail.

### Verify

```bash
URL=$(gcloud run services describe magic-the-agent --project=maxtory --region=us-central1 --format='value(status.url)')
curl "$URL/api/health"        # → {"status":"ok",...}
```

Open the URL in a browser, sign in, send a chat message, confirm streaming + tool calls render.

### Logs

```bash
gcloud run services logs tail magic-the-agent --project=maxtory --region=us-central1
```

## Tear down

```bash
gcloud run services delete magic-the-agent --project=maxtory --region=us-central1
```

## How the pieces fit together

```
┌────────────────────────────────────────────────────────┐
│ Cloud Run container (port 8080)                        │
│                                                        │
│  node server.js                                        │
│    └─ Next.js 16 (standalone build)                    │
│         ├─ /              landing                      │
│         ├─ /chat          client (useChat → AI SDK v5) │
│         ├─ /api/chat      POST → mastra agent          │
│         │     ├─ Clerk auth                             │
│         │     ├─ Mastra Memory (PostgresStore) ────────┼──► Cloud SQL (maxtory-db,
│         │     │                                         │    unix socket, db=mtg)
│         │     └─ deckAgent → OpenRouter (LLM)          │
│         └─ /api/health    GET  → startup probe         │
│                                                        │
│  Env (runtime):                                        │
│    CLERK_SECRET_KEY          ← Secret Manager          │
│    OPENROUTER_API_KEY        ← Secret Manager          │
│    DATABASE_URL              ← Secret Manager          │
│    AGENT_MODEL, PORT, HOSTNAME (plain env)             │
│                                                        │
│  Build args (baked at build time):                     │
│    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY                   │
│    NEXT_PUBLIC_CLERK_SIGN_IN_URL, etc.                 │
└────────────────────────────────────────────────────────┘
```

## Why this shape

- **`output: "standalone"`** in `next.config.ts` produces a self-contained server. The Docker image is ~150 MB instead of ~1 GB.
- **Cloud SQL Postgres** (`maxtory-db`) is reached over the Cloud Run-native Unix socket (`--add-cloudsql-instances`, no VPC connector needed) — the same pattern `mtg-backend` already uses. `src/lib/mastra/storage.ts` reads the required `DATABASE_URL`.
- **`HOSTNAME=0.0.0.0`** is required — Next.js standalone otherwise binds to localhost and is unreachable inside Cloud Run.
- **Build args for `NEXT_PUBLIC_*`** — these are baked into the client JS bundle at build time. They cannot be runtime-only.
- **`--allow-unauthenticated`** on Cloud Run, **Clerk `proxy.ts`** at the app layer. The proxy already protects every route except `/sign-in`, `/sign-up`, `/api/webhooks`. The new `/api/health` is intentionally unprotected so the startup probe doesn't 401.
- **`min-instances 0`** trades cold starts (~3–8s for Next.js + Mastra + Cloud SQL connect) for cost. Bump to `1` if you want always-warm (~`$10/mo` minimum).
- **Secret Manager** (not `.env` files, not `deploy.sh` literals) keeps `CLERK_SECRET_KEY`, `OPENROUTER_API_KEY`, and the Postgres connection string out of source control and shell history.