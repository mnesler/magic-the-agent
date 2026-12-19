#!/usr/bin/env bash
set -euo pipefail

GCP_PROJECT_ID="${GCP_PROJECT_ID:-maxtory}"
REGION="${REGION:-us-central1}"
SERVICE="${SERVICE:-magic-the-agent}"
ARTIFACT_REPO="${ARTIFACT_REPO:-${SERVICE}}"
AGENT_MODEL="${AGENT_MODEL:-mistralai/ministral-8b-2512}"
CLOUDSQL_INSTANCE="${CLOUDSQL_INSTANCE:-maxtory:us-central1:maxtory-db}"

: "${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:?Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (Clerk publishable key, pk_test_... or pk_live_...) before running.}"

SHA="$(git rev-parse --short HEAD 2>/dev/null || echo latest)"
IMAGE="${REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${ARTIFACT_REPO}/${SERVICE}:${SHA}"

echo "→ Project:    ${GCP_PROJECT_ID}"
echo "→ Region:     ${REGION}"
echo "→ Service:    ${SERVICE}"
echo "→ Image tag:  ${IMAGE}"
echo

# gcloud builds submit does not accept --build-arg alongside --tag; pass a
# minimal Cloud Build config so NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY reaches docker build.
CLOUDBUILD_CFG="$(mktemp /tmp/mta-cloudbuild.XXXXXX.yaml)"
trap 'rm -f "${CLOUDBUILD_CFG}"' EXIT
cat > "${CLOUDBUILD_CFG}" <<'EOF'
steps:
  - name: "gcr.io/cloud-builders/docker"
    args:
      - "build"
      - "--build-arg"
      - "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=${_CLERK_PUBLISHABLE_KEY}"
      - "-t"
      - "${_IMAGE}"
      - "."
images:
  - "${_IMAGE}"
EOF

echo "→ Building container image via Cloud Build..."
gcloud builds submit \
  --quiet \
  --project="${GCP_PROJECT_ID}" \
  --config="${CLOUDBUILD_CFG}" \
  --substitutions="_IMAGE=${IMAGE},_CLERK_PUBLISHABLE_KEY=${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY}"

echo
echo "→ Deploying to Cloud Run..."
# Timeout (180s) stays above src/app/api/chat/route.ts's maxDuration (120s).
# PORT is reserved by Cloud Run (set automatically) and must not be passed in --set-env-vars.
gcloud run deploy "${SERVICE}" \
  --quiet \
  --project="${GCP_PROJECT_ID}" \
  --region="${REGION}" \
  --image="${IMAGE}" \
  --allow-unauthenticated \
  --memory=1Gi \
  --cpu=1 \
  --min-instances=0 \
  --max-instances=5 \
  --timeout=180 \
  --startup-probe="httpGet.path=/api/health,timeoutSeconds=5,periodSeconds=5,failureThreshold=12" \
  --set-env-vars="NODE_ENV=production,HOSTNAME=0.0.0.0,AGENT_MODEL=${AGENT_MODEL}" \
  --set-secrets="CLERK_SECRET_KEY=CLERK_SECRET_KEY:latest,OPENROUTER_API_KEY=OPENROUTER_API_KEY:latest,DATABASE_URL=database-url:latest" \
  --add-cloudsql-instances="${CLOUDSQL_INSTANCE}"

URL="$(gcloud run services describe "${SERVICE}" \
  --quiet \
  --project="${GCP_PROJECT_ID}" \
  --region="${REGION}" \
  --format='value(status.url)')"

echo
echo "✓ Deployed: ${URL}"
echo "  Health check: ${URL}/api/health?deep=1"