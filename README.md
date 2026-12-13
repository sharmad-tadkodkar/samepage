# SamePage

Persistent travel rooms with Firebase anonymous identity, private invitations,
presence and per-person AI consent; LiveKit human voice; Pip, an always-on
AI that transcribes people who opt in and answers “Hey Pip”; a shared decision board; versioned research, proposals and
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

### Start Pip (the AI) and use the board

Pip needs the Speech-to-Text and Text-to-Speech APIs enabled in the project. From a
third terminal in the repository root, run the worker with the same LiveKit and
Google configuration used by FastAPI:

```sh
.venv/bin/python voice_agent.py dev --no-reload --log-level info
```

1. The host taps the pet **Pip** (top-right) and confirms **Turn on Pip**. Everyone
   else gets a prompt: **Let Pip hear me** or **Not now** (Pip also toggles this).
   The chip **Pip on · hears N of M** shows who is heard; Pip joins once someone is
   in voice. The decision board is the Room page hero and shows while you are in voice.
2. Talk normally. Say “Hey Pip, record Kyoto as my preferred destination,” or “Hey
   Pip, propose a budget of sixty thousand rupees per person.” Pip answers out loud
   and writes as you. Ordinary talk like “I'd love Goa” becomes a **Pip heard you**
   offer that only you see (**Add** / **Dismiss**).
3. A preference is personal. A budget suggestion stays pending until the room owner
   chooses **Confirm as group budget**. Members can correct their own preferences and
   pending budgets. The owner can correct or withdraw the confirmed budget.
4. On the **Plan** page, enter a name and estimated INR cost per person to add a draft
   proposal. It shows how far it exceeds the confirmed budget, if applicable.
5. **Notes** shows the transcript, Pip's answers with the lines they cite, the
   meeting summary, **Delete my lines** and (host) **Delete all notes** and usage.
   Notes auto-delete after 30 days. **Stop Pip** in the dock, or “Pip, stop”,
   hushes an answer; the host tapping Pip turns it off for everyone.

### Plan and approve (Phase 5)

1. After the owner confirms a group budget, choose **Research options** on the
   **Plan** page, or ask the AI to "find trip options". Research runs in the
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
- **Vendor enquiries.** After the group approves an option, the host (or Pip, when
  the host asks) drafts an enquiry email. Gemini writes only the wording; code adds
  the facts (package, nights, group size, budget, anonymous group requirements).
  The host adds the vendor's name and address; every member approves that exact
  text and recipient (any edit clears all approvals), then the host sends it. A
  worker sends one email through Gmail from `GMAIL_SENDER`, searching the Sent
  folder first so a retry never sends twice. **Check replies** shows the vendor's
  reply as screened plain text that no tool-calling model reads. Limits: one
  recipient, no CC/BCC, 5 sends per room per day. Setup: create an OAuth client
  (Desktop) in the project, mint a refresh token for the sender mailbox with the
  `gmail.send` and `gmail.readonly` scopes (for example in the OAuth Playground
  with your own client), and set `GMAIL_SENDER`, `GMAIL_CLIENT_ID`,
  `GMAIL_CLIENT_SECRET` and `GMAIL_REFRESH_TOKEN` in `.env`. Publish the OAuth
  app to "In production", or the token expires after 7 days. Without these,
  drafting and approval work and sending returns "not configured".
