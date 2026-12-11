# Phase 2 real-device voice acceptance

Status: **Ready to run — shared HTTPS instance deployed (Phase 7, 2026-12-11).**
No human hearing or separate-device result has been recorded yet.
Automated synthetic audio is separate evidence, not a substitute for this check.
On 2026-12-05, the real Firebase/LiveKit browser suite passed locally, including
60 audio-energy checks over 301 seconds, three clients, mute/speaker checks,
signaling reconnect and leave/rejoin cleanup. On 2026-12-11 the same suite passed
against the deployed instance (5 passed, 1 local-only planning test skipped).

## Setup

**Shared app URL: https://samepage-352001352273.us-central1.run.app**

The app and its authenticated API are served together from one Cloud Run service
over trusted HTTPS; Firebase sign-in is authorized for this origin. Participants
do not install anything, run a backend, configure ADC or receive credentials.

Use headphones and two separate devices (for example, a computer and a phone),
then add a third participant/device. A second profile on the same computer does
not replace the separate-device check.

The operator controls the AI voice worker (it is off by default to save cost):

- `scripts/deploy.sh worker-off` for step 9 below (voice without the AI worker).
- `scripts/deploy.sh worker-on` for the Phase 3 addendum; wait about a minute.
- `scripts/deploy.sh worker-off` again when testing ends.
- `scripts/deploy.sh status` shows both.

The first visit after an idle spell may take a few seconds (scale to zero).

## How participants join by link

1. On the first computer, open the shared app URL. Enter **Your display name**,
   then choose **Create room**.
2. Copy the entire value from the **Invitation link** field inside the room.
   Do not copy the address bar: it omits the invitation secret after room creation.
   Save this field's value before refreshing; it is shown only when creating the
   room. Send it privately to the other participant, for example through a message.
3. On the phone or second computer, open that complete invitation link in a
   browser. Enter a different **Your display name**, then choose **Join room**.
   No app installation or account-registration form is required; the app creates
   an anonymous identity for that browser automatically.
4. On both devices, choose **Join voice** and allow the browser's microphone
   permission request. Use headphones. If **Enable audio playback** appears,
   select it. Confirm that you can hear one another.
5. Send the same saved invitation link to the third participant and repeat steps
   3–4. Continue with the acceptance checks below.

## Five-minute script

1. Alice opens the shared HTTPS app, creates a room and shares the full invitation
   privately. Bob opens it on a separate device. Confirm both names appear.
2. Both choose **Join voice** and allow microphone access. Confirm each hears the
   other clearly in both directions. Record devices, browsers and network type.
3. Speak one at a time; confirm the correct name shows **speaking**. Talk normally
   for five minutes, noting dropped audio, echo, clipping or unexpected disconnects.
4. Alice chooses **Mute microphone**. Bob should stop hearing Alice; Alice must
   still hear Bob. Confirm the roster reports Alice muted, then unmute.
5. Alice leaves voice and rejoins. Confirm one audio stream per person, no echo
   from duplicate playback, and the microphone indicator ends on leave.
6. Add Charlie on a third device and verify all three can hear one another.
7. Deny microphone permission in a fresh browser profile. Confirm a visible error
   and that the room board remains usable. Allow permission and retry.
8. Briefly interrupt one device's network, restore it, and check **Voice
   reconnecting…** / recovery (or visible disconnection plus successful manual
   rejoin). Confirm no duplicate audio. Leaving the room must also stop audio.
9. With the worker off (`scripts/deploy.sh worker-off`), participants confirm
   human audio remains functional. If someone selects **Start AI**, the status
   shows **AI disconnected — waiting for worker** and human voice is unaffected.

## Record actual results

- Tester/date:
- Devices/browser versions/network:
- Five-minute conversation duration:
- Two-way audio (two devices):
- Three-person audio:
- Mute/unmute and speaker attribution:
- Leave/rejoin/cleanup:
- Permission denial/recovery:
- Network reconnect:
- Voice independent of Gemini:
- Failures or limitations:

Report the results in this chat or fill in the fields above. Include any failures
even if retrying succeeds. Only mark the phase PASSED after these required manual
observations are recorded.

## Phase 3 separate-device addendum

Run `scripts/deploy.sh worker-on` first. Both participants join voice. One
participant ticks **Allow AI listening when available** (under **AI listening
consent**), selects **Start AI**, then **Talk to AI**, waits for listening, asks
a travel question and selects **Send turn**. Confirm both devices hear the reply.
Select **Interrupt AI** while it is speaking and check that both devices stop
hearing AI. Untick consent during a new listening turn and confirm AI stops while
human conversation continues. Finish with **Stop AI**. Record devices, observed
response and interruption latency, and any echo or network issues.

Optional spoken-board check (Phases 4–6): in separate turns, say a preferred
destination, then an exact budget in rupees per person. Confirm the board shows
the preference and a pending budget suggestion (AI never confirms it). After the
group confirms the budget on the board, ask AI to find options: it should say
research started, and web estimates appear on the board later (they are not
quotes). Ask what the group has recorded and check AI reads the board without
claiming agreement.
