# Phase 2 real-device voice acceptance

Status: **DEFERRED by user instruction — run after shared HTTPS cloud hosting.**
No human hearing or separate-device result has been recorded. The user authorized
Phase 3 to proceed with this acceptance check still pending.
Automated synthetic audio is separate evidence, not a substitute for this check.
On 2026-12-05, the real Firebase/LiveKit browser suite passed (5 tests, 1 optional
Phase 0 test skipped), including 60 audio-energy checks over 301 seconds, three
clients, mute/speaker checks, signaling reconnect and leave/rejoin cleanup.

## Setup

**Prerequisite pending: one shared HTTPS test instance and its invitation link.**
The current app runs only on localhost; no shared test URL is available yet.
Setting up that instance is a separate preparation step, not something each
participant must do. Do not attempt the device test with the localhost link.

Once the shared instance is ready, use headphones and two separate devices
(for example, a computer and a phone), then add a third participant/device.
Each participant opens the shared invitation in their browser and grants
microphone access. Participants do not install the app, run a backend, configure
ADC, or receive server credentials. A second profile on the same computer does
not replace the separate-device check.

The shared instance must serve the app and authenticated API over trusted HTTPS,
use the configured Firebase/LiveKit projects, and support authentication from its
hosted origin. Keep server credentials on the server and the legacy demo API out
of the shared test surface. An ordinary HTTP LAN URL cannot provide the required
microphone access. No shared deployment has been performed by this doc update.

## How participants will join by link

These steps become usable only after the shared HTTPS app URL is provided.
There is no working shared URL to copy from this document today. Changing
`http://127.0.0.1:5173` to `https://` does not make the app accessible remotely.

1. On the first computer, open the provided HTTPS app URL in a browser. Enter
   **Your display name**, then choose **Create room**.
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

## Hosting preparation still required

This work is done once for the shared test environment, not on participants'
phones or computers. Before handing over a link, the environment operator must:

- Host the built frontend and authenticated backend behind one trusted HTTPS
  origin, with `/api/v1` requests and room event streams reaching the backend.
- Configure the existing Firebase project, backend credentials and LiveKit server
  credentials; verify Firebase authentication works from the hosted origin.
- Keep server credentials private and exclude the unauthenticated legacy demo API
  from public access.
- Verify the hosted room creation, invitation and voice flow, then provide the
  actual HTTPS app URL and any access instructions here or in the chat.

**Shared app URL: not provisioned.** These are outstanding setup tasks, not a
claim that a deployment exists. The manual device test is blocked on this setup.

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
9. The test environment operator verifies that no agent worker is running and no
   Gemini configuration is enabled on the server. Participants confirm human
   audio remains functional and the AI status stays disconnected.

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

On the shared HTTPS instance with the Gemini worker enabled, both participants
join voice. One participant enables consent and starts AI, then uses Talk to AI
and Send turn to ask a travel question. Confirm both devices hear the reply.
Interrupt while it is speaking and check that both devices stop hearing AI.
Withdraw consent during a new listening turn and confirm AI stops while human
conversation continues. Record devices, observed response and interruption
latency, and any echo or network issues. This check is deferred until hosting.