- **Private check-in.** Each member can chat privately with Pip on the Plan page.
  Pip proposes notes (budget ceiling, must-haves, comfort, concerns, dates) and
  nothing is kept until the member taps Save, choosing Private or Anonymous.
  Notes live in the room document but never leave the API. Once two or more
  members have checked in, the group sees only counts ("above 1 member's private
  limit") and anonymous requirements, which also go into vendor enquiries.
- **Action gateway.** `gateway.py` lists every model tool and human action with
  its caller, approval gate and effect; `tests/test_gateway.py` checks the list is
  complete and that no model-callable tool has an external effect.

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

To include the real Pip and board checks, run the worker and supply short
synthetic WAV clips. Chromium loops each clip, so each has 3 s of lead silence and a
60 s tail. On macOS, generate the fixtures with `say`:

```sh
# Rishi (en_IN, a macOS system voice) is recognised far better than the default voice
mkdir -p /tmp/samepage-board-wav && cd /tmp/samepage-board-wav
clip() { say -v Rishi --file-format=WAVE --data-format=LEI16@16000 -o "$1.wav" "[[slnc 3000]] $2"; }
clip alice 'Hey Pip, please record Tokyo, Japan as my preferred destination.'
clip bob 'Hey Pip, please record Goa as my preferred destination.'
clip budget 'Hey Pip, please propose a budget of sixty thousand Indian rupees per person for this trip.'
clip ambiguous 'Hey Pip, maybe fifty or sixty would work for the budget. I have not decided on the amount yet.'
clip correction 'Hey Pip, please change my budget suggestion to fifty thousand Indian rupees per person for this trip.'
clip question 'Hey Pip, which month is best for a beach trip to Goa?'
clip goa 'Honestly, I would really love a trip to Goa this time.'
clip carol 'This is Carol. I am talking but I have not let Pip hear me.'
clip nowake 'So what do you think, Pip, is January too hot for a beach trip to Goa?'
# say drops trailing silence; pad each clip with 60 s of it
python3 -c 'import glob, wave
for f in glob.glob("*.wav"):
    w = wave.open(f); p, d = w.getparams(), w.readframes(w.getnframes()); w.close()
    w = wave.open(f, "wb"); w.setparams(p); w.writeframes(d + bytes(p.sampwidth * p.framerate * 60)); w.close()'
cd -
cd frontend
SAMEPAGE_API_PORT=8770 ROOMS_SMOKE=1 VOICE_SMOKE=1 PIP_SMOKE=1 BOARD_SMOKE=1 PLAN_SMOKE=1 BOARD_TEST_WAV_DIR=/tmp/samepage-board-wav npm test
```

`PLAN_SMOKE` needs the backend started with `RESEARCH_DELAY_SECONDS=45`, so the
spoken budget correction lands while the first research job is still running.
With Phase 6 configured it also creates **one real all-day event** (no attendees)
on the demo calendar per run.
The Playwright-launched Chromium needs macOS microphone permission for the app
running the tests, even with the fake microphone.

#### Pip load check (12 speakers)

`frontend/tests/load.live.spec.ts` fills one room with 12 opted-in participants,
each in its own Chromium with its own clip, all speaking at once. It checks that the
host chip reads "Pip on · hears 12 of 12", that every line reaches Notes under the
right name, that the wake question gets an answer card, and that Pip leaves when
turned off. It runs 12 Speech-to-Text streams at once, so it costs money; it is
skipped unless `LOAD_SMOKE` is set. Make the clips with `clip()` and the padding step
above. The file names are the display names, and `asha` is the wake question:

```sh
clip asha 'Hey Pip, which month is best for a beach trip to Goa?'
clip bilal 'I would like to see the old forts of Jaipur.'
clip chitra 'The Kerala backwaters on a houseboat sound lovely.'
clip dev 'Let us go trekking in the hills of Manali.'
clip esha 'I want to eat street food in Delhi.'
clip farhan 'Can we visit the tea gardens of Darjeeling?'
clip gauri 'Scuba diving in the Andaman Islands would be amazing.'
clip hari 'I prefer a quiet weekend in Pondicherry.'
clip indu 'Let us watch the sunrise at the beach in the morning.'
clip rohan 'I would love to ride a camel in the desert.'
clip kavya 'I can only travel in the month of December.'
clip leela 'Please make sure the hotel has a swimming pool.'
```

```sh
cd frontend
SAMEPAGE_BASE_URL=https://samepage-352001352273.us-central1.run.app LOAD_SMOKE=1 BOARD_TEST_WAV_DIR=<dir> npx playwright test load
```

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
  checks. With Pip on, opted-in speech is transcribed and stored
  for 30 days (see Notes); audio is never recorded, and video is disabled.
- Locally, keep the server bound to loopback. The deployed app is public but has
  no rate limits, abuse protection or durable account recovery (anonymous
  sign-in only); keep the URL to the demo group.
- Model Armor uses the template's basic Sensitive Data Protection set. Probes
  blocked a synthetic card number and a GCP API key but **not** synthetic US SSN,
  Aadhaar or PAN numbers; covering those needs an advanced SDP inspect template.
  Screening is text-only and downstream: participants and Pip's speech-to-text
  still hear everything said. Each board write waits for one Model Armor call (about 0.4 s);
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
- `agent_control.py`, `voice_agent.py`: Pip switch, dispatch, worker lease and the
  per-person transcription worker behind the consent gate.
- `pip_agent.py`, `wake.py`, `memory.py`, `suggestions.py`: Pip's answers and tools,
  wake phrase, meeting context and summaries, and “Pip heard you” board offers.
- `transcript.py`, `usage.py`: notes storage, deletion and endpoints; cost metering.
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
