# SamePage demo script (about 5 minutes, narrated)

**One line:** SamePage turns a group's spoken back-and-forth into one visible decision
board and an approved plan. Pip, the room's AI, listens to the people who opt in,
answers with live data, and does the follow-through only after everyone approves.

This is the script for the hackathon video: what is on screen, who speaks, the
voiceover, and the technology to name at that moment (**Tech**). Numbers in
⟦double brackets⟧ are filled in from the rehearsal run; do not film until they are.

## What the brief asks for, and where it is shown

| Brief | Scene |
|---|---|
| Live voice, natural turn-taking | 4 (talk without a wake word, Pip stays quiet when people talk to each other, joins in once) |
| At least one interruption | 5 |
| More than one language, or code-switched speech, ideally noisy | 6 (Hinglish, noisy microphone) |
| A real backend action from a spoken request | 9 (calendar event; board writes by voice in 6 and 8) |
| Visible response latency | 4, 5, 7 (the latency chip) |
| Measurable value and viability | 1 (the problem), 10 (cost per interaction, what scales) |
| Built on Gemini, agentic | 7 (ADK agent, MCP tools), 9 (ADK research workflow) |

## The cast

- **Sam**, the host (device A, desktop).
- **Sakshi** (device B, phone, on a noisy track for scene 6).
- **Puneet** (device C). Puneet answers **Not now** in scene 3, so Pip hears nothing she says until she opts in during scene 8.

