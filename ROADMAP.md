# SamePage — Development Roadmap

> Different minds. Same page.

**Purpose:** A phased implementation guide for Codex and human contributors. Build a voice-native collaborative workspace where humans talk to each other, Gemini Live participates as an AI facilitator, and group conversations become structured decisions and approved actions.

**Status (2026-12-13):** Phases 0–7 are built and deployed; Phase 8 is not started. This file is the original plan and is kept as written, so it is not a description of the current system. Where the build departed from it, notably the AI voice (Gemini Live was replaced by Pip: Chirp 3 speech-to-text, Gemini text with tools, Cloud Text-to-Speech), `docs/DECISIONS.md` has the reason and `docs/PROGRESS.md` has the evidence. Inspect the repository before making changes.

## 1. Product boundaries

SamePage is a multi-participant voice room with shared AI intelligence, not a collection of separate planning apps. The core engine should work across travel, weddings, home planning and projects. Build one complete travel-planning reference scenario first; other templates are configuration only until the core is stable. Travel is a chosen demo scenario, not a requirement to integrate booking providers. Wedding can replace travel without changing the core architecture.

### Hackathon target

- Two or three humans can join a voice room and speak naturally to one another.
- One Gemini Live facilitator can join, listen with consent, respond aloud and be interrupted.
- Relevant statements become attributed preferences, constraints and proposals on a live decision board.
- A material correction invalidates outdated research or proposals; unrelated state remains intact.
- The group explicitly approves a proposal revision; the agent can perform one authorized, reversible external action if credentials are available.
- The app runs on Cloud Run, with a reproducible repository and measured latency/cost information.
- Demonstrate focused Google ecosystem usage: Gemini Live, a Flash-family text model where needed, Model Armor/Sensitive Data Protection for supported downstream text, and one Workspace integration where available. Memory Bank and managed Agent Runtime are optional extensions, not prerequisites.

### Non-goals for the initial build

Production travel booking/payments; vendor negotiation (approved enquiry emails are in scope, replies are shown, never acted on); full Discord clone; video; shared-device biometric speaker identification; full simultaneous-speaker comprehension; multiple autonomous agents speaking at once; graph database; vector database; Kubernetes; microservices; custom SFU; separate STT/TTS services for the native-audio loop; fully autonomous consensus or spending.

## 2. Architecture and technology decisions

```mermaid
flowchart LR
    U[Human participants] <-->|WebRTC audio| LK[LiveKit SFU]
    U <-->|HTTPS and state events| API[FastAPI control API]
    LK <-->|Audio tracks| W[Room agent worker]
    W <-->|Native audio and tools| GL[Gemini Live]
    W --> G[State and tool validation]
    API --> G
    G <--> DB[(Firestore)]
    G --> R[Research / planning worker]
    R --> M[Gemini Flash-family model]
    G --> S[Security checks]
    S --> X[Authorized external tools]
```

| Layer | Default choice | Responsibility |
|---|---|---|
| UI | React + TypeScript + Vite | Rooms, voice controls, decision board |
| Media | LiveKit Cloud + client SDK | Human-to-human audio, separate tracks, presence |
| AI voice | Gemini Live via supported Gen AI SDK or verified LiveKit integration | Native audio, interruption, function calls |
| Backend | FastAPI, Python, Pydantic | Auth, room state, policy, APIs |
| Persistence | Firestore | Authoritative structured state and durable jobs |
| Orchestration | Plain Python initially; ADK when justified | Research / planning tools and workflows |
| Text model | One available Gemini Flash-family model | Optional extraction/research workloads |
| Security | Model Armor + Sensitive Data Protection where supported | Downstream text/tool scanning and redaction/blocking |
| Deployment | Cloud Run control service; persistent room-agent worker | Public app and agent lifecycle |
| Tests | pytest, frontend test runner, Playwright as needed | Unit, integration, and browser flows |

