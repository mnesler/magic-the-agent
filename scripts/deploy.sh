#!/usr/bin/env bash
set -euo pipefail

GCP_PROJECT_ID="${GCP_PROJECT_ID:-maxtory}"
REGION="${REGION:-us-central1}"
SERVICE="${SERVICE:-magic-the-agent}"
AGENT_MODEL="${AGENT_MODEL:-mistralai/ministral-8b-2512}"
CLOUDSQL_INSTANCE="${CLOUDSQL_INSTANCE:-maxtory:us-central1:maxtory-db}"

: "${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:?Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (Clerk publishable key, pk_test_... or pk_live_...) before running.}"

SHA="$(git rev-parse --short HEAD 2>/dev/null || echo latest)"
IMAGE="gcr.io/${GCP_PROJECT_ID}/${SERVICE}:${SHA}"

echo "→ Project:    ${GCP_PROJECT_ID}"
echo "→ Region:     ${REGION}"
echo "→ Service:    ${SERVICE}"
echo "→ Image tag:  ${IMAGE}"
echo

echo "→ Building container image via Cloud Build..."
gcloud builds submit \
  --project "${GCP_PROJECT_ID}" \
  --tag "${IMAGE}" \
  --build-arg "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY}"

echo
echo "→ Deploying to Cloud Run..."
gcloud run deploy "${SERVICE}" \
  --project "${GCP_PROJECT_ID}" \
  --region "${REGION}" \
  --platform managed \
  --image "${IMAGE}" \
  --allow-unauthenticated \
  --memory 1Gi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 10 \
  --timeout 60 \
  --startup-probe-path "/api/health" \
  --startup-probe-timeout 5s \
  --startup-probe-period 5s \
  --startup-probe-failure-threshold 12 \
  --set-env-vars "NODE_ENV=production,HOSTNAME=0.0.0.0,PORT=8080,AGENT_MODEL=${AGENT_MODEL}" \
  --set-secrets "CLERK_SECRET_KEY=CLERK_SECRET_KEY:latest" \
  --set-secrets "OPENROUTER_API_KEY=OPENROUTER_API_KEY:latest" \
  --set-secrets "DATABASE_URL=database-url:latest" \
  --add-cloudsql-instances "${CLOUDSQL_INSTANCE}"

URL="$(gcloud run services describe "${SERVICE}" \
  --project "${GCP_PROJECT_ID}" \
  --region "${REGION}" \
  --format 'value(status.url)')"

echo
echo "✓ Deployed: ${URL}"
echo "  Health check: ${URL}/api/health"