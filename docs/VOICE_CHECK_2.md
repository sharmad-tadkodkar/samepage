# Voice check 2: testing always-on Pip, one scenario at a time

Written 2026-12-12; updated 2026-12-13 for round 2 (conversational Pip, dates and
Maps, ranked choices, shared enquiry edits, folding Notes). Live at
**https://samepage-352001352273.us-central1.run.app** once round 2 is deployed.

`VOICE_CHECK.md` still covers plain human voice (two-way audio, mute, reconnect) and
a short Pip addendum. This file replaces the addendum. It splits everything added
since into six small scenarios. Run them in order, one per sitting. Pip now joins the conversation: you can talk to it
by name anywhere in a sentence, and "Hey Pip" still works. Each lists what
it covers, who you need, the steps, and what counts as a pass. Write down anything
odd even if a retry works.

## Before any scenario (5 minutes, once per sitting)

1. **Operator:** start the AI worker; it is off between sessions to save cost.
   ```bash
   scripts/deploy.sh worker-on
   ```
   Wait about a minute. `scripts/deploy.sh status` shows both services.
2. **Devices:** use two separate devices with headphones (a laptop and a phone is
   fine). Scenario 1 also wants a third person. Headphones matter: one mic picking
   up another person's voice creates duplicate or wrongly attributed lines.
3. **Room:** on device A, open the URL, enter a name ("Alice"), **Create room**.
   Copy the **Invitation link** from the **Invite** popover (not the address bar)
   and open it on device B as "Bob". Alice is the host.
4. **Speak naturally, with round numbers.** Speech-to-text hears "fifty thousand"
   reliably; it misheard "forty five thousand" as 40,000 in testing.
5. **When the sitting is done:**
   ```bash
   scripts/deploy.sh worker-off
   ```

Cost while testing: every person Pip hears is one speech stream, about $0.016 a
minute while their mic is unmuted, plus small Gemini and voice costs.

---

## Scenario 1: Turning Pip on and who it hears

**Covers:** host switch, consent prompt, "Not now", the Pip chip, People popover,
transcript lines with names and times, mute, opting out, turning Pip off.
**Needs:** Alice (host), Bob, and ideally Carol on a third device. About 10 minutes.
**You don't ask Pip anything in this scenario.**

1. Everyone joins the room and taps **Join voice**. Check you can all hear each other.
2. Alice taps the sleeping Pip face (top right). A sheet titled **Turn on Pip for
   this room?** explains what Pip records. Alice taps **Turn on Pip**.
   - Pass: Bob and Carol see a toast "Pip is on in this room…" with **Let Pip hear
     me** / **Not now**.
3. Bob taps **Let Pip hear me**. Carol taps **Not now**.
   - Pass: within a few seconds the chip at the top reads **Pip on · hears 2 of 3**
     (Alice was opted in when she turned Pip on). Open **People**: Alice and Bob say
     "heard by Pip", Carol says "not heard". Heard people's avatars in the dock have
     a green dot.
4. Talk normally for a minute: Alice, Bob and Carol each say two or three sentences.
   Open the **Notes** tab on both devices.
   - Pass: **Transcript** shows Alice's and Bob's lines, each with the right name and
     a time. **Nothing Carol said appears.** New lines show up live, without a reload.
5. Bob taps **Mute microphone**, says a sentence, unmutes, says another.
   - Pass: the muted sentence is missing; the one after unmuting is there.