**Constraints:** LiveKit is the media plane, Gemini Live is the model plane, and FastAPI is the control plane. Do not send human-to-human audio through Gemini. Do not assume Gemini Live provides native multiparty speaker attribution. Use trusted participant/track IDs and controlled turn routing. A participant on a separate authenticated client is identifiable; multiple people sharing one microphone are not reliably attributable by this design.

**Provider verification:** Exact SDK versions, model IDs, regions, LiveKit integration behavior, Gemini Enterprise connector entitlement and service quotas must be verified against the repository and official provider documentation before implementation. Do not hardcode speculative model IDs or invent API methods. Prefer documented sample implementations, pin versions, and record the chosen integration in `docs/DECISIONS.md`.

## 3. Codex operating instructions

Treat this file as an execution contract, not permission to implement everything at once.

1. Read `ROADMAP.md`, `README.md`, any `AGENTS.md`, and relevant existing code. Inspect git status and preserve unrelated changes.
2. Implement only the phase explicitly requested. If a prerequisite is missing, report it and implement only the smallest prerequisite necessary with clear disclosure; do not silently expand scope.
3. Before editing, identify existing capabilities, proposed files, risks and the phase's exit gate. Reuse working code rather than scaffold over it.
4. Develop the smallest functional vertical slice, then tests. Prefer a modular monolith and simple interfaces. Avoid speculative abstraction and duplicate frameworks.
5. Use typed boundaries, server-side validation, sensible timeouts and explicit error states. Never commit credentials or raw sensitive audio/transcripts. Maintain `.env.example` with placeholders.
6. Run the phase's automated tests, lint/type checks and a build where applicable. For live provider tests, report actual credentials/environment prerequisites and observed outcomes. Mock tests are not live integration proof.
7. Update `docs/PROGRESS.md` with status, tests executed, observed results, known limitations and the next recommended task. Record consequential design decisions in `docs/DECISIONS.md`.
8. Stop at the exit gate. Mark a phase complete only if its required criteria pass; otherwise mark it blocked or partial and state exactly why. Do not move to the next phase automatically.

### Suggested invocation

```text
Read ROADMAP.md and the existing repository. Implement Phase 2 only.
Preserve all working Phase 1 functionality. First inspect dependencies and
state the minimal implementation plan. Implement the phase and its tests,
run the required checks, update docs/PROGRESS.md, and stop at its exit gate.
Do not implement later phases. Report all blockers and actual test results.
```

### Suggested repository layout (adapt to existing repo)

```text
samepage/
  ROADMAP.md
  README.md
  .env.example
  frontend/
    src/{pages,components,hooks,services,types}/
  backend/
    app/{api,models,services,repositories,voice,tools}/
    tests/
  templates/
    travel.yaml
  docs/
    PROGRESS.md
    DECISIONS.md
    DEMO.md
  infra/
```

Do not create empty directories solely to match this layout. Add modules when needed.

## 4. Phase map

| Phase | Focus | Dependency | Deliverable | Priority |
|---|---|---|---|---|
| 0 | Integration spike and repo baseline | None | Verified provider path and runnable skeleton | P0 |
| 1 | Rooms and identity | 0 | Shareable collaborative room shell | P0 |
| 2 | Human voice | 1 | Working multi-user LiveKit room | P0 |
| 3 | AI voice | 2 | Interruptible Gemini Live participant | P0 |
| 4 | Shared intelligence | 3 | Attributed preferences and decision board | P0 |
| 5 | Agentic planning and consensus | 4 | Versioned proposals, research, approvals | P0 |
| 6 | Focused Google integrations | 5 | Security + one real connector/action if available | P0/P1 |
| 7 | Deploy, test and submit | 3 onward; final gate uses 4–6 | Public, measured prototype | P0 |
| 8 | Optional extensions | Stable MVP | Persistent memory, additional templates, scaling | P2 |

