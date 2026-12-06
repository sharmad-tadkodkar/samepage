# SamePage — Phase 4 decision board

The current app has persistent travel rooms, Firebase anonymous identity,
private invitations, participant presence, per-person AI consent, and LiveKit
human voice, and a Gemini Live facilitator with a shared decision board. Phase 0 checks remain at
`/diagnostics`; the older static wedding demo remains at the backend root.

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

For the required separate-device test, follow [the voice checklist](docs/VOICE_CHECK.md).
The link-based test needs one shared HTTPS instance, which has not been set up
yet. Participants will open its invitation link on a computer or phone; they do
not need local installations. A localhost link is not reachable from another
device, and a plain HTTP LAN address cannot request microphone access.
**The separate-device Phase 2 and Phase 3 checks are deferred until HTTPS hosting.**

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
   background against a **sample inventory with fictional prices**, never live
   availability. `RESEARCH_DELAY_SECONDS` (default 15, max 60) sets how long it takes.
2. Changing the confirmed budget bumps the requirements version. A job still
   running for the old version finishes as **Stale** and is never applied. The
   current proposal is marked outdated. Preferences and draft entries stay as they are.
3. A completed job creates a proposal revision with options inside the budget, the
   over-budget exclusions, and the source label. The owner can propose a different
   option, which creates a new revision and clears every earlier vote.
4. Approval is unanimous among the members active when that revision was created.
   Each member chooses **Approve** or **Reject** on the board; the AI cannot vote.
5. Once approved, the owner can **Prepare calendar preview** and **Confirm preview**.
   This only records a confirmed preview. No calendar is connected and no external
   action runs.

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
python -m ruff check app.py config.py room_api.py agent_control.py agent_policy.py decision_board.py planning.py gemini_turn.py voice_agent.py scripts tests
python -m ruff format --check app.py config.py room_api.py agent_control.py agent_policy.py decision_board.py planning.py gemini_turn.py voice_agent.py scripts tests
python -m mypy room_api.py decision_board.py planning.py gemini_turn.py voice_agent.py agent_control.py agent_policy.py config.py --ignore-missing-imports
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
SAMEPAGE_API_PORT=8770 LIVEKIT_SMOKE=1 ROOMS_SMOKE=1 VOICE_SMOKE=1 AGENT_SMOKE=1 AGENT_TEST_WAV=/tmp/samepage-board-wav/question.wav BOARD_SMOKE=1 PLAN_SMOKE=1 BOARD_TEST_WAV_DIR=/tmp/samepage-board-wav npm test
```

`PLAN_SMOKE` needs the backend started with `RESEARCH_DELAY_SECONDS=45`, so the
spoken budget correction lands while the first research job is still running.
The Playwright-launched Chromium needs macOS microphone permission for the app
running the tests, even with the fake microphone.

The board check uses three clear inputs and an ambiguous fourth, plus owner
confirmation, correction, an over-budget draft, and persistence after refresh.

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
- The legacy `/api/rooms` routes and static demo are separate in-memory local demo
  functionality; they cannot access new Firestore rooms. Keep the server bound to
  loopback. Public deployment, rate limits and durable account recovery belong
  to later work.

The separate-device acceptance checks are tracked in [VOICE_CHECK.md](docs/VOICE_CHECK.md).

---

# Phase 0 foundation (retained reference)

Phase 0 adds a runnable React/TypeScript/Vite diagnostic page, a FastAPI health
endpoint, and standalone provider smoke checks. **LiveKit browser connectivity and Gemini native audio/tool connectivity are
verified.** The local Google project is `samepage-516809` (display name `samepage`).
No later phase is implemented by this pass. See [progress](docs/PROGRESS.md),
[decisions](docs/DECISIONS.md), and the supplied [roadmap](ROADMAP.md).

## Existing architecture and scope

- `app.py`: existing FastAPI control API and in-memory two-person demo; now also
  exposes `GET /health`. Existing five-minute, room/identity-scoped LiveKit tokens
  are reused for the spike. Health means the local process works, not that a
  provider is ready.
- `frontend/`: new React/TypeScript/Vite connection check. Uses the existing room,
  join and voice-token endpoints; it adds no room dashboard or microphone UI.
- `web/`: preserved static wedding board, still served at the backend root.
  [Historical setup/demo notes](docs/LEGACY_DEMO.md) describe its limitations.
- `sp_live/`: unchanged generic LiveKit Agents starter with separate dependencies.
  It uses a transcription/LLM/TTS pipeline and is **not** a proven SamePage Gemini
  integration. Do not run it for Phase 0.
- `config.py`, `scripts/`: backend configuration validation, native-audio probe,
  and read-only Google prerequisite checks. No database, media bridge, room agent,
  deployment, auth migration, or downstream planning/security tools are added.

LiveKit remains the media plane, Gemini the model plane, and FastAPI the control
plane. Provider secrets never belong in frontend environment variables.

## Local setup

Requires Python 3.11+ and Node 22.12+ on macOS/Linux. This pass was tested on
macOS arm64, Python 3.14.6 and Node 26.4.0. Windows and other Python versions have
not been exercised. Run backend commands from the repository root.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
cp -n .env.example .env
python -m uvicorn app:app --host 127.0.0.1 --port 8000 --env-file .env
```

In a second terminal:

```sh
cd frontend
npm ci
npm run dev
```

Open http://127.0.0.1:5173. The page should show **Backend healthy**.
`curl http://127.0.0.1:8000/health` returns `{"status":"ok"}`. The old static demo
remains at http://127.0.0.1:8000.