Use headphones on every device, or Pip hears itself. Say round numbers ("fifty
thousand"); speech-to-text misheard "forty five thousand" in testing.

## Pre-flight checklist

- [ ] `scripts/deploy.sh worker-on`, then wait about a minute (`scripts/deploy.sh status`).
- [ ] `PRICES_JSON` is set so the usage card shows dollars, not "unpriced".
- [ ] `MAPS_API_KEY` is set on the worker and `python -m scripts.eval_pip --case maps_drive_time maps_forecast maps_place` passes. If not, use the **no-MCP fallback** in scene 7.
- [ ] Hinglish rehearsed with **real voices** (see the spike notes below).
- [ ] Calendar target is the demo calendar; no attendees are ever added.
- [ ] Gmail: either a live send to your own mailbox has passed, or scene 9 stops at "everyone approved" and says so.
- [ ] A date that has already passed, for the "Pip joins in" line in scene 4.
- [ ] Screen recording wide enough that the latency chip and the sources stay readable.
- [ ] After filming: `scripts/deploy.sh worker-off`.

---

## Scene 1: The problem (0:00-0:40)

**On screen:** title cards, one statistic at a time, each with its source printed under it. No app yet.

**Voiceover**
> Planning anything together starts in a group chat. Opinions scatter, nobody states
> a budget plainly, and the same question comes back three times. Group planners say
> they spend more than ten hours on one trip. Wedding couples report hundreds of hours.
> And about two thirds of meetings end before the key decision is made.
> SamePage is built for that moment. A group talks, and the decision happens in the room.
> We start with trip planning, and the same engine fits weddings, project plans and
> home interiors: anywhere a group has to choose, agree on a budget, and act.

**Cards to show** (pick four; verify each link first, see Sources)
1. "Over 70% of group-trip planners spend 10+ hours on one trip." Klook survey, 2,725 travellers.
2. "About 83 messages and nearly 19 hours over 11 days to plan one trip; 76% of group trips never happen." Talker Research for Discover Puerto Rico, 2,000 US women.
3. "About two thirds of meetings end before the key decision." Bain.
4. "Booking one to three months ahead can save around 25% on domestic fares." Expedia analysis. Delay costs money.

**Say plainly:** these are survey figures, mostly US, not measurements of SamePage.
**Tech:** none yet.

---

## Scene 2: A room in ten seconds (0:40-1:00)

**On screen:** Sam opens the app, types a name and a title ("Goa, January"), taps **Create room**, copies the invitation link from **Invite**. Sakshi opens it on his phone.

**Voiceover**
> No app to install and no account to create. Sam makes a room and shares a private
> link. Sakshi joins from his phone in one tap.

**Tech:** React and Vite web app; Firebase anonymous sign-in; Firestore for transactional room state; FastAPI on Cloud Run, one service for the app and the API.

---

## Scene 3: Voice, and consent first (1:00-1:20)

**On screen:** everyone taps **Join voice**. Sam taps the sleeping Pip and **Turn on Pip**. Sakshi taps **Let Pip hear me**; Puneet taps **Not now**. The chip reads "Pip on · hears 2 of 3"; **People** shows Puneet as "not heard".

**Voiceover**
> People talk to each other over live voice. Pip joins only when the host turns it on,
> and it hears only the people who say yes. Puneet said not now, so Pip never listens
> to her, and nothing is recorded. Audio is never stored.

**Tech:** LiveKit for real-time audio; the consent gate (`should_transcribe`) checks Pip is on, the member is active, has opted in and the mic is live, every two seconds; one **Chirp 3 Speech-to-Text** stream per opted-in speaker, so every line is attributed to a person, never guessed.

---

## Scene 4: Talking with Pip (1:20-2:05)

**On screen:** the Room page with the board; Notes visible beside it. The latency chip appears after each answer.

**Lines** (natural pace)
1. **Sam:** "What do you think, Pip, is January too hot for Goa?" → Pip answers with the real date and upcoming weekends, cites sources.
2. **Sam:** "And what about February?" (no wake word) → Pip treats it as a follow-up.
3. **Sam and Sakshi talk for ten seconds:** "Should we do Goa or Kerala?" / "I'm leaning Goa." → **Pip stays quiet.**
4. **Sam:** "Okay, let's book the weekend of ⟦a date that has passed⟧." → within seconds Pip points out the date has passed. Notes shows "Pip joined in".

**Voiceover**
> Ask Pip anything, by name, anywhere in a sentence, and follow up without repeating
> it. Pip stays out of the way while people talk to each other, and speaks up only when
> it can help, for example when someone proposes a date that has already passed.
> Every answer shows how long it took: the first word came ⟦chip value, e.g. 2.3⟧ seconds
> after the question, measured on the server.

**Tech:** Gemini on Vertex AI (a fast Flash-Lite model, with hedged backup requests because the endpoint stalls at random); Google Search and Google Maps grounding with sources on every card; today's date and the next six weekends are injected in code; **Cloud Text-to-Speech** for Pip's voice. A small model call after each pause decides answer, chime in or stay silent, and code owns the timing (`turns.py`).

---

## Scene 5: Interruption (2:05-2:20)

**On screen:** Sam asks for something long: "Pip, describe five things to do in Goa." While Pip talks, Sakshi says a full sentence: "Wait, can we first check the budget?" Pip stops mid-sentence.

**Voiceover**
> Pip yields like a person would. The moment someone starts a real sentence, it stops
> talking and listens. The stop button and "Pip, stop" work too.

**Tech:** Barge-in: four or more words of someone's interim speech hush Pip and cancel the answer in flight (`turns.py`, `Pip.hush`). The chip on the next answer still shows its own time.

---

## Scene 6: Hinglish, with background noise (2:20-2:55)

**On screen:** Sakshi (phone, cafe or street noise playing nearby). The transcript shows Roman-script Hinglish; the board gains a budget and a place.

**Lines**
1. **Sakshi:** "Hey Pip, Goa mein January ka weather kaisa rehta hai?" → Pip answers in the language he used.
2. **Sam:** "Pip, mera budget fifty thousand rupees per person hai, aur mujhe Jaipur pehli choice chahiye." → the board shows Sam's first choice, Jaipur, and a **pending** ₹50,000 budget, marked "from voice".

**Voiceover**
> People don't speak one clean language. Sakshi mixes Hindi and English from a noisy cafe,
> and Pip follows. What Sam says becomes a structured entry on the board: her first
> choice, and a budget the host still has to confirm. Pip can write only for the person
> speaking.

**Tech:** Chirp 3 speech-to-text with the `en-IN` model, which transcribes Hinglish in Roman script; optional `en-IN,hi-IN` detection (`PIP_STT_LANGUAGES`). Gemini function calling (`record_preference`, `propose_budget`); every write is re-checked server-side as the speaker, with consent, while that answer is still current. **Model Armor** screens board text before it is saved.

**Spike notes (2026-12-13), what is and is not proven**
- On macOS synthetic voices (one-shot recognition, not streaming), Chirp 3 `en-IN` returned Hinglish in Roman script, for example "Mera budget Rs 50,000 hai aur mujhe Jaipur pahli choice chahie", and kept "Hey Pip".
- With `en-IN,hi-IN` the same audio came back in Devanagari ("मेरा बजट ₹50,000 है ..."), because detection picks one language per utterance. Default stays `en-IN`: Roman script matches the rest of the app and the wake word.
- Gemini handled four Roman-Hinglish cases (`evals/pip_cases.json`, `hinglish_*`): 8 of 12 passed on a first run, and the case that failed twice passed 3 of 3 on a rerun. Fast failures suggest endpoint noise. Treat as indicative.
- **Not tested:** real human speakers, background noise, streaming recognition, and how the English (en-IN) Chirp voice sounds reading a Roman-Hinglish reply. Listen to it in rehearsal. If the voice is poor, keep Pip's replies in English for this scene and say so.
- **Never claim** other languages. Only Hinglish was tried.

---

## Scene 7: Live data through MCP, and how the agent is built (2:55-3:25)

**On screen:** Puneet asks: "Pip, how long is the drive from Goa airport to Palolem, and what's the weather there next week?" The answer card lists **Sources** marked "Google Maps". Then the architecture card (below) for about ten seconds.

**Voiceover**
> Behind Pip is an agent built with Google's Agent Development Kit. It answers in one to
> four model calls and uses tools: search, the board, and Google Maps through the Model
> Context Protocol. Ask about a drive or the weather and Pip calls the Maps tools for a
> real route and a real forecast, and shows where they came from. MCP is the
> standard way to plug live data into the agent without changing the agent. Maps is the
> one we've connected; flights, venues or a project tracker would plug in the same way.
> Slow work, like research, runs in the background, so a spoken answer never waits for it.

**Architecture card**
```
voice in (LiveKit, Chirp 3 per speaker) → consent gate → turn logic
  → ADK orchestrator agent (Gemini, 1-4 model calls, hedged)
       tools: look_up (Search + Maps grounding)
              Maps MCP: compute_routes, lookup_weather, search_places
              board writes, start_research, draft_vendor_enquiry
  → action gateway (every write checked as the asker; outside effects need everyone's approval)
  → Model Armor at the edges → voice out (Cloud Text-to-Speech)
```

**Tech:** **Google ADK** `LlmAgent` as the orchestrator; **MCP** over Streamable HTTP to Google's Maps server; tool list cached for an hour; read-only tools run in parallel, writes run in the model's order. It is deliberately **not** a tree of sub-agents: each hop costs a model round trip, too slow for voice (`docs/DECISIONS.md`, 2026-12-13).

**No-MCP fallback:** if the Maps key is not live, skip the MCP sentences and the Maps tool names. Use the Search- and Maps-grounded `look_up` ("how far is Calangute from Panjim?") and say Maps MCP is built but not enabled in this recording.

---

## Scene 8: One board, private limits (3:25-3:50)

**On screen:** Room page. Puneet now opts in from the Pip chip (**Let Pip hear me**) and says, in normal talk, "Honestly, I'd love Udaipur." Only Puneet sees **Pip heard you...** with **Add** / **Dismiss**; she taps **Add**. The board shows each person's ranked top three. Sam taps **Confirm as group budget** on the ₹40,000-₹60,000 range. Then the Plan page: Sakshi and Puneet each do a **Private check-in**; the group sees only "2 private check-ins" with anonymous requirements.

**Voiceover**
> The board is the one place everyone can see: each person's ranked top three places and
> a budget, as one amount or a range. Pip offers to add what it hears, but only the
> speaker sees the offer and decides. The host confirms the group budget. And when
> someone has a limit they'd rather not say out loud, they tell Pip in private. The group
> only ever sees anonymous totals.

**Tech:** Firestore transactions for every board change; ranked choices with ranges; the group cap is the top of the confirmed range; private notes live in the room document but never leave the API (`private.py`); Pip's context is built from the public view only (tested).

---

## Scene 9: Research, approval, and a real action (3:50-4:25)

**On screen:** Sam: "Hey Pip, find us trip options." (the research runs; cut or speed up the wait). While it runs, Sam changes the confirmed budget; the first result shows **Stale** and is never applied. The new proposal appears with sources. Everyone taps **Approve**. Sam taps **Prepare calendar preview**, then **Confirm and create event**. Cut to Google Calendar showing the all-day event with no attendees. Then: "Hey Pip, draft an email to the vendor about airport pickup and the cancellation policy." Members approve the exact text.

**Voiceover**
> One spoken request starts research that takes a minute, in the background. If the
> budget changes meanwhile, the old result is thrown away, never applied. The group
> approves a proposal, and it takes everyone. Then one real action: a calendar event,
> created once, even if the request is retried. Pip can also draft the vendor email, but
> the wording is approved by every member, and any edit clears every approval.

**If Gmail is not verified live:** end this scene at "everyone approved the exact text" and say the send is built and idempotent but not shown.

**Tech:** research is an **ADK Workflow**: a searcher grounded in **Google Search**, then an extractor that returns a typed list of packages; versioned proposals with unanimous approval among frozen voters; **Google Calendar** by service-account impersonation (no key file) with an outbox record, so a retry looks the event up before creating; **Gmail** send with a stable Message-ID so a retry never sends twice; the **action gateway** (`gateway.py`) lists every tool and action with its approval gate, and tests check that no model-callable tool has an outside effect.

---

## Scene 10: What it saves, and what it costs (4:25-5:00)

**On screen:** Notes: the transcript, Pip's cited answers, the summary. The **Pip usage** card for this session. A closing card with the numbers below.

**Voiceover**
> Everything the group said and decided is in one place: the transcript, the answers with
> their sources, a summary, kept for thirty days, deletable at any time. This session
> used ⟦X⟧ speaker-minutes and ⟦Y⟧ Pip answers, for a total of ⟦$Z⟧, about ⟦$⟧
> per answer. Pip answers in about ⟦chip median⟧ seconds. The group got from
> scattered opinions to an approved plan and a calendar entry in ⟦N⟧ minutes of talking,
> instead of days of messages. Trips are the first scenario. Weddings, projects and home
> interiors are the same loop: voice, a shared board, grounded research, and approval.
> Different minds, same page.

**Fill in from the rehearsal:** the usage card (speech-to-text seconds, Gemini tokens, text-to-speech characters, Model Armor calls, voice minutes); the latency chip readings; wall-clock time of the session. Units without a price in `PRICES_JSON` are shown as "unpriced"; say so rather than rounding them to zero.

**Say what is assumed:** "If a planner spends ten hours on a trip, as the survey reports, a session like this replaces part of that" is an illustration, not a result. Do not state hours saved as measured.

**Viability, in one sentence each (all true today):** one Cloud Run service plus one worker pool, scale to zero between sessions; each room's cost is itemised; nothing but IDs and timings is logged; secrets are in Secret Manager and there are no key files.

**Next, as roadmap, not as built:** weddings, project planning and home-interiors templates are configuration of the same engine (`ROADMAP.md`); only travel is built. Live seat and fare data would need a commercial API.

---

## Measured numbers to quote (re-measure on the day)

| Quantity | Last measured | Where |
|---|---|---|
| Wake-word answer, first audio (with a look-up) | 6.1 s, local worker | `docs/DECISIONS.md`, 2026-12-13 |
| "Should Pip speak?" decision | 1.0-1.6 s | same |
| Pip answer think time | p50 about 1.6 s, p95 about 2.3 s | ADK eval, same |
| First text-to-speech audio | about 1.5 s | `docs/DECISIONS.md`, 2026-12-12 |
| Research | p50 about 15-17 s, range 9-47 s | ADK eval, same |
| Speech-to-text | about $0.016 per speaker-minute | `docs/VOICE_CHECK_2.md` |

## Claims to avoid

- Any language other than Hinglish; anything about "noise robustness" beyond what the recording shows.
- Hotel or activity price rises (no source found); only the airfare result is cited.
- Wedding, project or interiors features as working.
- Hours saved, or ROI at scale, as measured. Cost per interaction is measured only for the filmed session.
- MCP beyond Google Maps.

## If something goes wrong while filming

| Problem | Do this |
|---|---|
| Pip doesn't answer | Check the chip reads "Pip on" and the worker is up; say "Hey Pip" first |
| Pip hears itself and stops | Headphones; lower the volume |
| Research stalls (the endpoint stalls at random) | Cut the wait; it falls back after retries |
| Hinglish mis-transcribed | Re-take with round numbers; keep "Hey Pip" clear at the start |
| Gmail not verified | Stop at approval (scene 9) |

## Sources for the statistics (open each and check the wording before filming)

Found by web search on 2026-12-13. Summaries may not match the full report.

- Klook, [travel planner survey 2026](https://www.klook.com/newsroom/travel-planner-survey-2026/): planner hours; stressors. Company release.
- Talker Research for Discover Puerto Rico, via [hotel-online.com](https://www.hotel-online.com/news/planning-a-trip-women-say-theyre-doing-almost-all-the-work): 83 messages, 19 hours, 76% never happen. Commissioned; US women.
- Expedia airline booking window, via [GCN](https://gcn.com/expedia-airline-booking-window-pricing-gap/20818/); [CheapAir 2022 study](https://prnewswire.com/news-releases/cheapaircoms-annual-airfare-study-reveals-the-best-times-to-buy-domestic-flights-this-year-301513214.html). US domestic; the studies disagree on the best window.
- Minted wedding survey (528 hours): [iHeart](https://www.iheart.com/content/2019-02-21-average-couple-spends-528-hours-planning-their-wedding/), [Fox News](https://www.foxnews.com/lifestyle/engaged-couples-spend-an-enormous-amount-of-time-planning-their-weddings-study-finds). 2019, US. The Zola figures (96% stressful) had no source link in the search; do not use them until one is found.
- Houzz 2026 renovation figures (37% over budget; one in four set no budget first): found via [HousingWire](https://housingwire.com/articles/homeowners-say-high-costs-emotional-stress-are-influencing-renovation-projects); confirm which article carries which number. None of these surveys measures indecision as a cause.
- PMI Pulse of the Profession, [2013](https://www.pmi.org/learning/library/en-2013-pulse-high-cost-low-performance-13512): 56% of budget at risk comes from ineffective communication. Corporate projects.
- Bain, [Decision Insights 9](https://bain.com/insights/decision-insights-9-decision-focused-meetings): about two thirds of meetings end before key decisions; decision logs speed decisions. McKinsey, [Want a better decision? Plan a better meeting](https://www.mckinsey.com/capabilities/people-and-organization/our-insights/want-a-better-decision-plan-a-better-meeting): 61% of executives say half or more of decision time is ineffective. Corporate meetings, not trips: present as "the same pattern".