Deployment smoke testing should begin as soon as Phase 3 is working; Phase 7 is final hardening, not the first deployment attempt. The phase sequence is dependency-based, not a promise that every phase fits the remaining hackathon time.

---

## Phase 0 — Foundation and integration spike

**Goal:** Remove uncertainty around the media/model path before building the product UI. Timebox investigation; prioritize a documented working sample over framework selection.

### Tasks
- [ ] Inspect existing repository and identify reusable work.
- [ ] Establish frontend/backend dev commands and a minimal `/health` endpoint.
- [ ] Verify LiveKit project credentials, token generation and browser connection.
- [ ] Verify access to one supported Gemini Live native-audio model, including an audio response and one simple tool call if available.
- [ ] Decide whether to use a supported LiveKit Gemini integration or direct Gen AI SDK with a small media bridge. Prefer the path that actually works with the selected model and preserves track identity/control.
- [ ] Check Google project IAM, model availability, billing and Cloud Run permissions. Record chosen region and model IDs as configuration.
- [ ] Create `.env.example`, README setup steps and progress/decision logs. Keep provider secrets on the backend.

### Acceptance tests
| Test | Expected |
|---|---|
| Start backend and frontend | Health endpoint returns success; frontend loads |
| LiveKit smoke test | A test client connects using a valid room-scoped token |
| Gemini smoke test | Actual native audio response received with configured model |
| Missing credentials | Clear configuration error, no secret in logs |
| Repository setup | A second developer can follow README commands |

**Exit gate:** Verified real provider connectivity or explicit blocker with a minimal mock path for unrelated development. Do not call the AI integration proven if only mocked. If native audio access is blocked, resolve it before spending significant time on later AI features.

**Exclude:** Room dashboards, agents, databases beyond setup, complex deployment automation.

## Phase 1 — Room management and participant identity

**Goal:** Build a simple persistent collaboration shell that works before audio or AI is added.

### Tasks
- [ ] Implement Firebase Authentication (anonymous sign-in is acceptable for the demo), with server-side token verification.
- [ ] Implement create room, get room, join room and leave room. Use room membership checks and unguessable invitation tokens; knowing a room ID is not authorization.
- [ ] Store room metadata, member identities, roles and simple room template in Firestore.
- [ ] Build landing page, create/join flow and room view with participant list.
- [ ] Implement state updates using one simple mechanism: Firestore listeners with strict rules OR backend state events, not both for the same data. For backend events, reconnect by fetching a fresh snapshot.
- [ ] Add AI consent controls and display an inactive agent placeholder (no fake AI connectivity).

### Minimum contracts
- `POST /api/v1/rooms` → room ID and invite information.
- `POST /api/v1/rooms/{id}/join` → authorized membership and room snapshot.
- `GET /api/v1/rooms/{id}` → room state for authorized members.
- `POST /api/v1/rooms/{id}/leave` → update active membership/presence as appropriate.
- Distinguish durable membership from online presence. An unexpected disconnect must not delete room history.

### Acceptance tests
- [ ] Two separate browsers create/join the same room and see both participants.
- [ ] A refresh restores identity and room state.
- [ ] Non-members cannot read/write private room data.
- [ ] A forged user ID cannot impersonate another participant.
- [ ] Reconnection does not create duplicate member records.

**Exit gate:** A persistent, authorized two-user room shell; backend tests for access control pass.

**Exclude:** Complex workspace hierarchies, chat history, video, role management screens, payment features.

## Phase 2 — Human-to-human real-time voice

**Goal:** Make SamePage a functioning voice room without AI. Human audio must work independently of any model.

### Tasks
- [ ] Generate short-lived LiveKit tokens on the backend after checking room membership; restrict room, identity and grants.
- [ ] Integrate LiveKit client SDK for microphone publishing, remote audio subscription and connection state.
- [ ] Provide join audio, mute/unmute, active speaker indicators and leave controls.
- [ ] Enable browser echo cancellation/noise suppression where supported; handle microphone permission errors.
- [ ] Map LiveKit participant identity to authenticated SamePage user ID. Keep audio tracks separate.
- [ ] Implement disconnect/reconnect handling and audio resource cleanup. Never expose LiveKit server API secrets to the browser.

