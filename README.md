# SamePage

**Group trip planning, decided out loud.**

Planning a trip with friends usually means a group chat full of scattered
opinions, budgets no one states plainly and decisions nobody wrote down.
SamePage puts everyone in one shared room. The group talks over live voice, and
**Pip**, the room's AI, listens to those who opt in. Pip answers questions, steps
in when it can help, and turns what people say into a shared decision board. From
there the group moves to a researched, unanimously approved plan.

**Live demo:** https://samepage-352001352273.us-central1.run.app

---

## What it does

| | |
|---|---|
| **Shared rooms** | Private invitation links, anonymous sign-in, live presence and group voice. Nothing to install, on desktop or phone. |
| **Pip, a voice participant** | Talk to Pip by name anywhere in a sentence, or just follow up on its last answer. Pip stays quiet while people talk to each other, adds a point when something is wrong or unanswered, and stops when someone talks over it. |
| **Live, grounded answers** | Pip knows today's date and the upcoming weekends, and looks things up with Google Search and Google Maps grounding. It cites its sources and adds flight, train and bus search links. |
| **Decision board** | Each person ranks up to three places and suggests a budget or a budget range, by voice or by hand. The host confirms the group budget. |
| **Research and approval** | Pip researches packages that fit the budget, favouring everyone's first choices. The group approves a proposal unanimously, and it goes on a shared calendar. |
| **Private check-ins** | Each member can tell Pip their limits in private. The group only ever sees anonymous totals. |
| **Vendor enquiries** | Pip drafts an enquiry email, any member can refine it, everyone approves the exact text and the host sends it. |
| **Notes** | Transcript, Pip's answers with their sources, and a meeting summary. Deleted automatically after 30 days. |

## Built on Google Cloud

| Layer | Technology |
|---|---|
| Web app | React, TypeScript, Vite |
| API and hosting | FastAPI on **Cloud Run** (a service for the app and API, a worker pool for the voice agent) |
| Identity and data | **Firebase** anonymous authentication, **Firestore** (transactional room state) |
| Voice | LiveKit (real-time audio), **Chirp 3 Speech-to-Text**, **Cloud Text-to-Speech** |
| Intelligence | **Gemini on Vertex AI**: Pip's answers and tool use, turn-taking decisions, research grounded in **Google Search** and **Google Maps** |
| Agents | **Google ADK**: Pip's orchestrator agent and the background research workflow; optional **Google Maps MCP** tools (routes, weather, places) |
| Safety | **Model Armor** screening of board text, research results and outgoing payloads |
| Actions | **Google Calendar** (one dedicated calendar), **Gmail** (vendor enquiries) |

## Designed for trust

- **Consent first.** Pip transcribes only the people who opt in. Audio is never recorded.
- **People decide, AI assists.** Pip can write only for the person speaking. It
  cannot vote, approve or send anything. Every action with an outside effect needs
  the host and every member's approval.
- **Approvals stay honest.** Any edit to a proposal or email clears all approvals.
  Results from out-of-date research are rejected.
- **Least privilege.** Each service has its own account with only the roles it
  needs. Secrets live in Secret Manager, and there are no key files.
- **Private by design.** Logs and telemetry record IDs and timings, never what was said.

## Using SamePage

1. **Create a room** and share the invitation link. Everyone joins voice, using headphones.
2. **Turn Pip on.** The host taps Pip; each person chooses whether Pip may hear them.
3. **Talk it through.** Ask Pip anything ("what do you think, Pip, is January too
   hot for Goa?") and rank your places and budget on the board.
4. **Plan.** Run research, approve a proposal together, add it to the calendar and
   draft vendor enquiries.
5. **Review.** Notes keeps the transcript, Pip's sourced answers and a summary.

A scenario-by-scenario walkthrough is in [docs/VOICE_CHECK_2.md](docs/VOICE_CHECK_2.md).

## Deploying

You need a Google Cloud project with billing, a Firebase web app with anonymous
sign-in, and a LiveKit Cloud project.

```sh
cp .env.example .env                              # project, LiveKit and Calendar settings
cp frontend/.env.example frontend/.env.local      # public Firebase web config
scripts/deploy.sh setup      # one time: APIs, service accounts, roles, secrets
scripts/deploy.sh build      # build the image with Cloud Build
scripts/deploy.sh deploy     # deploy the web service and the voice worker
scripts/deploy.sh worker-on  # start Pip before a session (worker-off afterwards)
```

## Documentation

- [Development and operations](docs/DEVELOPMENT.md): local setup, integrations, tests and limitations
- [Design decisions](docs/DECISIONS.md): the reasoning and measurements behind each choice
- [Demo script](docs/DEMO.md): the narrated walkthrough, scene by scene
- [Roadmap](ROADMAP.md): how the project was built, phase by phase

## Credits

The Room whiteboard uses Grug Hand. Uses HandDrawnFont by Jip van der Velde and Michel Elings — https://handdrawn.software (Apache 2.0 + Commons Clause; full licence in `frontend/public/fonts/GrugHand-LICENSE.txt`).