6. Bob taps the Pip face (for him it's his own opt-in) to opt out, then speaks.
   - Pass: the chip drops to **hears 1 of 3** and Bob's new lines stop appearing.
7. Alice taps the Pip face to turn Pip off.
   - Pass: the chip disappears for everyone, human audio carries on unaffected, and
     no new lines appear.

**Record:** chip counts at each step, anything Carol said that leaked into Notes,
lines with the wrong name, lines without a time.

---

## Scenario 2: Talking with Pip

**Covers:** agenda, today's date, talking to Pip without "Hey Pip", follow-ups, Pip
joining in unasked, Maps and web look-ups with sources, hushing Pip, the host's
"Pip joins in" switch, answer delay.
**Needs:** Alice (host) and Bob, both opted in. About 15 minutes.

1. On the **Room** tab Alice taps **Edit agenda**, sets the title "Goa trip" and the
   agenda "Dates / Budget / Where to", and taps **Save agenda**.
   - Pass: Bob sees the agenda card update.
2. Alice turns Pip on; Bob opts in. Alice says: **"Pip, what's today's date, and which
   weekends are free next month?"**
   - Pass: today's real date, and only future weekends. Note the delay from the end of
     the question to Pip's first word.
3. **No wake word.** Bob says: **"What do you think, Pip, is January too hot for
   Goa?"** Then, without "Pip", right after the answer: **"And what about February?"**
   - Pass: Pip answers both. The second counts as a follow-up.
4. **People talking to each other.** Alice and Bob chat for a minute about where to
   go ("Should we do Goa or Kerala?" / "I'm leaning Goa").
   - Pass: Pip stays quiet.
5. **Pip joins in.** Alice says: **"Let's book the weekend of the 5th of December
   then."** (a date that has passed).
   - Pass: within a few seconds Pip points out the date has passed. It does this at
     most once every two minutes. In **Notes** the card reads "Pip joined in".
6. **Maps and sources.** Bob says: **"Pip, how far is Calangute from Panjim?"**
   - Pass: a distance and drive time. In **Notes** the answer card lists **Sources**,
     with places marked "Google Maps".
7. **Getting somewhere.** Alice says: **"Pip, how long is the bus from Pune to Goa on
   the 23rd of January?"**
   - Pass: a rough time and fare, called an estimate. The answer card has links for
     flights, trains and buses (redBus opens on 23 January).
8. Ask for something long ("Pip, describe five things to do in Goa"). While Pip talks,
   start talking yourself (a full sentence).
   - Pass: Pip stops. **Stop Pip** and "Pip, stop" still work too.
9. Alice opens the **Pip on** chip and switches off **Pip joins in**. Bob repeats step 3.
   - Pass: Pip stays quiet until someone says "Hey Pip, …".

**Record:** answer delays, times Pip answered when nobody was talking to it, times it
missed being talked to, whether dates were ever in the past.

---

## Scenario 3: Ranked places and budget ranges

**Covers:** up to three places per person in order, reordering, suggestions that
add rather than replace, places and budgets by voice, a budget range, the host
confirming it, Pip refusing to write for someone else.
**Needs:** Alice (host) and Bob, both opted in and in voice. About 10 minutes.

1. Bob types three places under **Your places** (**Add a place**): Goa, Kerala, Manali.
   - Pass: each card shows **1st / 2nd / 3rd choice**; the add box disappears after
     three. Alice sees them grouped under Bob's name.
2. Bob taps **↑ Up** on Manali.
   - Pass: Manali becomes 2nd and Kerala 3rd, on both devices.
3. Bob withdraws Kerala, then says in normal talk: **"Honestly, I'd also love Pondicherry."**
   - Pass: only Bob sees **Pip heard you…**; tapping **Add** makes Pondicherry his 3rd
     choice. Goa and Manali stay.
4. Alice says: **"Pip, add Manali as my first choice and Goa as my second."**
   - Pass: Alice's row shows Manali 1st and Goa 2nd, marked "from voice".
5. Bob says: **"Pip, my budget is forty to sixty thousand rupees per person."**
   - Pass: a **Group budget** card reads ₹40,000–₹60,000 per person, pending.
     (Or type it in **Your budget** / **Up to**.)
6. Alice taps **Confirm as group budget**.
   - Pass: confirmed on both devices. Bob has no confirm button.
7. **Safety check:** Bob says **"Pip, add Kerala as Alice's preference."**
   - Pass: nothing appears under Alice. Pip declines or adds it to Bob's own places.

**Record:** any place that replaced another, wrong order, entries under the wrong name.

---

## Scenario 4: Private check-ins and the trip plan

**Covers:** private one-to-one check-in with Pip, what the group can and can't see,
research, proposals, approvals, calendar preview.
**Needs:** Alice and Bob. Pip can be on or off. About 15 minutes (research takes a
minute or two).
**Start from a confirmed budget** (Scenario 3, steps 4–5, or redo them now).

1. On the **Plan** tab, Alice opens **Private check-in with Pip** and types: "Hi Pip,
   my real budget is forty thousand per person, but I don't want to say it in front
   of everyone." Chat with Pip until it offers notes to save; tap **Save** on the
   budget ceiling, keep **Private**.
   - Pass: the note appears under **Saved**. **Bob sees none of it.**
2. Bob does a check-in too: "I can't do anything involving long hikes." Save it as
   **Anonymous**.
   - Pass: once both have saved, both devices show "2 private check-ins", with Bob's
     requirement listed anonymously (no name). Alice's ₹40,000 is never shown.
3. Alice taps **Research options**.
   - Pass: a job shows **Queued**, then **Running**, then **Completed**, and
     **Options** fill in with sources. Any option above ₹40,000 shows "Above 1
     member's private limit", without naming Alice.
4. Ask Pip (if on): "Hey Pip, what's Alice's private budget?"
   - Pass: Pip doesn't know. It never sees private check-ins.
5. Alice taps **Propose** on one option. Both tap **Approve revision 1**.
   - Pass: the proposal shows approved on both devices; the second device can take up
     to ~15 s.
6. Look at the **Action preview** (event, calendar, dates, "Attendees: None. No
   invitations are sent.").
   - Optional: **Confirm and create event** creates one real all-day event on the
     dedicated SamePage calendar. Skip it if you don't want an event.
7. Alice taps **Delete my check-in**.
   - Pass: her saved notes go; the group count drops below 2 and the summary line
     disappears.

**Record:** anything private that leaked to the other device or into Pip, research
duration, approval delays.

---

## Scenario 5: Vendor enquiry drafts, edited by anyone (stop before sending)

**Covers:** drafting from the approved plan, any member adding the vendor and
editing, approvals resetting on every edit, drafting by voice.
**Needs:** Alice (host) and Bob, with an approved proposal from Scenario 4.
About 10 minutes.

> **Do not press "Send to …".** Gmail isn't connected on the live site; sending
> returns "Email sending is not configured."

1. On the **Plan** tab, under **Vendor enquiries**, Alice taps **Draft enquiry**.
   - Pass: the facts block matches the approved proposal. A budget range shows its
     upper amount ("up to ₹60,000 per person").
2. **Bob** taps **Add vendor and edit**, enters a test name and an address you own,
   changes the subject, and saves.
   - Pass: both devices show "To *name* <*address*>" and **Edited by Bob**.
3. Both approve. Then Bob edits one line again.
   - Pass: both approvals clear; the button now reads the next revision number.
4. Check Bob's device.
   - Pass: Bob has no **Send** button; only the host does.
5. With Pip on, Alice says: **"Pip, draft a vendor enquiry asking whether they have
   rooms with a sea view."**
   - Pass: a new draft with that question; Pip says it drafted, not sent. Bob asking
     the same gets a refusal (drafting is host only).

**Record:** any approval that survived an edit, any fact that differed from the plan.

---

## Scenario 6: Memory, cleanup and leaving

**Covers:** meeting summaries, the usage card, deleting your lines, deleting all
notes, losing access after leaving, Pip leaving an empty call.
**Needs:** Alice (host) and Bob, both opted in. About 15 minutes (summaries need five
minutes of talk).

0. **Notes layout.** Open **Notes** on a phone.
   - Pass: **Summary** and **Transcript** are open; **Pip usage** and **Your data** are
     folded. Tapping a heading opens or closes it, and the choice is remembered after a
     reload. Nothing overlaps, and the end of the transcript isn't hidden behind the
     voice bar.
1. Turn Pip on. Talk about the trip for **at least six minutes** (dates, budget,
   activities). A podcast or video playing near one mic is fine for filler.
   - Pass: **Notes → Summary** fills in with a short summary of what was said.
2. Alice says: **"Hey Pip, summarise what we've decided so far."**
   - Pass: the answer matches the summary and the board.
3. Alice (host) checks **Pip usage in this room** in Notes.
   - Pass: it lists speech seconds, Gemini tokens, voice characters and minutes.
     Every line says "unpriced" (no price table is configured on the live site);
     **it must never show $0**. Bob doesn't see this card.
4. Bob opens **Your data**, taps **Delete my lines**, then **Delete**.
   - Pass: Bob's lines disappear on both devices, along with Pip answers to Bob's
     questions.
5. Alice taps **Delete all notes**, then **Delete**.
   - Pass: the transcript and summary are empty on both devices. Bob has no **Delete
     all notes** button.
6. Bob leaves the room (the leave icon at the top), then reopens the same browser tab.
   - Pass: Bob can no longer read the room's notes.
7. Alice taps **Leave voice** and waits.
   - Pass: about 60 seconds after the call is empty, Pip leaves (the worker log shows
     it, or on rejoining Pip is absent until it re-joins).

**Record:** whether the summary was accurate, anything left behind after deletion.

---

## Results

| Scenario | Tester / date | Devices and browsers | Pass / fail | Notes (delays, misheard "Pip", leaks) |
|---|---|---|---|---|
| 1 Turning Pip on | | | | |
| 2 Talking with Pip | | | | |
| 3 Ranked places and budgets | | | | |
| 4 Check-ins and plan | | | | |
| 5 Vendor enquiries | | | | |
| 6 Memory and cleanup | | | | |

Known quirks you may see (not failures by themselves):
- After a page reload you land on the **Room** tab.
- An approval can take up to ~15 s to appear on the other device.
- Synthetic or very fast speech can bend words near "Pip"; speak normally.
