# Historical demo notes

Preserved from the pre-Phase-0 README. Run commands from the repository root.
The future-work section below is historical, not the active implementation plan.
See the root README and docs/PROGRESS.md for current scope and provider evidence.

# SamePage · first hackathon build

A two-person wedding venue room. Both people see the same decision card. A revised proposal clears both approvals; the card confirms only after both participants approve the current version.

## Run locally

Requires Python 3.11+. From this directory:

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000, create a room, and copy the invite URL into a private/incognito window or another browser profile. Join with a second name. The board works without API keys. It uses a FastAPI backend, WebSockets, and a small static browser client with no front-end build step.

### Optional: turn on human-to-human audio

Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` in the server environment (see `.env.example`). Restart, then choose **Join voice** in both browsers. Secrets stay on the server. Use headphones. If testing remotely later, put the app behind HTTPS and real authentication first; the provided invite and in-memory state are only meant for a one-machine demo. The client downloads the pinned LiveKit JS package when voice is first enabled.

## Demo rehearsal

1. Alice proposes Garden Terrace at ₹25 lakh. Alice approves it.
2. Bob says, “Actually, we need an indoor venue because of the rain,” then manually enters Orchard Hall and checks **Covered venue required**. The board resets to 0/2 approvals.
3. Both approve the new version. Both see **Confirmed by both participants**.

The form intentionally stands in for Gemini in this commit. Do not pitch this as a working AI demo yet. No audio is recorded by this app, and no invitation, booking, or payment is made. Use fake names and venues.

## Next commit: make that correction voice-native

- Run one Python agent worker as a third LiveKit participant. Use the LiveKit Google plugin for Gemini Live and set the model via configuration. First publish agent audio into the room and verify both people hear it while they can still talk if the agent disconnects.
- Use a visible **Talk to SamePage** floor for the AI input. Route one participant's identified audio track at a time. Leave human-to-human audio untouched. Don't let the Gemini model infer a speaker identity from mixed audio. Verify the handoff with two real browser clients before removing the explicit floor.
- Give the model one tool: propose a venue with `venue`, `budget`, and `covered`. Implement it on the server using the current room and trusted participant ID. Capture the current proposal version when the AI turn starts and reject stale writes. The model never gets an approval or booking tool. Leave approvals with the users' buttons.
- Play the agent's response, interrupt with “Actually, it has to be indoors,” and confirm buffered agent speech stops. Show the revised card and require fresh approvals. Measure the time from interruption to audio stop and from correction to board update.
- Use a small local fixture of fictional venues for this demo. Add one read-only shared Drive source only after the interruption path is reliable. Model Armor is a later boundary for screening transcript/tool payload text before saving or sharing. It does not make a raw group voice stream private. Skip Memory Bank, ADK, Calendar and Gmail until the core flow works.

References: [LiveKit's Gemini Live integration](https://docs.livekit.io/agents/models/realtime/gemini/), [Gemini Live API and interruptions](https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/models/live-api), [Model Armor integrations](https://docs.cloud.google.com/model-armor/integrations).

## Verification

```sh
pip install pytest httpx
python -m pytest -q
```

For the board smoke test, start uvicorn on port 8769 or set `SAMEPAGE_URL`. Install Playwright and Chromium, then run `python tests/browser_smoke.py`. If Chromium is already installed separately, set `CHROMIUM` to its executable path. Only in-memory single-worker use is supported. Restarting drops rooms and browser session tokens. A participant slot stays reserved after disconnect. Refresh and rejoin in the same tab, or create a new room.
