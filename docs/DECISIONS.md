# Architecture decisions

Entries are in date order and are not rewritten, so a later entry can reverse an
earlier one. The Gemini Live AI participant (Phase 3, 2026-12-06) and the
button-driven AI controls (UI revamp, 2026-12-11) were replaced by always-on Pip
(2026-12-12); read those entries as history. The current design is described in
the 2026-12-12 and 2026-12-13 entries and in `docs/DEVELOPMENT.md`.

## 2026-12-05 — Phase 0 scope and reuse

The supplied ROADMAP.md is the architecture and phase boundary. The requested work
is Phase 0 only. Existing later-looking demo features are historical work, not
claims that Phases 1–5 have passed.

Keep the existing modular FastAPI application in `app.py`, its static client in
`web/`, and its existing token generation. Do not reorganize into an empty backend
package or duplicate room APIs. Add only `/health` and a small configuration module.
The existing in-memory room endpoints provide a minimal reusable token flow for
one diagnostic browser client. They are not Firebase identity or durable membership.

Add a separate minimal React + TypeScript + Vite page under `frontend/` to satisfy
the roadmap's UI stack. It tests health and media connection only. Preserve the
static demo at the backend root. Vite proxies control requests to FastAPI locally;
there is no new CORS policy or production frontend deployment in this phase.

`sp_live/` remains an independent, untouched generic LiveKit Agents starter. Its
STT/LLM/TTS pipeline is unsuitable as proof of SamePage's native-audio path. No
agent instructions, simulations or behavior are changed, and no room agent is run.

## 2026-12-05 — Provider path and evidence boundary