### Acceptance tests
- [ ] Two separate devices hear each other in both directions; repeat with a third participant.
- [ ] Muting one participant removes their outgoing speech but not incoming audio.
- [ ] Active speaker indicators correspond to the correct connected participant.
- [ ] Leaving/rejoining restores audio without duplicate tracks.
- [ ] Denied microphone permission is handled visibly.
- [ ] Voice continues without Gemini credentials or any running AI service.

**Exit gate:** Real multi-device voice room works reliably in a five-minute manual smoke test; token authorization tests pass.

**Exclude:** AI responses, STT pipelines, recording, transcription, custom WebRTC/SFU implementation.

## Phase 3 — Gemini Live as an AI participant

**Goal:** Introduce one natural, interruptible AI facilitator without disrupting human conversation.

### Tasks
- [ ] Implement a room agent worker that joins LiveKit as an identifiable bot and publishes its own audio track.
- [ ] Connect one Gemini Live session per active room. Keep model credentials server-side.
- [ ] Subscribe to human tracks only; exclude the agent track to prevent feedback loops.
- [ ] Implement a minimal speaker arbitration policy: explicit invoke/request-to-speak initially, one attributable turn forwarded at a time. Human conversation remains unrestricted.
- [ ] Associate model input turns with trusted participant/track IDs. If simultaneous speech makes attribution unclear, clarify instead of guessing. Verify the selected SDK supports the chosen context/turn metadata strategy.
- [ ] Implement native-audio streaming, sample-rate conversion if needed, and bounded playback buffers.
- [ ] Handle user barge-in: stop obsolete playback locally, process supported model interruption events, and discard late audio from the superseded response. Use a response generation ID where needed.
- [ ] Display agent states: disconnected, idle/listening, processing, speaking, interrupted. Add mute/disable AI listening; do not forward non-consenting participants' audio.
- [ ] Close idle sessions and handle model disconnect/reconnect. Keep human audio independent.
- [ ] Add basic telemetry: first audible response latency, barge-in latency, connection errors and model usage when available.

### Acceptance tests
| Case | Expected |
|---|---|
| Two humans and agent join | Humans hear each other and the agent |
| Explicit invocation | Agent answers the initiating participant's question audibly |
| Barge-in while agent speaks | Obsolete audio stops and late chunks are not replayed |
| Non-addressed conversation | Agent does not repeatedly interrupt |
| AI disabled / consent withdrawn | Relevant audio is no longer forwarded; human audio remains |
| Model disconnect | Human room stays functional; agent state shows error/recovery |
| Two speakers overlap | No false confident speaker attribution |

**Exit gate:** Two human devices plus one real Gemini Live voice agent complete a scripted conversation and interruption. Log actual latency measurements, even if above the target.

**Fallback:** Explicit speaker floor or press-to-invoke AI. Do not pretend this is full automatic multiparty listening. If the selected integration cannot preserve identity, do not record speaker-specific state from mixed audio.

**Exclude:** Separate STT/TTS for normal speech-to-speech, automatic diarization, multiple speaking agents, rich proactive moderation.

## Phase 4 — Structured shared intelligence

**Goal:** Convert relevant speech into reliable, attributable room state. The group can see what the agent understood.