If port 8000 is occupied, start uvicorn with `--port 8769` and run the frontend
with `SAMEPAGE_API_PORT=8769 npm run dev`. Apply the same environment variable to
frontend tests. Vite proxies `/health` and `/api` to the loopback backend, so no
permissive CORS configuration is needed. Keep this unauthenticated legacy demo
bound to loopback; it is not a production authorization system.

### LiveKit browser check

Put the project's `LIVEKIT_URL` (`wss://...`), `LIVEKIT_API_KEY`, and actual
`LIVEKIT_API_SECRET` in the backend `.env`, then restart uvicorn. A room access JWT
is **not** the API secret. The example file intentionally contains no credentials.
An existing local file can be selected explicitly with uvicorn's `--env-file`;
this pass used `sp_live/.env.local`, without copying or changing it.

Click **Test LiveKit connection**. Success displays **LiveKit connected —
microphone off**. Disconnect and reconnect. This verifies a real browser's
room-scoped token and media connection, not human audio or AI. No microphone,
camera, recording, or agent dispatch is requested. Restart the backend to clear
its temporary in-memory smoke room.

### Gemini native-audio check

Default configuration selects Vertex AI, `gemini-3.8-live`, and `us-central1`,
using the official documented provider path. Set `GOOGLE_CLOUD_PROJECT` to your
project (`samepage-516809` for the current local setup). The ignored `.env`, active
gcloud project, and ADC quota project now select it. `CLOUD_RUN_REGION=us-central1` records the intended control-service region;
Phase 0 does not deploy anything. Configure ADC if needed:

```sh
gcloud auth application-default login
python -m scripts.check_google
python -m scripts.smoke_gemini
```

The Google check reads billing, enabled Vertex/Cloud Run APIs, and a limited set
of project IAM permissions. It does not enable services, change IAM, attach a
billing account, or verify service-account impersonation/build/deployment rights.
ADC and the gcloud CLI login can be different principals.

The native-audio check sends one synthetic text prompt, requests AUDIO, handles
only the no-argument `phase_zero_ping` tool, counts received PCM bytes, and closes
the session within a 45-second probe timeout. It discards audio and does not log
model content, tokens, or provider error text. It does not prove microphone input,
playback, the LiveKit Google plugin, interruption, or participant attribution.
Success requires real PCM bytes and a tool call; audio without a tool is `partial`.
Exit codes: 0 = successful check (or explicitly requested mock), 1 = provider or
partial failure, 2 = configuration error. Inspect the JSON `status` as well.

For Gemini Developer API instead, set `GEMINI_PROVIDER=gemini`, `GOOGLE_API_KEY`,
and a model documented for that API. That route has not been tested here.
`--env-file path` selects another backend env file; exported variables take
precedence. The preferred eventual room integration is LiveKit's supported Google
realtime plugin; the Gen AI SDK is only a standalone diagnostic in Phase 0.

### No-provider development / mock path

Leave LiveKit fields blank. The frontend and health endpoint still work, and
attempting a connection produces a clear configuration error. No credentials
are needed for the preserved board. For the explicit mocked Gemini result:

```sh
python -m scripts.smoke_gemini --mock
```

It returns `status: mocked`, zero audio/tool counts, and `live_verified: false`.
It makes no provider calls and never counts as AI integration evidence.

## Validation

```sh
python -m pytest -q
python -m ruff check app.py config.py scripts tests
python -m ruff format --check app.py config.py scripts tests
python -m mypy config.py scripts/smoke_gemini.py scripts/check_google.py --ignore-missing-imports
cd frontend
npm run build
npx playwright install chromium
npm test
```

`npm run build` includes strict TypeScript checking. Ordinary browser tests start
local servers if needed; the live-provider test is skipped by default. They cover
the real local health check plus simulated unavailable/configuration-error states.
Traces, video, and screenshots are disabled to avoid retaining tokens.

For the opt-in live check, first start the backend with your LiveKit env file:

```sh
# from frontend/, with the credentialed backend already running
LIVEKIT_SMOKE=1 npm test
# use SAMEPAGE_API_PORT=8769 too if the backend uses that port
```

The original board regression can also run from the repository root:

```sh
python -m playwright install chromium
SAMEPAGE_URL=http://127.0.0.1:8000 python tests/browser_smoke.py
```

Set `CHROMIUM` to an installed Chromium executable if needed. This checks two
isolated browser contexts, proposal sync, approval invalidation, and confirmation;
it does not test voice. All actual results and initial failures are recorded in
[PROGRESS.md](docs/PROGRESS.md).

Python runtime and development dependencies are pinned in `requirements.txt` and
`requirements-dev.txt`; their direct inputs are `requirements*.in`. To intentionally
refresh locks, run `uv pip compile requirements.in -o requirements.txt` and
`uv pip compile requirements-dev.in -o requirements-dev.txt`. Frontend dependencies
are exact versions with `package-lock.json`. `sp_live/uv.lock` remains independent.

## Phase gate

Stop here. Phase 0's provider connectivity gate is verified: the native-audio
probe on `samepage-516809` received 107,522 PCM bytes and handled one harmless tool
call. Billing is enabled and the tested prediction/Cloud Run IAM permissions are
granted. The Google prerequisite command still exits 1 because the Cloud Run API
is disabled; enabling it and proving deployment remain future deployment work.
No room agent, LiveKit Google plugin media path, interruption or attribution has
been verified. Moving to Phase 1 requires the user's explicit instruction.