**Preferred eventual room integration:** the supported LiveKit Google realtime
plugin using Vertex AI, rather than a custom media bridge. LiveKit's official
[Gemini integration documentation](https://docs.livekit.io/agents/models/realtime/gemini/)
documents `google.realtime.RealtimeModel`, native AUDIO output and Vertex settings.
The page states that Gemini 3.8 on Vertex requires Python plugin 1.8.5 or later.
The existing starter has `livekit-agents` 1.9.1 installed but no Google plugin.
No plugin version is installed/pinned speculatively in Phase 0; choose and pin a
compatible plugin when real model access can be validated. The integration choice
is provisional pending that test, not a claim of working track control.

**Implemented spike:** standalone Google Gen AI SDK, pinned `google-genai==3.7.0`.
The [official Live tools example](https://ai.google.dev/gemini-api/docs/live-tools)
verifies `aio.live.connect`, `send_client_content`, `receive`, and
`send_tool_response`. The probe uses a synthetic text prompt, receives native PCM,
and answers only `phase_zero_ping`. It does not implement a media bridge or agent.
Only audio bytes/tool counts and safe diagnostic categories are retained.
A complete result requires both audio and a tool; audio alone is reported partial.

Configuration choices, rather than hardcoded provider defaults:

- `GEMINI_PROVIDER=vertex` selects ADC and the Google Cloud project.
- `GEMINI_LIVE_MODEL=gemini-3.8-live` is the documented candidate, supported in
  `us-central1` per the [official model page](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-8-live).
- `GOOGLE_CLOUD_LOCATION=us-central1` is the chosen model region.
- `CLOUD_RUN_REGION=us-central1` is the intended control-service region, not a
  deployment claim. The CLI had no existing Cloud Run region configured.
- `gemini-live-2.5-flash-native-audio`, also documented by the provider and LiveKit,
  was tried once as a baseline after the 3.8 request failed. It also failed with a
  billing-related rejection. Neither model is proven accessible in this project.
- Developer API mode (`GEMINI_PROVIDER=gemini`, backend `GOOGLE_API_KEY`) is an
  explicit alternative supported by the SDK; it was not live-tested here.

The actual Google project used in read-only checks was `ai-build-cup-2026`.
Vertex and Cloud Run APIs are enabled and the tested ADC permissions are granted.
The native-audio handshake returned code 1008; the baseline response identified
billing. The gcloud billing lookup subsequently confirmed `billingEnabled=False`.
The ADC billing-info request itself returned HTTP 403. No billing/IAM/API settings
were changed. Quotas and model entitlement remain unverified behind this blocker.

**Verified:** a Chromium client connected, disconnected and reconnected to the
configured LiveKit Cloud project using the existing backend-issued five-minute
room/identity-scoped JWT. JS client `2.25.0` and Python `livekit-api==2.0.1` are
retained. Token API/grants were checked against LiveKit's
[Python reference](https://docs.livekit.io/reference/python/livekit/api/access_token/)
and [frontend authentication documentation](https://docs.livekit.io/frontends/build/authentication/).

**Not verified:** native audio, tool execution by a real model, plugin media flow,
trusted track routing, interruption, consent, human audio, multiparty attribution.
Do not send human-to-human audio through Gemini. Phase 3 must prove selected-track
input and explicit invocation before attributing any model output to a person.

## 2026-12-05 — Configuration and safe failure

`.env.example` now contains placeholders and non-secret configuration only. Its
pre-existing LiveKit values included a room JWT in the API-secret field; those
values were removed. Actual local credentials in `sp_live/.env.local` were read
only for the explicitly requested LiveKit smoke test and remain unchanged.
`.env*` files are ignored except `.env.example`; recordings and test artifacts
are ignored too. Do not store real credentials in any example file.

No automatic loading of the nested starter's environment occurs. Uvicorn and
smoke commands receive an explicit env file, with exported variables taking
precedence. Missing credentials do not prevent `/health` or the frontend from
working. A provider operation fails with the name of the missing/invalid setting,
never its value. LiveKit validation rejects room JWTs used as API secrets and
credential/query-bearing or non-WSS URLs. This spike targets LiveKit Cloud; local
non-TLS self-hosted LiveKit is not configured.

The explicit `--mock` path performs no calls and reports `mocked`, zero audio and
`live_verified=false`. No silent provider fallback exists. Probe timeout is 45
seconds; browser API fetches and connection stages have finite timeouts. Unknown
tool calls or unexpected arguments are rejected. Third-party log messages and
exception payloads are suppressed at diagnostic CLI boundaries to avoid secrets
and model content in logs. No raw audio/transcripts are persisted.

The diagnostic page never requests a microphone/camera or subscribes to other
participants. The reused token still has the legacy microphone publication grant;
a later membership/auth phase must replace this demo boundary before deployment.

## 2026-12-05 — Baseline reproducibility and test repair

Runtime/dev dependency inputs and resolved Python locks are checked in separately.
Frontend versions are exact and `package-lock.json` is retained. Root pytest and
Ruff configuration make the baseline checks reproducible without modifying the
starter's own settings. Root tests do not collect its commented-out agent example.

The original WebSocket regression failed during TestClient teardown with
`CancelledError` on the installed stack. The endpoint now treats cancellation at
the connection boundary as normal termination and runs its existing cleanup. The
regression test also uses one context-managed TestClient so related requests and
WebSockets share an event loop. No room/proposal behavior was added. The original
browser board regression still passes. Python files were formatted during checks.

No `.git` metadata exists in this workspace, so git status/diff/commit could not be
used. Files were inspected directly; no repository was initialized. The roadmap
was copied unchanged from the supplied download for future reproducibility.


## 2026-12-05 — Switch to the billing-enabled SamePage project

The user selected the Google project named `samepage`. Its actual project ID is
`samepage-516809`, found through the existing account's accessible project list.
Use that ID in the local ignored `.env`, active gcloud configuration and ADC quota
project. The generic `.env.example` remains reusable. Explicit exported environment
variables still take precedence. The independent starter's local secrets were not
copied or changed.

Billing is verified enabled via gcloud and the Cloud Billing API. Enabled Vertex
AI for the existing Phase 0 native-audio check and enabled Cloud Billing / Resource
Manager APIs for the read-only diagnostics. Their original 403 errors were
`SERVICE_DISABLED`, not evidence of missing user permissions. All five tested
prediction/Cloud Run/service-use IAM permissions are now confirmed granted.
No IAM grants, billing-account changes or deployment were performed.

The configured **Vertex `gemini-3.8-live` / `us-central1` / Gen AI SDK 3.7.0** path
is now proven for the standalone smoke: **107,522 native PCM bytes, one tool call,
exit 0**. This supersedes the old project's billing blocker above. The eventual
LiveKit Google plugin remains the preferred supported room integration; proving
its track selection and media behavior remains future phase work, not implied by
the standalone SDK test. No custom media bridge or room agent was introduced.

Cloud Run API remains disabled because deployment is outside this request. Its
IAM permissions are verified, but the existing broad prerequisite command exits 1
for the disabled service. Record that limitation without converting it into a
false all-green result. Phase 0's explicit connectivity acceptance gate is passed;
stop here and await the user's instruction before starting another phase.


## 2026-12-05 — Phase 1 persistent room shell

Reuse FastAPI and React; isolate authenticated `/api/v1/rooms` from the legacy
in-memory `/api/rooms` demo. No new voice endpoints or agents. Firebase anonymous
browser identity uses local persistence. Firebase Admin verifies ID-token
signature/audience/expiry and revocation, then derives UID on the server. Bodies
forbid extra fields, so a client cannot supply another person's UID or role.

Firestore `(default)` in `samepage-516809/us-central1` is authoritative. Each room
stores owner, travel template, revision, invitation SHA-256 digest, and a bounded
map of up to 12 durable members. Keeping this small map in one document enables
atomic join/leave/consent updates without premature collection abstraction.
A new transaction wrapper is created per request to avoid sharing retry state
between threads. Tests cover simultaneous repeated joins against real Firestore.

New members require a 256-bit random invitation; room ID alone is insufficient.
Existing durable members can rejoin with their verified identity. Only active
members can read, subscribe or update their own consent. Leave deactivates rather
than deletes membership, and clears consent. Role is owner/member metadata only;
role-management UI and removing other users are excluded. Invitations are reusable,
not yet expiring/rotatable, and are shown once at creation. Link fragments keep the
secret out of ordinary URL access logs/referrers; joining sends it in a POST body.

Use backend SSE snapshots only, with Firestore reads every 3 seconds and presence
heartbeats every 15 seconds. Last-seen expiry (45 seconds) separates connectivity
from durable membership. No in-memory event bus or Firestore browser listeners.
Each reconnect fetches a fresh snapshot; revisions prevent older snapshots from
replacing confirmed updates. Streams end at 60 seconds for fresh token verification.
This trades read cost and coarse presence for a small, comprehensible implementation.

Deployed `firestore.rules` denies all direct client access. Only the server's ADC
identity accesses room documents. Real nonmember, forged token and direct-client
access checks passed. This is a local MVP, not a completed public-service security
or deployment phase; the legacy demo remains local and explicitly separate.

Provisioned Firebase web app `SamePage local`, initialized Authentication and
enabled anonymous sign-in, created the native Firestore database, and enabled the
Firebase/Firestore/Identity Toolkit/Rules APIs required by Phase 1. No IAM roles or
billing settings changed. Local browser config is ignored, with a placeholder
example. Python Firebase Admin 7.8.0 requires httpx 0.28.1, so the dev pin was aligned
and both Python locks regenerated. Browser Firebase is pinned to 13.4.0. Its bundled
Firestore dependency pulled a vulnerable gRPC version; an override to 1.14.7
resolves it, with npm audit reporting zero vulnerabilities. The browser imports
only Firebase app/auth, not Firestore.

Official API references checked during implementation:
- https://firebase.google.com/docs/auth/admin/verify-id-tokens
- https://firebase.google.com/docs/auth/web/anonymous-auth
- https://firebase.google.com/docs/firestore/manage-data/transactions
- https://firebase.google.com/docs/projects/api/workflow_set-up-and-manage-project
- https://cloud.google.com/identity-platform/docs/reference/rest/v2/projects.identityPlatform/initializeAuth
- https://cloud.google.com/identity-platform/docs/reference/rest/v2/projects/getConfig
- https://firebase.google.com/docs/rules/manage-deploy


## 2026-12-05 — Phase 2 human voice

Reuse the authenticated room API, Firebase UID, Phase 0 LiveKit configuration
and pinned LiveKit SDKs. Add one `/api/v1/rooms/{room_id}/voice` endpoint and one
React `Voice` component rather than another service or media abstraction. No
changes to `sp_live/`, model integration, transcription, recording or dispatch.

The backend verifies Firebase authentication and active room membership before
issuing a five-minute token. The LiveKit room is `samepage:{room_id}` and identity
is the verified UID. Explicit grants permit room join, subscribe and microphone
publish only; data publish and self-metadata updates are disabled. No room admin,
recording, video or agent grants. Request bodies reject client-supplied identity
fields; responses use `Cache-Control: no-store`. Secrets stay in ignored backend
configuration. Existing local LiveKit credentials were copied into previously
empty root configuration fields without changing the independent agent starter.

Expiry applies to initial connection, not an established session. Leaving the
room denies new issuance and the normal UI disconnects immediately. Cached tokens
may reconnect within their remaining TTL, and there is no server-side kick or
revocation of an existing media session. Do not interpret this MVP as immediate
revocation against a modified client. A second voice connection with the same
Firebase UID can replace the first; use separate browser profiles for users.

Capture starts only on explicit Join voice. Each user publishes a separate
microphone track, with browser echo cancellation/noise suppression/automatic gain
requested. Remote microphones are subscribed and attached individually, with
LiveKit identity mapped to the room roster. Mute changes outgoing capture while
subscriptions continue. SDK events provide speaker and connection status;
autoplay failures offer an explicit playback button. No model is involved.

The component owns capture, pending authorization cancellation, remote playback
elements and Room teardown. It stops capture on cancel, leave, unmount and
pagehide, including late permission completion. Explicit element ownership is
necessary because the SDK may detach a remote track before emitting unsubscribe;
a regression test found stale elements after rejoin when relying only on the
return value of `track.detach()`. Cleanup now removes owned elements by track SID
and participant identity, including disconnect/rejoin.

Tests use actual Firebase/Firestore and LiveKit with three Chromium contexts and
deterministic synthetic WAV input. Inbound RTP audio energy proves decoded media
and mute behavior; a closed real signaling socket checks reconnection. Test-only
permission rejection verifies the error path, not an actual permission prompt.
These checks cannot substitute for the roadmap's separate-device human-hearing
gate. The user agreed to perform that check; record results in VOICE_CHECK.md.

API references: installed livekit-client 2.25.0 declarations and Python
livekit-api 2.0.1, plus official documentation:
- https://docs.livekit.io/frontends/reference/tokens-grants/
- https://github.com/livekit/client-sdk-js


## 2026-12-06 — Phase 3 scope and native-audio routing

> **Superseded 2026-12-12** by always-on Pip (Gemini Live was removed; see below).

The user explicitly deferred physical-device acceptance until shared HTTPS cloud
hosting and authorized Phase 3. Later they authorized proceeding to Phase 4 only
after end-to-end checks through Phase 3 pass. Deferred tests remain pending, not
passed. Do not confuse this sequencing exception with deployed/public readiness.

Use pinned LiveKit Agents / Google plugin 1.9.1 with the existing Vertex project,
region and Gemini Live model from backend configuration. The independent sp_live
starter is unchanged. The root worker uses the plugin's native audio pipeline,
not the starter's separate STT/TTS providers. Disable audio transcription, room
text input/output and session recording. Model credentials stay server-side.

Use an explicit speaker floor. LiveKit RPC caller identity is checked against
active Firestore membership and consent, and must be a connected standard human
participant. Only the selected participant's microphone is routed by RoomIO;
agent/video/text inputs are excluded. Human-to-human media is independent.
No automatic multiparty interpretation, inferred speaker attribution, or Phase 4
state extraction. The model is instructed to clarify ambiguous/shared-mic speech.

The Google plugin supports manual activity_start/end but its clear_audio method
is explicitly unsupported. Consequently each explicit turn starts a fresh model
session, closing the previous session first. This deliberately sacrifices memory
between turns to prevent cancelled input or another speaker's context leaking
into a later response. At most one model session is active per room worker.
Generation IDs guard output; cancellation invalidates the generation before
awaiting cleanup. The SDK handles native resampling and its 200 ms output queue.

The backend authorizes explicit named dispatch. Worker acceptance is immediate;
the worker claims a Firestore room lease before connecting. Claiming during the
job request callback caused assignment timeout during a cold Firestore lookup.
Unique lease owners prevent simultaneous duplicate job processes. Heartbeats
renew the 20-second lease every five seconds and stop on lost ownership.

Consent/active membership is rechecked on controls and polled every 0.5 seconds
during a turn. Frame gates expire after two seconds without fresh authorization;
errors fail closed. A browser consent withdrawal also sends cancellation after
its authoritative save. Revocation is bounded, not instantaneous across the
network, and cannot retract audio already sent to Gemini. Turns time out at 60
seconds; idle workers exit after 120 seconds. No audio or transcript is persisted
by application code. Counters and latency measurements contain no speech content.

References checked against installed SDK source:
- https://docs.livekit.io/agents/models/realtime/gemini/
- https://docs.livekit.io/agents/logic/turns/
- https://docs.livekit.io/agents/logic/sessions/

Phase 3 tokens retain the UID/room/microphone restriction but now allow LiveKit
data publishing for RPC controls. The Phase 2 data-denial grant prevented AI
control packets from reaching the worker. Incoming RPC bodies reject extra
fields and use the authenticated LiveKit caller identity, with server-side
Firestore membership/consent checks. Room text input remains disabled; data
publishing does not authorize model input or database writes.

Phase 3 verification confirmed that RoomIO needs an explicit subscription
when the worker connects with auto-subscribe disabled. The worker subscribes
to the selected standard participant's microphone during the listening turn
and unsubscribes on commit or shutdown. The input wrapper preserves the SDK
attach/detach lifecycle. The browser uses millisecond RPC timeouts and mutes
its local AI element immediately on interruption while the worker stops playout
for everyone. Full local tests passed. Physical device acceptance stays deferred
until shared HTTPS hosting.


## Phase 4 decision board

Reuse the room document, its transactions, and the authenticated SSE snapshot.
Existing rooms default to an empty board. The travel schema permits one personal
preferred destination per member, a pending INR per-person budget suggestion per
member, one confirmed group budget, and manually entered draft proposals. Entries
have durable IDs, revisions and latest-change provenance. The room also retains
up to 96 structured change events. The MVP limit is 48 total entries, including
withdrawn entries. No raw audio or transcript is stored.

The active member can update their own preference or pending budget. The room
owner can explicitly confirm a pending budget, replacing any prior confirmed
budget, or correct and withdraw the confirmed budget. Editing and confirmation
require the revision shown to the user. The state transaction rejects stale edits
and derives budget conflicts from current confirmed state and draft costs. Draft
proposals are manual estimates. They carry no approval or availability claims.

Gemini Live uses blocking native tools for personal destinations, pending budget
suggestions, and compact room context. The backend supplies room ID, speaker UID
and an opaque turn ID. The state transaction rechecks membership, current consent
and the active turn. Model interpretation of ambiguity is probabilistic, so group
confirmation requires the owner's explicit UI action. An interruption prevents new
work from an obsolete generation. A write already committed by Firestore remains
visible and can be corrected or withdrawn. The board is shared room state, not
cross-room personal memory.

The installed LiveKit Google plugin and Python Agents SDK support the existing
Vertex Gemini integration and typed function tool registration. Provider guidance
is recorded here for future changes:

- https://docs.livekit.io/agents/logic/tools/definition/
- https://docs.livekit.io/agents/models/realtime/gemini/

The pinned Google plugin sends an empty completed client turn immediately after
manual audio activity ends. A direct Vertex comparison with the same synthetic
clip returned Tokyo when sending only `activity_end` and Kyoto when also sending
the empty completed turn. The browser smoke also surfaced incorrect destinations
with that extra message. `gemini_turn.py` uses the plugin's pinned session hook
for Vertex `gemini-3.8-live` and drops only the empty completed turn immediately
following audio end. It preserves real text messages, audio, tool responses and
the plugin's generation and playback handling. Recheck this adapter when
upgrading the plugin. Keep the exact-value browser assertions because provider
interpretation is probabilistic.

Google's documented manual VAD sequence uses `activity_start`, audio frames,
and `activity_end`. https://aistudio.google.com/docs/live-api/capabilities#disable-automatic-vad

## 2026-12-06 — Non-blocking worker lease renewal

The worker renewed its room lease inside the 0.5-second watch loop with a
3-second timeout, and any timeout cancelled the current turn. The lease is a
Firestore transaction on the room document, which board edits, consent saves and
presence heartbeats also write. Contention made a slow renewal normal, and it
caused intermittent live "AI error" failures. Renewal now runs as one background
task at a time. A failed or slow renewal is retried. The turn stops only if the
lease is held by another owner or has not been renewed for 15 seconds, before the
20-second lease expires. Consent checks still fail closed and are no longer
delayed by lease I/O.

## 2026-12-06 — Phase 5 planning and consensus

Plan state lives in the room document's `plan` field, beside the board, so the
intent version, job status, proposal and votes change in one Firestore
transaction. This gives atomic stale-result rejection without a queue or
another collection. The cost is more contention on one document.

The intent is version-tracked through a single dependency: the confirmed budget
(the only hard constraint). Preferences are captured as a ranking hint when a
job starts and do not bump the version, so a preference edit never invalidates
approvals. Best-effort cancellation is omitted; the commit-time version check
provides correctness.

Research uses a clearly labelled local inventory with fictional prices and a
configurable delay, so stale results can be shown live. A bounded two-thread
executor runs jobs in whichever process accepted the request: the API, or the
voice worker for the tool. A transactional queued → running claim ensures one
runner per job. Deadlines turn abandoned jobs into failed ones.

Approval is unanimous among the members active when the proposal revision was
created. Votes require an explicit strict boolean from the authenticated member
on the board. The model has no vote tool, and votes from earlier revisions are
refused. Any owner revision or budget change clears eligibility. `prepare_action`
creates a preview only. The owner, as stand-in account holder, confirms it to
`ready`. No execution path exists until Phase 6 adds one behind these checks.

The worker's per-check authorization timeout was raised from 3 to 8 seconds.
Cold Firestore reads from this development machine measured 1.5–1.8 s, and
occasional slower reads cancelled a first turn. Audio forwarding still stops
2 seconds after the last successful consent check, so the longer timeout does
not extend the time audio can flow without fresh authorization.

## 2026-12-06 — Remove Phase 0 demo and starter

Supersedes the Phase 0 decisions to preserve the static demo, its in-memory
`/api/rooms` routes, the `/diagnostics` page and `sp_live/`. The Firebase rooms,
voice tests and provider scripts now cover everything they demonstrated. Health
stays at `/health`; provider checks stay in `scripts/`.

## 2026-12-09 — Phase 6 integrations

- **Calendar API directly, not a connector.** Service-account impersonation (no
  key file) writing only to a dedicated calendar the user shared. No attendees,
  because inviting people needs domain-wide delegation and explicit consent.
- **Outbox with stable event ID.** The action ID is the Calendar event ID, so a
  retry after an ambiguous failure looks the event up and never duplicates. The
  claim rechecks approval and revision; the external call runs outside the
  Firestore transaction. Confirming the preview is the account holder's consent,
  so the Phase 5 `ready` state became `queued` (no separate execute click).
- **Fail closed on screening, fall back on research.** A Model Armor match or
  outage blocks persistence and external transfer. Downstream text is screened
  field by field, not as one JSON document: the detector missed an injected
  package name inside JSON or a longer line but caught it alone. It is still a
  heuristic, so no retrieved text can trigger a vote, approval or action. A Flash or grounding error
  instead falls back to the labelled sample inventory, because the sample is
  trusted, fixed data and keeps the demo working.
- **Two Flash calls.** Grounding with a response schema, or with JSON asked for
  in the prompt, returned no source links, so extraction is a second, tool-free
  call.
- **Timeouts.** The Flash endpoint stalls at random, so each call has a 25 s
  deadline and up to 3 attempts (retrying 408/429/499/5xx and network timeouts;
  generation is read-only, so retries are safe). Both calls use low thinking.
  Research and action deadline 240 s.
  `RESEARCH_DELAY_SECONDS` default is now 0; tests still set 45.

## 2026-12-11 — Phase 7 deployment on Cloud Run

- **Worker pool for the voice worker.** The LiveKit worker makes only outbound
  connections and serves no HTTP, which is what Cloud Run worker pools are for.
  LiveKit Cloud agent hosting was rejected: it would need a Google
  service-account key file stored outside Google Cloud.
- **One service for frontend and API.** FastAPI serves the built frontend, so the
  browser talks to one origin and no CORS policy exists.
- **CPU always allocated, max 1 instance.** Research and calendar jobs run in
  background threads after the HTTP response, so CPU must not be throttled. One
  instance matches the single-worker MVP; Firestore transactions still guard
  every state change. An instance stopped mid-job behaves like a crash (job
  expires at its deadline; calendar retry reconciles first).
- **Least privilege, keyless.** Separate service accounts for API and worker;
  only the API can impersonate the calendar account. Secrets in Secret Manager.
- **Uptime on demand.** Min 0 API instances and the worker off between sessions;
  `always-on` keeps one of each for the evaluation period.
- **Telemetry as JSON log lines** (Cloud Logging), not a metrics backend: IDs,
  states, counts and timings only, no transcripts, board text or prompts.

## 2026-12-11 — UI revamp: pages, dock and AI pet

> **Partly superseded 2026-12-12:** the Ask AI / Interrupt AI / Stop AI buttons no longer exist.

- **References.** Moonlitt (Apple Design Award 2026, Interaction) for a single 3D
  hero and floating glass controls; Partiful (Google Play Best App 2024) for one
  obvious action per screen, avatar faces and vote chips; grug (Apple Design Award
  2026, Delight and Fun) for one bold colour per page and a character with
  personality.
- **Three pages instead of stacked form sections.** Lobby; Room (dark; the decision
  board is the hero, shown only after joining voice, at the user's request); Plan
  (yellow bento with draft proposals, research, options, approvals and calendar).
  The voice dock stays mounted across Room and Plan, so switching never drops audio.
- **Fewer controls.** One voice button (Join / Leave). The pet Pip is the AI
  switch: waking it (consent on) while in voice brings the AI in. The dock has
  **Ask AI to join** (opens your turn; it also brings the AI in if absent, then
  opens the turn when it arrives), **Ask AI** (sends your turn) and **×** (Stop AI).
  While AI replies, the first button becomes **Interrupt AI**.
- **Restarting the AI reliably.** A rejoining AI keeps the identity `samepage-ai`,
  and LiveKit can redeliver the previous session's control RPCs to it (a replayed
  "stop" shut the fresh AI down). Each RPC now carries `to` (the AI participant's
  sid) and the worker rejects any other. The start endpoint also replaces a
  dispatch that has had no job for 10 s instead of treating it as pending forever.
  The web app and worker must be deployed together: an old worker rejects `to`.
- **Consent as a pet.** "Pip" wraps the real consent checkbox (same accessible name),
  sleeps when consent is off and mirrors AI listening, thinking and speaking.
- **3D and motion.** React Three Fiber globe (lazy-loaded chunk) with orbiting
  destination moons (decorative, not geographic: there is no geocoding), voice orbs
  and a budget ring. Motion handles the springs, tab slide and confetti. Reduced
  motion and no-WebGL fall back to a CSS gradient. WebGL is off under browser
  automation so e2e audio timing does not compete with a software renderer.
- **Accessible names kept** (buttons, labels, statuses, articles), so specs changed
  only where the flow changed: Plan tab, People popover, rejoining voice after a reload.

## 2026-12-12 — Always-on Pip (reverses two earlier rules)

- **What changed.** The button-driven AI (Ask AI to join / Ask AI / Interrupt / Stop)
  is gone. The host turns Pip on once for the room. Pip transcribes everyone who
  opted in, keeps meeting notes, and answers when someone says “Hey Pip, …” (or ends
  with “…, Pip?”). “Pip, stop” or the **Stop Pip** button hushes it.
- **Reversed rules.** Phase 0 said human-to-human audio never goes to a model; Phase 3
  said no transcript is persisted. Both are reversed, deliberately, at the user's
  request, behind the consent rules below.
- **Consent.** Pip on/off is host-only (`POST /rooms/{id}/pip`). Each person must opt
  in (“Let Pip hear me”); anyone who doesn't is never transcribed and shows as “not
  heard”. The worker gate `should_transcribe` = Pip on ∧ active member ∧ consent ∧
  mic live. Audio frames fail closed 3 s after the last gate check (the room is
  re-read every 2 s). The host turning Pip on opts the host in.
- **Pipeline.** One worker job per room. Each opted-in mic gets its own Google
  Chirp 3 stream (`location=us`), so every line is attributed by identity, never
  guessed. Lines go to Firestore `rooms/{id}/lines`. Answers are a cascade (Gemini
  text with manual tool calls → Google TTS on a published “Pip” track), not Gemini
  Live: each answer then carries the whole meeting context (title, agenda, who is
  heard, board, merged summary, last 10 minutes) and every cited line keeps its
  speaker. Summaries every 5 minutes of speech are merged into `notes.summary`.
- **Board.** Pip *suggests* entries from ordinary first-person talk (“I'd love Goa”);
  only the speaker sees the offer and confirms it. “Hey Pip, record Goa as my
  preference” writes directly, as the asker, while that answer is current.
- **Dispatch.** The switch does not dispatch: the LiveKit room exists only once
  someone is in voice (dispatching earlier fails with `not_found`). Browsers in
  voice call `/agent` while Pip is on but absent, retrying every 20 s; the server
  dedupes dispatches. Pip leaves an empty call after 60 s.
- **Retention.** Lines and summaries carry `expire_at` (+30 days) for a Firestore TTL
  policy. The host can delete all notes; anyone can delete their own lines, which
  also removes Pip answers to them or citing them and marks overlapping summaries
  stale for rebuild.
- **Cost.** `usage.py` meters STT seconds, Gemini tokens (answers, summaries,
  suggestions, look-ups, research), TTS characters, Model Armor calls and voice
  minutes per room; prices come only from `PRICES_JSON` (each with a source URL),
  and unpriced units are listed, never shown as $0. STT streams run while an
  opted-in mic is unmuted (`shortcut:` no voice-activity gating; add it if STT cost
  matters). The billing export and LiveKit dashboard remain the source of truth.
- **Risks.** People sharing a physical room without headphones cause duplicate or
  misattributed lines (identical text from two speakers within 2 s is dropped).
  STT can mishear “Pip” (phrase boost on “Pip”/“Hey Pip”). Speech-borne prompt
  injection can only write the asker's own board entries; questions and answers are
  screened by Model Armor. Logs and telemetry carry counts and latencies, never
  speech. Capacity: 12 members per room; one worker instance and the project's STT
  concurrent-stream quota are not load-tested.
- **Measured on the first live runs (2026-12-12, local worker).**
  - Gemini on the `global` endpoint (the only one serving these models; regional
    endpoints return 404): 3.8 Flash took 1.3–6 s on about half of calls and ~20 s
    or a 504 on the rest. Flash-Lite (`gemini-3.5-flash-lite`) answered with tool
    calls in 0.8–3.6 s and grounded look-ups in about 3 s, and handled the
    "fifty or sixty, not decided" case by asking. Pip now defaults to Flash-Lite
    (`GEMINI_PIP_MODEL` overrides). Answer calls are also hedged: a backup request
    starts at 4 s and 8 s, the first reply wins, and every lane is metered.
  - Google TTS: Chirp 3 HD voices reject raw PCM for one-shot synthesis and need the
    voice's language (en-IN), so Pip uses LINEAR16; first audio chunk ~1.5 s.
  - Chirp 3 (en-IN, `us`): without the "Pip"/"Hey Pip" phrase boost, "Hey Pip"
    came back as "Hip Hip", so the boost stays; with synthetic speech it can bend
    nearby words (one clip's "go to Goa" became "go together"; reworded fixture).
  - Speech-to-Text quota: 211 concurrent streaming sessions per project on the US
    endpoint, about 17 full 12-person rooms at once.
  - A failed STT stream now restarts with backoff (1 s doubling to 30 s) instead of
    leaving that person unheard until they rejoin.

## 2026-12-12 — Action gateway, vendor enquiries and private check-ins

Phase 1 review asked for action-oriented agents, concrete tool schemas and
explicit member-approval gates. Decisions:

- **One gateway table, enforced in code.** `gateway.py` names each model tool and
  human action with caller, gate and effect. Only two actions have an external
  effect (`confirm_action`, `send_enquiry`); both need every frozen voter's
  approval of the exact current revision and then the owner's confirmation, and
  neither is a model tool (tested).
- **Enquiries reuse the outbox pattern, not the single calendar slot.** A separate
  `enquiries` list (last 10) with its own revision and frozen voters. Unsent
  enquiries are superseded lazily: they read as superseded whenever the approved
  proposal they came from is no longer current, so planning needs no hook.
- **Model drafts words, code owns facts.** Gemini returns subject, intro and
  questions only; the facts block is rendered from the proposal. Model or
  screening failure falls back to a template with the same facts.
- **The recipient is part of what is approved.** The owner types the vendor
  address; editing it, or anything else, clears every vote. Scraped addresses are
  never emailed. One recipient, no CC/BCC, newline-free headers, 5 sends a day.
- **Idempotent Gmail send.** Gmail takes no client ID, so the message carries a
  stable Message-ID and a `[SP-…]` reference in the subject; the worker searches
  Sent for either before sending. An ambiguous failure becomes
  `reconciliation_required`. Not yet verified against a live mailbox.
- **Vendor replies are untrusted input.** Screened as user input, stored as a
  500-character snippet, shown as plain text, never passed to a tool-calling model.
- **Private notes live in the room document.** Under `private.<uid>`, which
  `public()` never emits; a subcollection would have added reads to every SSE tick
  for no isolation gain (clients have no Firestore access). The group sees counts
  only once two members have checked in, so one person's limit is not singled out.
  Pip's room context is built from `public()` and cannot see them (tested).
- **Stale notes above.** The Phase 3 notes on `gemini_turn.py` and the old `ready`
  state describe code that has since been removed.


## 2026-12-13 — Conversational Pip, live info, ranked choices

Feedback from the first full manual run of `VOICE_CHECK_2.md`.

- **Pip now knows the date.** Every answer, look-up, research and summary prompt
  starts with today's date in `PIP_TIMEZONE` and the next six weekends, computed in
  code (`integrations.today`). Without it Pip suggested weekends that had passed.
  Probe 2026-12-13: "two good weekends in January" → 15–17 and 22–24 January 2027.
- **Google Maps grounding** sits beside Google Search in `look_up` (Gemini 3.5
  Flash-Lite on `global` supports both in one call). Measured 2.4–3.5 s. Maps sources
  must be shown next to the answer, labelled "Google Maps" unaltered, and voice
  products need a standing disclosure, so Notes shows sources under each Pip answer
  and the line "Pip's answers may include Google Maps information."
- **Travel sites by search, not APIs.** Look-ups and research prefer Thrillophilia,
  Klook and Tripadvisor pages through Google Search grounding. Tripadvisor's Content
  API forbids AI use without a signed agreement; Klook and Thrillophilia publish no
  open API.
- **No transport API.** Amadeus closed self-service API keys on 17 July 2026; IRCTC
  and redBus offer partner programmes only. Pip gives fares and journey times as web
  estimates, and both Pip's answer cards and the approved plan show search links
  (Google Flights, a trains search, redBus with the date; formats checked 2026-12-13).
  Live seats and fares need a commercial API (Duffel is self-serve) if wanted later.
- **Conversational Pip (reverses wake-word-only).** "Hey Pip" and "Pip, stop" stay as
  the fast path. Otherwise, after a 1 s pause in the talk, one Flash-Lite call
  (`turns.decide`, structured output, 2.5 s timeout, measured 1.0–1.6 s) chooses
  `answer` (someone is talking to Pip: its name anywhere, or a follow-up), `chime`
  (a wrong fact or past date, an unanswered factual question, a decision worth
  noting) or `none`. Code owns timing: lines under 3 words are skipped unless Pip
  spoke in the last 20 s; interim speech restarts the pause; at most one unasked point
  every 2 minutes; an unasked point gets no write tools, may reply PASS, and is dropped
  if someone starts talking; 4+ words of someone's interim speech stop Pip. The host
  can switch to "only after Hey Pip" (`pip.mode = "asked"`). Cost: one decision per
  pause in the talk, metered as `turns`. Risk: without headphones Pip's own voice can
  reach a mic and stop Pip mid-answer; headphones remain the rule.
  Local run: wake-word answer first audio 6.1 s (with a look-up); a no-wake-word answer
  6.4 s from the end of the line (pause + decision + answer).
- **Ranked choices.** Each person keeps up to 3 places ranked 1st–3rd (add, reorder,
  withdraw closes the gap; a 4th is refused) instead of one that each new place
  replaced. A budget may be a range; the group cap is the top of the confirmed range,
  which research, proposals, conflicts and enquiries use. Research lists first choices
  first and ranks options that match higher-ranked places first.
- **Any member edits vendor enquiry drafts**, the recipient included. This stays safe
  because any edit clears every vote and re-freezes voters, and only the host sends.
- **Notes layout.** Each Notes section folds (state kept per browser); the side column
  no longer sticks, which cut off its top cards on short windows.

## 2026-12-13 — Pip on Google ADK, with evals as the gate

- **What moved.** Pip's answer loop and the grounded research job now run on Google
  ADK 2.16.1 (`orchestrator.py`). Pip's orchestrator (`LlmAgent`) converses and
  captures information with the same five tools, reused from the existing
  `FunctionDeclaration`s and dispatched by the same `Pip.tool`, so every gate is
  unchanged (`room_api.mutate`, approvals, Model Armor at the edges). Research is an
  ADK `Workflow`: a searcher grounded in Google Search, then an extractor with the
  `list[Candidate]` schema, returning the same dict to `planning`.
- **Not a sub-agent tree.** LLM transfer to a sub-agent costs a model round trip
  per hop, too slow for voice. Slow work stays behind tools as background jobs
  (research, enquiry drafting), which also keeps planning's version check on late
  results. `turns.decide`, suggestions, summaries and enquiry drafting stay plain
  single calls: ADK would add nothing to one structured call with no tools. The
  private check-in loop also stays as it was (multi-turn history, sync handlers).
- **What ADK needed to match.** (1) Hedging: ADK does not race requests, so
  `HedgedGemini` races lanes at 2.5 s and 5 s like `integrations.hedged`, on copies
  of the request, metering each lane and cancelling losers. (2) The prompt: ADK
  appends 'You are an agent. Your internal name is "pip".' With it, "maybe fifty
  or sixty, I haven't decided" recorded a budget in 6 of 10 answers against 0 of 10
  for the old loop, so a `before_model_callback` sends the instruction as written;
  the first request is now the same as before (1029 vs 1030 prompt tokens).
  (3) ADK runs one reply's tool calls concurrently; a FIFO lock keeps writes in the
  model's order, look-ups stay parallel. (4) Span content capture defaults on, so
  `ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS=false`, and the `google_adk` logger is held
  at WARNING (its DEBUG logs carry prompts). Gain: a hushed or superseded answer is
  now cancelled instead of running on in a thread.
- **Measured, 2026-12-13, live Vertex, local machine** (`scripts/eval_pip.py`,
  26 cases x 5 runs per engine, interleaved; room tools stubbed):
  old loop 121/130 passed, p50 1488 ms, p95 2146 ms; ADK 117/130, p50 1578 ms,
  p95 2252 ms; 1.58 model lanes per answer for both. ADK framework time is 1-2 ms
  per answer and the async client 10-30 ms; the rest is endpoint noise. The pass
  gap is sampling noise: an earlier run had ADK ahead (126 vs 118), and the cases
  that move (`board_summary`, `chime_past_date`, `pref_for_someone_else`) fail on
  the first, identical request. Research (`scripts/eval_research.py`, 4 cases x 3):
  12/12 for both, 6 options, full coverage of the requested places, 4.5 vs 4.4
  sources, p50 15.4 s old vs 17.0 s ADK and p95 29.6 vs 28.4 s (runs ranged 9-47 s).
- **Weak spots found by the eval (both engines).** "Not decided" budgets are
  sometimes recorded anyway (up to 4 of 10), a request to record a choice for
  someone else is sometimes written as the asker's own, and an unasked past date is
  sometimes let pass. These predate ADK; the eval now measures any prompt fix.
- **Google Maps MCP tools.** With `MAPS_API_KEY` set, Pip also gets
  `compute_routes`, `lookup_weather` and `search_places` from Google's Maps server
  (Maps Experience agent tools, `https://mapstools.googleapis.com/mcp`, Streamable
  HTTP, `X-Goog-Api-Key`). `search_along_route` is left out (always billed as Pro).
  The tool list is cached for an hour (ADK otherwise re-lists tools on every model
  call) and the session is opened when Pip joins. They are read-only
  (`gateway.POLICY`), so unasked points get them too. Maps attribution
  (`{title, url}`) is added to the answer card, labelled "Google Maps" as Notes
  already does; the terms allow keeping grounded output in a user's chat history,
  and Vertex does not train on prompts, which the terms require. Billing: Essentials
  $7 per 1,000 calls after 10,000 a month. **Not yet measured live:** no key in this
  environment; the four `"needs": "maps"` eval cases run once one is set.

## 2026-12-13 — Latency chip and Hinglish, for the demo

- **Latency chip.** Each Pip answer card stores `first_audio_ms`: the worker-side time
  from the end of the question to Pip's first audio (the same number as the
  `pip_first_audio` log event). The card is saved when that audio starts instead of
  beside it, a few hundred milliseconds later; a hushed or failed answer is saved
  without the field. Notes shows it on the card and the Room page shows it as a
  short toast. It is a server-side measure: it excludes browser playback and
  network to the listener.
- **Hinglish stays on `en-IN`.** Spike on macOS synthetic voices (one-shot Chirp 3
  recognition, not streaming): `en-IN` returned Hinglish in Roman script and kept
  "Hey Pip"; `en-IN,hi-IN` returned Devanagari because detection picks one language
  per utterance. Roman script matches the app and the wake word, so the default is
  unchanged. `PIP_STT_LANGUAGES` with more than one code now turns language
  detection on (the plugin ignores extra languages otherwise). Pip's instructions say
  to reply in the asker's language in Roman script. Four Hinglish eval cases were
  added (`hinglish_*`): 8 of 12 on the first run, and the failing case passed 3 of 3
  on a rerun; the "not decided" budget case fails sometimes in English too. Not
  tested: real speakers, noise, streaming, or how the en-IN voice reads a Roman
  Hinglish reply.

## 2026-12-13 — Pip's weak spots: checks in code, not only in the prompt

- **Choices for someone else, undecided budgets.** Prompt rules alone let these
  through in up to 4 of 10 runs. `record_preference` now requires `person` (whose
  choice it is) and `propose_budget` requires `decided`; `pip_agent.refuse` turns
  down a choice named for anyone but the asker (their name, first name, or "me") and
  a budget marked not decided, and tells the model to ask instead. The model fills
  these fields reliably because they are extraction, not judgement.
- **Past dates while nobody asked.** The chime prompt now tells Pip to compare any
  date in the last few lines with today's date first and to offer the next weekend.
- **Measured, 2026-12-13** (`scripts/eval_pip.py`, live Vertex): `budget_undecided`,
  `hinglish_undecided`, `pref_for_someone_else` and `past_date` 40/40 after (30/30
  before for the three that existed; earlier runs failed up to 4 of 10);
  `chime_past_date` 8/10 after, 6/10 before. Full suite, 3 runs: 81/90, p50 1561 ms,
  p95 2659 ms, no valid write refused by the new checks (traced). Still open: the
  past-date chime misses 2 in 10, and with the Hinglish reply rule Pip sometimes says
  in Hindi that it will record a choice or start research without calling the tool
  (`hinglish_pref_rank`, `research_ready`).

## 2026-12-13 — Past dates found in code; replies that claim what they did not do

- **Past dates.** `integrations.past_dates` finds calendar dates in speech ("5th
  December", "Dec 5, 2026") that have passed; a date with no year counts only within
  90 days (older ones mean next year). `memory.build_context` notes it on the line,
  `turns` turns the decider's "none" into a chime when a new line has one, and a chime
  whose three newest lines carry the note is told to say the date has passed instead
  of being asked whether to speak. The prompt alone missed 2 to 8 in 10 chimes.
- **Unbacked replies.** Flash-Lite sometimes said it had noted a choice, started
  research or looked something up without calling the tool, most often in Hinglish
  ("Udaipur note kar liya hai"), up to 4 in 10 runs. `pip_agent.unbacked` spots a
  reply with no words, a first-person "done" claim (English or Hinglish) with no write
  call, or "web estimate" with no `look_up`, and runs the answer once more with the
  reply quoted back. On that retry the first model turn must call a tool
  (`tool_config` ANY, the write tools or `look_up`; `orchestrator.runner`); the usual
  gates and `refuse` still apply. Quoting alone fixed about half; requiring the call
  fixed the rest.
- **Reply language.** "Reply in the asker's language" made Pip answer English
  questions in Hinglish. Now: English, unless the asker's own words are Hindi or
  Hinglish. The eval fails a Hinglish reply to an English question.
- **Measured, 2026-12-13** (`scripts/eval_pip.py`, live Vertex): the 10 weak cases
  x 10 runs 98/100 (was 62/80 before these changes), the two Hinglish write cases
  20/20; the full suite x 3 runs 90/90, p50 1738 ms, p95 2878 ms (81/90, 1561 ms and
  2659 ms before). The extra time is the retry: the Hinglish write cases use 2.25
  model lanes per answer against 1.64 overall.

## 2026-12-13 — Google Maps MCP live, with short tool declarations

- Enabled `mapstools.googleapis.com` and created an API key restricted to it (worker
  only, Secret Manager `samepage-maps-api-key`). Live eval: the four Maps cases 12/12.
- Google's tool schemas are ~77,000 characters, which put ~34,000 prompt tokens on
  every Pip request and doubled answer time. `orchestrator.SLIM` shows the model
  short declarations and passes calls through to the MCP server unchanged: Maps
  cases p50 4.1 s to 2.2 s, prompt 35,538 to 2,520 tokens per model call. Full suite
  with Maps on: 99/102, p50 1848 ms; the three misses used the Maps forecast for
  "usually like in January" and credited Google Maps for typical-climate figures,
  so lookup_weather is now limited to now and the next ten days (weather cases 18/18).

## 2026-12-13 — Gmail sending live, OAuth app still in Testing

- Vendor enquiries send from sharmadhonor6@gmail.com (Gmail API enabled; Desktop
  OAuth client; token minted with `scripts/gmail_token.py`; secrets in Secret
  Manager for the API only).
- The OAuth app is in **Testing** with that mailbox as a test user, because publishing
  was blocked on branding during the submission crunch. **The refresh token expires
  7 days after it was minted (2026-12-20).** Before then: publish the app (Audience,
  Publish app; leave logo and links empty), re-run `python -m scripts.gmail_token`,
  then `scripts/deploy.sh setup` won't replace an existing secret version, so add one
  with `gcloud secrets versions add samepage-gmail-refresh-token --data-file=-`
  and redeploy.