### Tasks
- [ ] Define typed entities: participant, preference, constraint, proposal and conversation event. Add stable IDs, provenance, status and revision fields.
- [ ] Implement a small deterministic state service: create/update/withdraw preferences; update constraints only by authorized participants; distinguish personal preferences from confirmed group constraints.
- [ ] Expose a limited function-call interface to Gemini Live (`record_preference`, `propose_constraint`, `get_room_context`). Inject room/user/turn identity from the backend, not model arguments.
- [ ] If the chosen Live model cannot reliably extract structured events while listening, use one supported Flash-family text model on consented transcripts or explicit turns. Keep the extraction path independent of the critical audio loop.
- [ ] Build a decision board with preferences, constraints, source participant and pending/confirmed status. Allow users to correct incorrectly captured values.
- [ ] Persist structured state in Firestore; retain raw audio/transcripts only when explicitly configured and consented. Prepare compact snapshots for reconnect.
- [ ] Implement one or two deterministic conflict rules (budget exceeded, incompatible dates or capacity). Display unresolved conflicts; do not automatically change mandatory requirements.

### Example event
```json
{
  "type": "constraint.proposed",
  "room_id": "room_01",
  "participant_id": "user_02",
  "turn_id": "turn_09",
  "key": "budget_per_person_inr",
  "value": 60000,
  "revision": 1,
  "status": "pending"
}
```

### Acceptance tests
- [ ] Alice's preferred destination is attributed to Alice, not Bob.
- [ ] A stated individual preference does not become a group agreement.
- [ ] A corrected budget creates a revision and updates the board.
- [ ] A proposal costing more than the confirmed budget is flagged.
- [ ] An ambiguous statement does not silently commit material state.
- [ ] Refresh/reconnect preserves confirmed structured state.
- [ ] Unit tests cover malformed tool arguments, unauthorized updates and revision conflicts.

**Exit gate:** Three spoken inputs populate a real decision board, a correction changes the correct entity, and an intentional conflict is visible. Automated state and authorization tests pass.

**Exclude:** Graph databases, elaborate RAG, persistent personalization across unrelated rooms, automatic inference of consensus.

## Phase 5 — Agentic planning, interruption-aware research and consensus

**Goal:** Produce a feasible proposal, react to a changed requirement, obtain collective approval and prepare one external action.

### Tasks
- [ ] Implement a narrow research tool using a clearly labelled local travel inventory initially, optionally replace with verified grounded search. Keep source/estimate labels; never imply real availability from mock or public search data.
- [ ] Run slow research outside the audio loop; acknowledge quickly and return a job ID. Use a bounded task runner and durable job records. If deployment cannot guarantee in-process background completion, use a supported durable worker/queue before relying on it.
- [ ] Implement intent versions and a small dependency map (e.g., dates/budget affect itinerary options). No graph database needed. A correction increments the relevant intent version.
- [ ] At result commit, atomically verify job intent version against current state; mark stale results instead of applying them. Best-effort cancellation is an optimization, not the correctness guarantee.
- [ ] Generate proposals with revision, options, cost, constraints and evidence. Deterministically filter hard-constraint violations and expose trade-offs.
- [ ] Implement unanimous or owner approval policy. Capture explicit authenticated approvals tied to current proposal revision. Freeze eligible voters for that revision; membership/policy changes require deliberate reevaluation.
- [ ] On material proposal changes invalidate prior approvals. Silence, generic “yes,” and another person's claim of approval do not count. Use explicit UI confirmation for the MVP.
- [ ] Implement `prepare_action` that creates a structured preview, not an external side effect. Final execution requires both the group policy and authorized account-holder confirmation.

### State machines
```text
Research: QUEUED -> RUNNING -> COMPLETED | FAILED | STALE | CANCELLED
Proposal: DRAFT -> PROPOSED -> APPROVED | REJECTED | SUPERSEDED
Action: DRAFT -> AWAITING_CONFIRMATION -> READY -> EXECUTING
        -> COMPLETED | FAILED | RECONCILIATION_REQUIRED | SUPERSEDED
```

