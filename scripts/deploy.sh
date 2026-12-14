#!/usr/bin/env bash
# Deploy SamePage to Cloud Run: the web app + API as a service, the voice worker
# as a worker pool. Settings come from .env (values are never printed).
#
#   scripts/deploy.sh setup       one-time: APIs, service accounts, roles, secrets, image repo
#   scripts/deploy.sh build       build and push the image with Cloud Build
#   scripts/deploy.sh deploy      deploy both, then allow the URL in Firebase sign-in
#   scripts/deploy.sh worker-on   start the voice worker before a session
#   scripts/deploy.sh worker-off  stop the voice worker after a session
#   scripts/deploy.sh always-on   1 API instance + worker running (evaluation period)
#   scripts/deploy.sh on-demand   API scales to zero, worker stopped
#   scripts/deploy.sh status
set -euo pipefail
cd "$(dirname "$0")/.."

env_value() {
  .venv/bin/python -c 'import sys; from dotenv import dotenv_values
sys.stdout.write(dotenv_values(".env").get(sys.argv[1]) or "")' "$1"
}

PROJECT=$(env_value GOOGLE_CLOUD_PROJECT)
REGION=$(env_value CLOUD_RUN_REGION)
REGION=${REGION:-us-central1}
CALENDAR_SA=$(env_value CALENDAR_SERVICE_ACCOUNT)
REPO=samepage
SERVICE=samepage-v2  # version-2 branch: never the evaluation service (samepage)
POOL=samepage-v2-worker
DATABASE=samepage-v2 # Firestore; must match FIRESTORE_DATABASE in room_api.py
IMAGE=$REGION-docker.pkg.dev/$PROJECT/$REPO/samepage-v2
API_SA=samepage-api@$PROJECT.iam.gserviceaccount.com
WORKER_SA=samepage-worker@$PROJECT.iam.gserviceaccount.com
SECRETS=LIVEKIT_API_KEY=samepage-livekit-api-key:latest,LIVEKIT_API_SECRET=samepage-livekit-api-secret:latest
# Vendor enquiry mailbox (API only), used when GMAIL_REFRESH_TOKEN is set in .env.
GMAIL_KEYS="GMAIL_CLIENT_SECRET GMAIL_REFRESH_TOKEN"
API_SECRETS=$SECRETS
[ -z "$(env_value GMAIL_REFRESH_TOKEN)" ] ||
  API_SECRETS=$SECRETS,GMAIL_CLIENT_SECRET=samepage-gmail-client-secret:latest,GMAIL_REFRESH_TOKEN=samepage-gmail-refresh-token:latest
# Google Maps MCP tools for Pip (worker only), used when MAPS_API_KEY is set in .env.
WORKER_SECRETS=$SECRETS
[ -z "$(env_value MAPS_API_KEY)" ] ||
  WORKER_SECRETS=$SECRETS,MAPS_API_KEY=samepage-maps-api-key:latest
# Non-secret settings passed to both processes.
ENV_KEYS="LIVEKIT_URL GEMINI_PROVIDER GEMINI_LIVE_MODEL GOOGLE_CLOUD_PROJECT
GOOGLE_CLOUD_LOCATION GEMINI_RESEARCH_MODEL GEMINI_RESEARCH_LOCATION
MODEL_ARMOR_TEMPLATE CALENDAR_SERVICE_ACCOUNT CALENDAR_ID"
# Optional: passed only when set in .env (config.py has defaults for the Pip ones).
OPTIONAL_KEYS="GEMINI_PIP_MODEL GEMINI_PIP_LOCATION PIP_STT_MODEL PIP_STT_LOCATION
PIP_STT_LANGUAGES PIP_TTS_VOICE PIP_TIMEZONE PRICES_JSON GMAIL_SENDER GMAIL_CLIENT_ID"

g() { gcloud --project="$PROJECT" --quiet "$@"; }

grant() { # project-level role for a service account
  g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$1" \
    --role="$2" --condition=None --format=none
}

setup() {
  g services enable run.googleapis.com artifactregistry.googleapis.com \
    cloudbuild.googleapis.com secretmanager.googleapis.com \
    speech.googleapis.com texttospeech.googleapis.com
  g firestore databases describe --database="$DATABASE" >/dev/null 2>&1 ||
    g firestore databases create --database="$DATABASE" --location="$REGION" --type=firestore-native
  # Pip's notes expire 30 days after they are written (expire_at on each document).
  for group in lines summaries; do
    g firestore fields ttls update expire_at --database="$DATABASE" --collection-group="$group" --enable-ttl --async
  done
  g artifacts repositories describe "$REPO" --location="$REGION" >/dev/null 2>&1 ||
    g artifacts repositories create "$REPO" --repository-format=docker --location="$REGION"
  for name in samepage-api samepage-worker; do
    g iam service-accounts describe "$name@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 ||
      g iam service-accounts create "$name" --display-name="SamePage ${name#samepage-}"
  done
  # Web app + API: Firestore, Flash research, screening, sign-in token revocation checks.
  for role in roles/datastore.user roles/aiplatform.user roles/modelarmor.user roles/firebaseauth.viewer; do
    grant "$API_SA" "$role"
  done
  # Voice worker (Pip): Firestore, Gemini answers/summaries/research, screening,
  # speech-to-text streams.
  for role in roles/datastore.user roles/aiplatform.user roles/modelarmor.user roles/speech.client; do
    grant "$WORKER_SA" "$role"
  done
  # Only the API creates calendar events, by impersonating the calendar account.
  g iam service-accounts add-iam-policy-binding "$CALENDAR_SA" \
    --member="serviceAccount:$API_SA" --role=roles/iam.serviceAccountTokenCreator --format=none
  [ -z "$(env_value MAPS_API_KEY)" ] || g services enable mapstools.googleapis.com
  for key in LIVEKIT_API_KEY LIVEKIT_API_SECRET $GMAIL_KEYS MAPS_API_KEY; do
    sas="$API_SA $WORKER_SA"
    case " $GMAIL_KEYS " in *" $key "*) # optional, and only the API sends mail
      [ -n "$(env_value "$key")" ] || continue
      sas=$API_SA ;;
    esac
    if [ "$key" = MAPS_API_KEY ]; then # optional, and only Pip (the worker) uses it
      [ -n "$(env_value "$key")" ] || continue
      sas=$WORKER_SA
    fi
    secret=samepage-$(echo "$key" | tr 'A-Z_' 'a-z-')
    g secrets describe "$secret" >/dev/null 2>&1 ||
      g secrets create "$secret" --replication-policy=automatic
    if [ -z "$(g secrets versions list "$secret" --filter=state:ENABLED --format='value(name)' --limit=1)" ]; then
      env_value "$key" | g secrets versions add "$secret" --data-file=- --format=none
    fi
    for sa in $sas; do
      g secrets add-iam-policy-binding "$secret" --member="serviceAccount:$sa" \
        --role=roles/secretmanager.secretAccessor --format=none
    done
  done
  echo "Setup complete."
}

