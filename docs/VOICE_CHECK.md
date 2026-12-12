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
2. Copy the entire value from the **Invitation link** field. It is in the **Invite**
   popover at the top of the room, which opens by itself right after creation.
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
   privately. Bob opens it on a separate device. Confirm both names appear under
   **People** (the avatar button in the top bar).
2. Both choose **Join voice** and allow microphone access. Confirm each hears the
   other clearly in both directions. Record devices, browsers and network type.
3. Speak one at a time; confirm the speaker's avatar in the bottom dock pulses
   (hover shows the name; screen readers hear "speaking"). Talk normally
   for five minutes, noting dropped audio, echo, clipping or unexpected disconnects.
4. Alice chooses the microphone button in the dock (**Mute microphone**). Bob should
   stop hearing Alice; Alice must still hear Bob. Confirm Alice's avatar shows the red
   muted dot, then unmute.
5. Alice leaves voice and rejoins with the same button (**Leave voice** / **Join voice**). Confirm one audio stream per person, no echo
   from duplicate playback, and the microphone indicator ends on leave.
6. Add Charlie on a third device and verify all three can hear one another.
7. Deny microphone permission in a fresh browser profile. Confirm a visible error
   and that the room remains usable (People, Plan page). The decision board stays
   hidden until that person joins voice, by design. Allow permission and retry.
8. Briefly interrupt one device's network, restore it, and check **Voice
   reconnecting…** / recovery (or visible disconnection plus successful manual
   rejoin). Confirm no duplicate audio. Leaving the room must also stop audio.
9. With the worker off (`scripts/deploy.sh worker-off`), participants confirm
   human audio remains functional. If the host turns Pip on, the chip shows Pip
   on but Pip never joins the call, and human voice is unaffected.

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

## Pip separate-device addendum

Run `scripts/deploy.sh worker-on` first. The host taps the pet **Pip** in the
top-right corner and confirms **Turn on Pip**. The second participant chooses **Let
Pip hear me**; a third (if available) chooses **Not now**. Everyone joins voice
(use headphones). Check the chip reads **Pip on · hears 2 of 3** and the heard
avatars carry a green dot.

1. Talk normally for a minute, then say “Hey Pip, what have we said about the
   budget?” Confirm all devices hear Pip answer and **Notes** shows the question,
   the answer and the lines it cites. Note the delay from the end of your question
   to Pip's first word.
2. While Pip speaks, press **Stop Pip** (or say “Pip, stop”) and check all devices
   stop hearing it.
3. The participant who chose **Not now** speaks; confirm nothing of theirs appears
   in **Notes**. Mute a heard participant; confirm their lines stop.
4. Say “I'd love to go to Goa”; within about a minute only you see **Pip heard you**
   with **Add** / **Dismiss**. Add it and check the board.
5. **Delete my lines** on one device; confirm those lines vanish on the other.
6. The host taps Pip to turn it off; Pip leaves and the chip disappears while human
   audio continues.

Record devices, Pip's answer delay, any misheard “Pip”, duplicate lines from shared
rooms, and echo or network issues.