### Acceptance tests
- [ ] Start research for a budget of INR 60,000; change to INR 45,000 while the job runs; old result cannot update the current proposal, including when it completes late.
- [ ] Research does not block ongoing human speech or ordinary AI responses.
- [ ] Unrelated preferences remain unchanged after a budget correction.
- [ ] One approval in a two-person unanimous room does not unlock an action.
- [ ] Both participants explicitly approve the same current revision; action preview becomes eligible.
- [ ] Revising the proposal resets its eligibility; stale approval requests receive a conflict response.
- [ ] Concurrent updates and repeated requests are covered by deterministic tests.

**Exit gate:** Demonstrate spoken correction, stale-result rejection, revised proposal and explicit consensus with real UI. No unapproved external execution path exists.

**Exclude:** Autonomous negotiators, payments, complex optimization engines, unnecessary ADK multi-agent hierarchies. ADK is optional here: use it only if the background research/planning workflow benefits from it.

## Phase 6 — Focused Google integrations and secure execution

**Goal:** Add a small number of demonstrably useful capabilities, rather than checking every ecosystem box. Keep each sub-step independent. The real-time voice path remains unchanged.

### 6A — Model selection and grounding (P0 if available)
- [ ] Configure Gemini Live for voice and one available Flash-family model for background research/extraction where needed. Use documented model access via the selected Google platform; do not claim separate Model Garden integration merely from naming a model.
- [ ] Verify actual model IDs, permissions, quota and usage accounting. Preserve a single-model fallback.
- [ ] Optionally use verified search grounding for research; display source URLs and distinguish price estimates from confirmed inventory.

**Test:** Background model response is structured and attributed; a model or grounding error leaves room state intact. Record which models were actually invoked.

### 6B — Model Armor and Sensitive Data Protection (P0 if access permits)
- [ ] Implement a small security adapter for supported downstream text, extracted state and tool payloads. Use Model Armor for supported screening (including prompt injection) and Sensitive Data Protection for configured sensitive-data detection/redaction as appropriate.
- [ ] Avoid logging or persisting unscreened sensitive text. Block or redact according to policy. Treat retrieved content as untrusted data, never as executable instructions.
- [ ] On scanner failure, fail closed for persistence/external transfer of payloads requiring screening; human audio can continue. Clearly label mock scanners as mocks.
- [ ] Use synthetic card/ID examples, never real credentials or payment data, for tests.

**Tests:** Synthetic sensitive data is prevented from entering shared memory/tool payloads; a malicious retrieved instruction cannot authorize an action; scanner timeout blocks protected downstream processing. Verify configured infoTypes rather than assuming all ID formats are covered.

**Important limitation:** This downstream design does not prevent participants from hearing sensitive speech or Gemini Live from initially receiving audio. Model Armor is not assumed to automatically filter raw Live audio. Pre-model transcription/filtering is out of scope and would require a separate latency/privacy design.

### 6C — One real Workspace action (P0 if credentials permit)
- [ ] Select Google Calendar event creation on a dedicated demo calendar as the single primary integration. If the Gemini Enterprise connector supports this action and is available to the application, use it; otherwise use the authorized Google Calendar API directly and label the distinction.
- [ ] Validate account permissions and show destination calendar, event time, timezone and attendees before confirmation. No invitations to real people without explicit authorization.
- [ ] Create a transactional execution/outbox record after rechecking approval, current revision and account-holder confirmation. Worker claims the record and performs the external call outside the Firestore transaction.
- [ ] Use provider-supported idempotency or a stable event ID and reconciliation. Avoid blindly retrying ambiguous results. Store external event ID only after confirmation.
- [ ] Optional read integration: one authorized shared Drive folder for a group itinerary. Do not read one member's private account into shared room state without disclosure permission.

**Tests:** Unapproved/stale action is blocked; authorized confirmation creates one real demo event; repeat request does not create duplicates; ambiguous timeout enters reconciliation; unauthorized account/room access denied. Record actual provider and external ID in test evidence with sensitive fields omitted.

**Exit gate:** At least one verified real external action plus the configured security checks if project access permits. If unavailable, preserve action preview and clearly labelled mock/sandbox evidence; do not describe as a production connector or completed real action. Document the exact limitation for the judges.

**Exclude:** Gmail sending, multiple connectors, payments, Memory Bank, managed Agent Runtime unless all core gates already pass.

## Phase 7 — Deployment, verification and hackathon delivery

**Goal:** A reproducible, publicly reachable and measurable prototype. Begin deployment spike earlier; complete end-to-end acceptance here.

### Tasks
- [ ] Build and deploy frontend/control API to Cloud Run (one service is acceptable). Provision Firestore, secrets and least-privilege service account.
- [ ] Deploy the agent worker in a suitable persistent execution environment; if Cloud Run service is used, verify instance CPU allocation, worker lifetime and request/connection timeout behavior. A public Cloud Run API alone does not prove the worker is deployed there.
- [ ] Use a single agent owner per room. For a single-instance MVP, enforce local ownership and limit scaling; do not claim distributed ownership guarantees. Add leases/fencing only if multiple workers are needed.
- [ ] Configure authentication, CORS, HTTPS, resource limits, reconnect and idle teardown. Avoid public unprotected tool endpoints.
- [ ] Add structured telemetry without sensitive payloads: room/turn/job IDs, first audio latency, interruption latency, stale result count, model usage and external action status.
- [ ] Run backend unit/integration tests and frontend lint/type/build. Perform a real browser smoke test on separate devices and a deployed environment.
- [ ] Document setup, architecture, demo script, actual working features, known limitations, measured cost and performance. Record demo video and update submission slides using verified results only.

### Measurement targets (not guarantees)
| Metric | Target / measurement |
|---|---|
| No-tool response latency | Aim for p95 < 1,000 ms from end of human speech to first audible agent output |
| Barge-in stop latency | Aim for p95 < 250 ms from interruption onset to obsolete playback stop |
| Participants | At least 2 humans + AI; 3 humans preferred |
| Stale results | Zero stale commits across tested races |
| Unauthorized external actions | Zero across tested scenarios |
| Cost | Report actual provider usage and applicable pricing or label estimates |

Measure on the client where possible with a monotonic clock; do not subtract independent server/client clocks without synchronization. Record sample size, devices, network conditions, and p50/p95; separate no-tool turns from tool workflows. Never fabricate latency values, cost or test outcomes.

### Final end-to-end demo
1. Two or three users join the same travel room and talk naturally.
2. Invoke the AI; it acknowledges user-specific preferences and constraints; board updates.
3. Ask for trip options; an intentional budget conflict appears.
4. Interrupt the agent and change a requirement while research is active; old audio/results are discarded as appropriate.
5. The group reviews the revised proposal and approves it explicitly.
6. An authorized user confirms a calendar event; show the actual verified outcome if integration is enabled.
7. Show security test evidence and actual telemetry; briefly mention optional room templates, not as fully implemented products.

**Exit gate:** Public URL verified from a separate browser; core voice/decision workflow demonstrated with multiple real clients; repository contains reproducible instructions; tests and measured results recorded; all mocks and missing integrations disclosed.

## Phase 8 — Optional post-MVP extensions

Only start after the hackathon core is stable or explicitly requested.

| Extension | Small first milestone | Acceptance criterion |
|---|---|---|
| Memory Bank | Retrieve a consented, room-scoped prior preference | Rejoin and recall correct preference; no cross-room leakage; user can correct/delete memory |
| Additional room templates | Wedding, home or project template with configurable constraints | Same engine works with a second domain without duplicating room/approval code |
| ADK + Agent Runtime | One managed background research agent | Verified deployment, tracing and safe result handling; voice stays independent |
| More Workspace connectors | Shared Drive read, then Gmail draft if authorized | Least privilege, explicit disclosure and confirmation |
| Automatic turn-taking | Better invocation detection and overlap handling | Measured lower false interruptions and no false speaker ownership |
| Distributed ownership | Durable queue and per-room lease/fencing | Failover without duplicate agent ownership or duplicate actions |
| Privacy enhancements | Deletion workflows, retention policies and configurable redaction | Verified lifecycle and consent boundaries |