build() {
  tag=$(git rev-parse --short HEAD)
  [ -z "$(git status --porcelain)" ] || tag="$tag-dirty-$(date +%Y%m%d%H%M%S)"
  g builds submit --region="$REGION" --tag="$IMAGE:$tag"
  g artifacts docker tags add "$IMAGE:$tag" "$IMAGE:latest"
  echo "Built $IMAGE:$tag"
}

env_file() {
  OPTIONAL="$OPTIONAL_KEYS" .venv/bin/python - "$1" $ENV_KEYS <<'PY'
import json, os, sys
from dotenv import dotenv_values
values = dotenv_values(".env")
env = {k: values.get(k) or "" for k in sys.argv[2:]} | {"RESEARCH_DELAY_SECONDS": "0"}
missing = [k for k, v in env.items() if not v]
if missing:
    sys.exit("Missing in .env: " + ", ".join(missing))
env |= {k: values[k] for k in os.environ["OPTIONAL"].split() if values.get(k)}
json.dump(env, open(sys.argv[1], "w"))  # JSON is valid YAML for --env-vars-file
PY
}

deploy() {
  envfile=$(mktemp)
  trap 'rm -f "$envfile"' EXIT
  env_file "$envfile"
  # In-process research and calendar jobs need CPU after the response, so CPU is
  # always allocated while an instance exists. One instance: the MVP has no
  # cross-instance coordination beyond Firestore transactions.
  g run deploy "$SERVICE" --image="$IMAGE:latest" --region="$REGION" \
    --service-account="$API_SA" --allow-unauthenticated \
    --env-vars-file="$envfile" --set-secrets="$API_SECRETS" \
    --no-cpu-throttling --cpu-boost --cpu=1 --memory=1Gi \
    --min-instances="${MIN_INSTANCES:-0}" --max-instances=1 --timeout=300
  g run worker-pools deploy "$POOL" --image="$IMAGE:latest" --region="$REGION" \
    --service-account="$WORKER_SA" --env-vars-file="$envfile" --set-secrets="$WORKER_SECRETS" \
    --command=python --args=voice_agent.py,start --cpu=2 --memory=4Gi \
    --instances="${WORKER_INSTANCES:-1}"
  firebase_domain
  status
}

firebase_domain() { # allow the service's URLs in Firebase Authentication
  urls=$(g run services describe "$SERVICE" --region="$REGION" \
    --format='value(metadata.annotations."run.googleapis.com/urls")')
  ACCESS_TOKEN=$(gcloud auth print-access-token) .venv/bin/python - "$PROJECT" "$urls" <<'PY'
import json, os, sys, urllib.request
project, urls = sys.argv[1:]
endpoint = f"https://identitytoolkit.googleapis.com/admin/v2/projects/{project}/config"
headers = {"Authorization": "Bearer " + os.environ["ACCESS_TOKEN"],
           "x-goog-user-project": project, "Content-Type": "application/json"}
config = json.load(urllib.request.urlopen(urllib.request.Request(endpoint, headers=headers)))
domains = config.get("authorizedDomains", [])
new = [u.removeprefix("https://") for u in json.loads(urls)]
new = [h for h in new if h not in domains]
if new:
    body = json.dumps({"authorizedDomains": domains + new}).encode()
    request = urllib.request.Request(endpoint + "?updateMask=authorizedDomains",
                                     data=body, headers=headers, method="PATCH")
    urllib.request.urlopen(request)
print("Firebase sign-in allows:", ", ".join(h for h in domains + new if "run.app" in h))
PY
}

workers() { g run worker-pools update "$POOL" --region="$REGION" --instances="$1"; }
min_api() { g run services update "$SERVICE" --region="$REGION" --min-instances="$1"; }

status() {
  g run services describe "$SERVICE" --region="$REGION" \
    --format='value(status.url,spec.template.metadata.annotations."autoscaling.knative.dev/minScale")' |
    awk '{print "web app: " $1 "  (min instances: " ($2 == "" ? 0 : $2) ")"}'
  g run worker-pools describe "$POOL" --region="$REGION" --format=yaml |
    grep -m1 -i 'instance' | sed 's/^ */voice worker: /'
}

case "${1:-}" in
  setup) setup ;;
  build) build ;;
  deploy) deploy ;;
  worker-on) workers 1 ;;
  worker-off) workers 0 ;;
  always-on) min_api 1 && workers 1 ;;
  on-demand) min_api 0 && workers 0 ;;
  status) status ;;
  firebase-domain) firebase_domain ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac
