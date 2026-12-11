# SamePage

Persistent travel rooms with Firebase anonymous identity, private invitations,
presence and per-person AI consent; LiveKit human voice; a Gemini Live
facilitator; a shared decision board; versioned research, proposals and
unanimous approval; and grounded web research, Model Armor screening and one real
Google Calendar action, deployed on Cloud Run (Phases 0–7 of
[the roadmap](ROADMAP.md)).

## Run the current app locally

From the repository root (Python 3.11+, Node 22.12+):

```sh
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m uvicorn app:app --host 127.0.0.1 --port 8770 --env-file .env
```

In another terminal:

```sh
cd frontend
npm ci
SAMEPAGE_API_PORT=8770 npm run dev
```

Open http://127.0.0.1:5173. Enter a display name and create a room. Copy the
**Invitation link** into a private window or another browser profile, enter a
second name, and join. Both participants should appear. Refresh either tab to
restore identity and state. Consent is stored independently per person; leaving
clears that person's consent. Choose **Join voice** on each client, allow the
microphone, and use headphones. Each participant has mute/unmute, speaker status,
and leave controls. **Leave room** also stops audio. If browser autoplay blocks
sound, choose **Enable audio playback**.

Set backend-only `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` in
`.env` to the same LiveKit project on every installation. This workspace has
these configured in ignored local files. Human voice needs no Gemini credentials
or AI worker. Membership is verified before issuing a five-minute token scoped
to that room, Firebase user ID, and microphone publishing.

For the required separate-device test, follow [the voice checklist](docs/VOICE_CHECK.md)
using the deployed HTTPS app below. Participants open its invitation link on a
computer or phone; they need no local installation. A localhost link is not
reachable from another device, and a plain HTTP LAN address cannot request
microphone access.

## Deployed app (Cloud Run)

One image, two Cloud Run resources in `us-central1`:

- **`samepage` service:** the built frontend and the FastAPI API on one origin (no
  CORS). Public URL; every API call still needs Firebase sign-in and room
  membership. CPU stays allocated while an instance exists, because research and
  calendar jobs run in background threads after the response. Max 1 instance.
- **`samepage-worker` worker pool:** the LiveKit voice worker
  (`python voice_agent.py start`). It makes only outbound connections, so it has
  no URL. One instance serves the demo.

Each runs as its own service account with only the roles it needs (Firestore,
Vertex AI, Model Armor; the API can also check Firebase token revocation and
impersonate the calendar account). The LiveKit key and secret are in Secret
Manager; no service-account key files exist. Logs are JSON lines with IDs and
timings only (see `telemetry.py`).

```sh
scripts/deploy.sh setup       # one-time: APIs, service accounts, roles, secrets, image repo
scripts/deploy.sh build       # Cloud Build; tags the image with the git commit
scripts/deploy.sh deploy      # deploy both and allow the URLs in Firebase sign-in
scripts/deploy.sh worker-on   # start the voice worker before a session
scripts/deploy.sh worker-off  # stop it afterwards (the AI cannot join while off)
scripts/deploy.sh always-on   # evaluation period: 1 warm API instance + worker
scripts/deploy.sh on-demand   # back to scale-to-zero, worker off
scripts/deploy.sh status
```

Settings come from `.env`; `frontend/.env.local` (public Firebase web config) is
baked into the page at build time. `deploy` uses `MIN_INSTANCES` (default 0) and
`WORKER_INSTANCES` (default 1). Run the live browser tests against the deployment
with `SAMEPAGE_BASE_URL=<service URL>`; the Phase 5 plan test stays local because
it needs `RESEARCH_DELAY_SECONDS=45`.

### Start the AI worker and use the board

From a third terminal in the repository root, run the worker with the same LiveKit
credentials and existing Vertex Gemini configuration used by FastAPI:

```sh
.venv/bin/python voice_agent.py dev --no-reload --log-level info
```

1. Join voice, enable **Allow AI listening when available**, then choose **Start AI**.
2. Choose **Talk to AI**. When the status says **AI listening**, say “Please record
   Kyoto as my preferred destination,” or “Propose a budget of sixty thousand Indian
   rupees per person.” Choose **Send turn**. Everyone sees the speaker and entry.
3. A preference is personal. A budget suggestion stays pending until the room owner
   chooses **Confirm as group budget**. Members can correct their own preferences and
   pending budgets. The owner can correct or withdraw the confirmed budget.
4. Enter a name and estimated INR cost per person to add a draft proposal. The board
   shows how far it exceeds the confirmed budget, if applicable.
5. Use **Interrupt AI** to cut a reply or **Stop AI** to disconnect the facilitator.
   Each new AI turn starts a fresh model conversation. The board persists across
   refresh and reconnect. Suspected miscaptures can be corrected or withdrawn.

### Plan and approve (Phase 5)

1. After the owner confirms a group budget, choose **Research options** under
   **Trip planning**, or ask the AI to "find trip options". Research runs in the
   background (see Phase 6 for its sources). `RESEARCH_DELAY_SECONDS` (default 0,
   max 60) adds an extra delay.
2. Changing the confirmed budget bumps the requirements version. A job still
   running for the old version finishes as **Stale** and is never applied. The
   current proposal is marked outdated. Preferences and draft entries stay as they are.
3. A completed job creates a proposal revision with options inside the budget, the
   over-budget exclusions, and the source label. The owner can propose a different
   option, which creates a new revision and clears every earlier vote.
4. Approval is unanimous among the members active when that revision was created.
   Each member chooses **Approve** or **Reject** on the board; the AI cannot vote.
5. Once approved, the owner picks a start date and chooses **Prepare calendar
   preview**, then **Confirm and create event** (Phase 6).

### Google integrations (Phase 6)

- **Research.** With `GEMINI_RESEARCH_MODEL` set, a job asks Gemini Flash
  (location `GEMINI_RESEARCH_LOCATION`, default `global`) with Google Search
  grounding, then extracts structured options in a second call. Options are
  labelled as **web price estimates, not availability or quotes**; the proposal
  shows the model, up to five source links and Google's Search suggestions in a
  sandboxed frame. A model or grounding error falls back to the labelled sample
  inventory. Without the variable, research uses the sample inventory only.
- **Screening.** Model Armor (`MODEL_ARMOR_TEMPLATE`) screens board text from the
  browser and voice before it is saved, research results before they reach the
  room, and the calendar payload before it is sent. Research and calendar text is
  screened field by field (names, destinations, source titles, event title and
  description), because injected text inside JSON or a longer line was missed. A
  match blocks the write; an unreachable scanner also blocks it (fail closed).
  Live audio is not screened.
- **Calendar.** The backend impersonates `CALENDAR_SERVICE_ACCOUNT` (no key file)
  and writes only to `CALENDAR_ID`, a dedicated calendar shared with that account
  ("Make changes to events"). The preview shows the calendar, time zone, all-day
  dates and "Attendees: none". Confirming creates an outbox record; a worker
  rechecks approval and revision, then creates one all-day event with no
  attendees and `sendUpdates=none`. The event ID is the action ID, so a retry
  first looks the event up and never creates a duplicate. A lost response is
  shown as **result unknown** and the owner retries.

### Firebase prerequisites

This workspace is configured for `samepage-516809` using ignored `.env` and
`frontend/.env.local` files. Anonymous sign-in and the default Firestore database
in `us-central1` are configured. ADC is used only by the backend.

For a new developer/project:

1. Copy `.env.example` to `.env` without overwriting existing local configuration;
   set `GOOGLE_CLOUD_PROJECT`. Authenticate ADC with an account allowed to access
   Firestore and verify Firebase users (`gcloud auth application-default login`).
2. Add Firebase to that Google project, register a web app, enable anonymous
   Authentication, and create a native Firestore database. This pass used the
   official Firebase Management and Identity Platform APIs; the Firebase console
   provides the same setup. Do not put service-account JSON or Gemini credentials
   in browser configuration.
3. Copy `frontend/.env.example` to `frontend/.env.local` and replace
   `VITE_FIREBASE_CONFIG` with the web SDK configuration from Firebase project
   settings. The Firebase web API key is client configuration, not a server secret.
4. Deploy `firestore.rules` to the default Firestore database. These rules deny
   all browser reads/writes; the authenticated FastAPI API is the only room-data
   access path. Admin credentials bypass rules, so server membership checks are
   essential. Do not replace these rules with permissive development rules.

See [Firebase web setup](https://firebase.google.com/docs/web/setup),
[anonymous auth](https://firebase.google.com/docs/auth/web/anonymous-auth), and
[rules deployment](https://firebase.google.com/docs/rules/manage-deploy).

### Local verification

```sh
python -m pytest -q
python -m ruff check app.py config.py room_api.py agent_control.py agent_policy.py decision_board.py planning.py integrations.py telemetry.py gemini_turn.py voice_agent.py scripts tests
python -m ruff format --check app.py config.py room_api.py agent_control.py agent_policy.py decision_board.py planning.py integrations.py telemetry.py gemini_turn.py voice_agent.py scripts tests
python -m mypy room_api.py decision_board.py planning.py integrations.py telemetry.py gemini_turn.py voice_agent.py agent_control.py agent_policy.py config.py --ignore-missing-imports
cd frontend
npm run build
SAMEPAGE_API_PORT=8770 ROOMS_SMOKE=1 VOICE_SMOKE=1 VOICE_SOAK_SECONDS=300 npm test
```

Start the credentialed backend before the live browser test. Without
`ROOMS_SMOKE=1` and `VOICE_SMOKE=1`, the corresponding live tests are skipped.
The voice test uses three isolated Chromium contexts and generated synthetic audio
with actual Firebase and LiveKit connections. It checks received audio energy,
mute, speaker attribution, simulated permission denial, leave/rejoin, signal
reconnect and cleanup. `VOICE_SOAK_SECONDS` defaults to 5; 300 adds a five-minute
synthetic soak. It does not prove human hearing or separate-device audio quality.
Browser tests create synthetic users and rooms that remain in the demo project.
The additional live authorization check creates and cleans up its own synthetic
users and room:

```sh
# repository root; backend running on 8770
VOICE_SMOKE=1 python -m scripts.smoke_rooms
```

It checks real token verification, outsider/forged-identity rejection, concurrent
idempotent joins, persisted state, direct Firestore denial, leave/rejoin, and
voice-token membership/forged-identity rejection.
No emulators were used for the passing live checks. Offline backend unit tests
use isolated state doubles and are not labelled live-provider evidence.

To include the real Gemini voice and board checks, run the worker and supply
short synthetic WAV clips. On macOS, generate the fixtures with `say`:

```sh
mkdir -p /tmp/samepage-board-wav
say --file-format=WAVE --data-format=LEI16@16000 -o /tmp/samepage-board-wav/alice.wav 'My personal preferred destination is Tokyo, Japan. Please record Tokyo as my preferred destination.'
say --file-format=WAVE --data-format=LEI16@16000 -o /tmp/samepage-board-wav/bob.wav 'My personal preferred destination is Goa. Please record Goa as my preferred destination.'
say --file-format=WAVE --data-format=LEI16@16000 -o /tmp/samepage-board-wav/budget.wav 'Please propose a budget of sixty thousand Indian rupees per person for this trip.'
say --file-format=WAVE --data-format=LEI16@16000 -o /tmp/samepage-board-wav/ambiguous.wav 'Maybe fifty or sixty would work for the budget. I have not decided on the amount yet.'
say --file-format=WAVE --data-format=LEI16@16000 -o /tmp/samepage-board-wav/question.wav 'Please suggest three places for a relaxing weekend trip and briefly explain why each is interesting.'
say --file-format=WAVE --data-format=LEI16@16000 -o /tmp/samepage-board-wav/correction.wav 'Please change my budget suggestion to forty five thousand Indian rupees per person for this trip.'
cd frontend
SAMEPAGE_API_PORT=8770 ROOMS_SMOKE=1 VOICE_SMOKE=1 AGENT_SMOKE=1 AGENT_TEST_WAV=/tmp/samepage-board-wav/question.wav BOARD_SMOKE=1 PLAN_SMOKE=1 BOARD_TEST_WAV_DIR=/tmp/samepage-board-wav npm test
```

`PLAN_SMOKE` needs the backend started with `RESEARCH_DELAY_SECONDS=45`, so the
spoken budget correction lands while the first research job is still running.
With Phase 6 configured it also creates **one real all-day event** (no attendees)
on the demo calendar per run.
The Playwright-launched Chromium needs macOS microphone permission for the app
running the tests, even with the fake microphone.

The board check uses three clear inputs and an ambiguous fourth, plus owner
confirmation, correction, an over-budget draft, and persistence after refresh.

### Feature notebooks

`test_notebooks/` holds four Jupyter notebooks for inspecting features by hand:
grounded research (latency and answer quality), the planning state machine,
Model Armor screening, and the calendar outbox. Run them with
`.venv/bin/jupyter lab test_notebooks/`. Notebook 2 is fully offline; the others
call Gemini, Model Armor or Calendar as each says at the top. Mocks are labelled,
rooms are in memory (no Firestore), and only the opt-in last cell of notebook 4
creates a real calendar event.

### Boundaries and limitations

- Rooms currently hold at most 12 durable member records, including departed
  members. Invitations are reusable bearer capabilities; anyone receiving the
  full link may join. The secret is hashed in storage and carried in the URL
  fragment, then removed on join. Save the invitation when creating the room;
  it is not redisplayed after a creator refresh. Rotation is not implemented.
- Anonymous identity survives refresh in that browser profile, not cookie/storage
  deletion or switching devices. Signing in on another profile creates a new user.
- One Firestore document per room holds metadata and a bounded member map, updated
  transactionally. Backend SSE snapshots run every 3 seconds; presence is refreshed
  every 15 seconds and becomes offline after 45 seconds without a heartbeat.
  Disconnecting never deletes membership. Streams reconnect after 60 seconds to
  verify a fresh token. Revocation is therefore not instantaneous on an open stream.
- SSE snapshots are the only live update mechanism. This simple polling-backed
  stream incurs Firestore reads and is appropriate for a small local demo, not
  tuned for scale. Clients discard older revisions.
- Token expiry limits initial LiveKit connection, not an established media session.
  Leaving stops the normal client and denies new tokens, but an already issued
  token may be reused during its five-minute lifetime. Server-side participant
  removal/revocation is not implemented. One active voice connection per Firebase
  identity is supported; joining another tab can disconnect the first.
- Browser echo cancellation/noise suppression are requested where supported;
  physical-device quality, mobile browsers and real network outages remain manual
  checks. AI uses only explicitly selected, consented native audio turns. Recording,
  persistent transcripts, and video are disabled.
- Locally, keep the server bound to loopback. The deployed app is public but has
  no rate limits, abuse protection or durable account recovery (anonymous
  sign-in only); keep the URL to the demo group.
- Model Armor uses the template's basic Sensitive Data Protection set. Probes
  blocked a synthetic card number and a GCP API key but **not** synthetic US SSN,
  Aadhaar or PAN numbers; covering those needs an advanced SDP inspect template.
  Screening is text-only and downstream: participants and Gemini Live still hear
  everything said. Each board write waits for one Model Armor call (about 0.4 s);
  field-by-field research screening adds about 1–3 s per run.
- The injection detector is a heuristic: in probes, 2 of 6 injected package names
  passed even when screened alone. Retrieved text still cannot vote, approve or
  create an event; those need the owner and every voter.
- Web research takes about 7–15 seconds when the Gemini endpoint answers
  promptly. The endpoint stalls at random (a trivial prompt took 4–53 s), so each
  Flash call is cut at 25 seconds and retried up to twice; a run with one stall
  measured 37–56 seconds. A run that fails all retries, or returns no grounded
  sources, falls back to the labelled sample inventory. Prices are
  model-extracted estimates from search results, not quotes or availability.
- Research and calendar workers run in the backend process. A crash mid-call
  leaves a job or action running until its 240-second deadline; a calendar retry
  then looks the event up before creating it. On Cloud Run the service keeps CPU
  allocated while an instance exists; an instance shut down mid-job (scale-in or
  a new revision) has the same effect as a crash. A durable queue is not built.
  Voice-started research runs in the worker pool process instead.

The separate-device acceptance checks are tracked in [VOICE_CHECK.md](docs/VOICE_CHECK.md).

## Layout

- `app.py`: FastAPI app, `GET /health` (process liveness only), and the built
  frontend when `frontend/dist` exists (the deployed image).
- `telemetry.py`: JSON log events (IDs, states, timings; no content).
- `Dockerfile`, `.gcloudignore`, `scripts/deploy.sh`: Cloud Run image and deployment.
- `room_api.py`: authenticated rooms, voice tokens, board and plan endpoints, SSE.
- `decision_board.py`, `planning.py`: board rules; research jobs, proposals,
  approvals and the calendar outbox. All writes run in the room's Firestore
  transaction; external calls run outside it.
- `integrations.py`: Model Armor screening, grounded Flash research and the
  impersonated Calendar client.
- `agent_control.py`, `agent_policy.py`, `voice_agent.py`, `gemini_turn.py`: AI
  dispatch, worker lease, speaker floor and the Gemini Live worker.
- `config.py`, `scripts/`: provider configuration and diagnostic CLIs.
- `frontend/`: React/TypeScript/Vite app and Playwright tests.
- `test_notebooks/`: hand-run feature notebooks and their in-memory room helper.

Python dependencies are pinned in `requirements*.txt` (inputs in `requirements*.in`;
refresh with `uv pip compile`). Frontend versions are exact, with `package-lock.json`.

## Provider diagnostics

```sh
python -m scripts.check_google      # read-only billing, API and IAM checks
python -m scripts.smoke_gemini      # one native-audio turn plus a harmless tool call
python -m scripts.smoke_gemini --mock
```

`check_google` changes nothing. `smoke_gemini` sends a synthetic text prompt,
counts native PCM bytes and handles only the `phase_zero_ping` tool, and discards
audio and model content. It exits 0 on success, 1 on provider or partial failure,
and 2 on configuration error. `--mock` makes no calls and reports
`live_verified: false`. Set `GEMINI_PROVIDER=gemini` and `GOOGLE_API_KEY` to use
the Gemini Developer API instead of Vertex; that route is untested here.