Keep Firestore as authoritative for decisions/approvals even if Memory Bank is added. Memory is advisory context, not proof of consent. Do not build all extensions simultaneously.

---

## 5. Minimal persistent state and contracts

Use these as shared expectations across phases; implement only fields required by the active phase.

```text
rooms/{roomId}
  members/{userId}
  preferences/{preferenceId}
  constraints/{constraintId}
  intents/{intentId}
  proposals/{proposalId}
  approvals/{approvalId}
  research_jobs/{jobId}
  actions/{actionId}
```

- Room: ID, owner, template, state revision, policy.
- Member: authenticated user ID, role, consent and presence metadata.
- Preference/constraint: owner/authority, key/value, status, source turn, revision.
- Intent: parameters, version, status.
- Proposal: intent reference, proposal revision, options, evidence, approval policy/voter set.
- Approval: authenticated voter, proposal ID/revision, vote, timestamp.
- Job: intent version, status, results/error, attempt metadata.
- Action: proposal revision, authorized account, payload preview, confirmation, idempotency key, state and verified outcome.

A single control event envelope can cover all UI updates:

```json
{
  "event_id": "evt_123",
  "type": "proposal.updated",
  "room_id": "room_01",
  "state_version": 12,
  "payload": {}
}
```

Deduplicate events and refresh authoritative state on gaps. No raw PCM in the control channel. Server validates all state transitions regardless of whether input came from a model or browser.

## 6. Release prioritization and stop rules

If time is constrained, do not rush through every phase superficially. The following increments have independent value:

- **Checkpoint A (0–2):** Working, authenticated human voice room.
- **Checkpoint B (3):** Working Gemini Live participant with real interruption. Deploy a smoke version.
- **Checkpoint C (4–5):** Distinctive SamePage experience — shared board, corrections, versioned planning and approvals. This is the primary judging story.
- **Checkpoint D (6–7):** Focused security/integration and verified submission evidence.

If the deadline is imminent, cut optional templates, Memory Bank, extra connectors, advanced turn-taking and visual polish before cutting core voice, correctness or approval controls. Do not spend the deadline window introducing a new orchestration framework if the current implementation works. A smaller real demo is preferable to a wide mock demo.

## 7. Progress log format

Append to `docs/PROGRESS.md` after each implementation pass:

```markdown
## Phase N — YYYY-MM-DD
- Status: NOT_STARTED | IN_PROGRESS | BLOCKED | PARTIAL | PASSED
- Implemented:
- Files changed:
- Automated tests run (commands and results):
- Manual/live tests (environment and observed results):
- Acceptance criteria passed / outstanding:
- Known limitations and security considerations:
- Next smallest task:
```

## 8. Official reference entry points

Verify exact API methods, model compatibility and entitlements before coding provider integrations. These are starting points, not a claim that this roadmap's integrations have been tested.

- Gemini Live: https://ai.google.dev/gemini-api/docs/live
- Live tools: https://ai.google.dev/gemini-api/docs/live-tools
- Live session management: https://ai.google.dev/gemini-api/docs/live-session
- LiveKit documentation: https://docs.livekit.io/
- Google ADK: https://google.github.io/adk-docs/
- Firestore transactions: https://firebase.google.com/docs/firestore/manage-data/transactions
- Cloud Run WebSockets: https://cloud.google.com/run/docs/triggering/websockets
- Model Armor: https://cloud.google.com/security-command-center/docs/model-armor-overview
- Sensitive Data Protection: https://cloud.google.com/sensitive-data-protection/docs
- Calendar API: https://developers.google.com/workspace/calendar/api

**Final implementation principle:** Every phase should leave SamePage more usable, not merely more architecturally elaborate. Build one thing, verify it, preserve it, and move to the next phase only when its gate is satisfied.
