import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  signInAnonymously,
  browserLocalPersistence,
  setPersistence,
  type User,
} from "firebase/auth";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import "@fontsource-variable/bricolage-grotesque";
import DecisionBoard, { type Board } from "./DecisionBoard";
import Planning, { type Plan, type PrivateView } from "./Planning";
import Enquiries, { type Enquiry } from "./Enquiries";
import CheckIn from "./CheckIn";
import Home from "./Home";
import Intro from "./Intro";
import Voice, { type Peer } from "./Voice";
import TopBar, { type View } from "./TopBar";
import Pet, { type AiState } from "./Pet";
import Notes, { seconds, type Line } from "./Notes";
import { Agenda, Heard, type Suggestion } from "./Heard";
import type { Budget } from "./Scene";
import { initials, tone } from "./ui";
import { Consensus, GroupNeeds, Tracker } from "./Widgets";
import "./style.css";

const Scene = lazy(() => import("./Scene"));
// shortcut: no WebGL under automation, so e2e audio timing is not competing with a software renderer.
const webgl =
  !navigator.webdriver &&
  (() => {
    try {
      const canvas = document.createElement("canvas");
      return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
    } catch {
      return false;
    }
  })();

// Only trips has a backend today; the rest show the direction and stay disabled.
const USES: [string, boolean][] = [
  ["Trips", true],
  ["Events", false],
  ["Birthdays", false],
  ["Parties", false],
  ["Weddings", false],
];

type Member = {
  id: string;
  name: string;
  role: string;
  consent: boolean;
  active: boolean;
  online: boolean;
};
type Room = {
  id: string;
  template: string;
  revision: number;
  owner: string;
  title: string;
  agenda: string;
  pip: { on: boolean; mode?: "conversational" | "asked" };
  notes: { summary: string; epoch: number };
  suggestions: Suggestion[];
  members: Member[];
  board: Board;
  plan: Plan;
  enquiries: Enquiry[];
  private_checkins: PrivateView;
};
let configuration: object | null = null;
try {
  configuration = JSON.parse(import.meta.env.VITE_FIREBASE_CONFIG || "null");
} catch {
  /* visible configuration error below */
}
const auth = configuration ? getAuth(initializeApp(configuration)) : null;

function App() {
  const [user, setUser] = useState<User | null>(null),
    [room, setRoom] = useState<Room | null>(null);
  const [name, setName] = useState(localStorage.getItem("samepage:name") || "");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [connected, setConnected] = useState(false);
  const [invite, setInvite] = useState("");
  const [roomId, setRoomId] = useState(
    new URLSearchParams(location.search).get("room") || "",
  );
  const inviteToken =
    new URLSearchParams(location.hash.slice(1)).get("invite") || "";
  const [left, setLeft] = useState(false);
  const [leavingRoom, setLeavingRoom] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [savingConsent, setSavingConsent] = useState(false);
  const [view, setView] = useState<View>("room");
  const [voiceJoined, setVoiceJoined] = useState(false);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [ai, setAi] = useState<AiState | null>(null);
  const [petNudge, setPetNudge] = useState(0);
  const [live, setLive] = useState<Line[]>([]);
  const [latency, setLatency] = useState<{ id: string; ms: number } | null>(null);
  const shownLatency = useRef(new Set<string>());
  const [askLater, setAskLater] = useState(false);
  const [confirmPip, setConfirmPip] = useState(false);
  const [planNudge, setPlanNudge] = useState(false);
  const [seenJob, setSeenJob] = useState<string>();
  const wasJoined = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const [home, setHome] = useState(!roomId); // invite links skip the homepage
  const still = useReducedMotion();
  const [intro, setIntro] = useState(false);
  const leaveHome = useCallback(() => { setHome(false); setIntro(!still); }, [still]);
  const endIntro = useCallback(() => setIntro(false), []);
  const acceptRoom = (next: Room) =>
    setRoom((previous) =>
      previous?.id === next.id && previous.revision > next.revision
        ? previous
        : next,
    );
  async function api<T>(path: string, body?: object, method?: string): Promise<T> {
    if (!auth?.currentUser) throw Error("Sign in is unavailable.");
    const response = await fetch("/api/v1" + path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: {
        Authorization: "Bearer " + (await auth.currentUser.getIdToken()),
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok)
      throw Error(
        typeof data.detail === "string" ? data.detail : "Request failed.",
      );
    return data;
  }
  useEffect(() => {
    if (!auth) return;
    let mounted = true;
    void (async () => {
      try {
        await setPersistence(auth, browserLocalPersistence);
        await auth.authStateReady();
        const u = auth.currentUser || (await signInAnonymously(auth)).user;
        if (mounted) setUser(u);
      } catch {
        if (mounted)
          setError(
            "Firebase sign-in failed. Check project configuration and anonymous sign-in.",
          );
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);
  useEffect(() => {
    if (!user || !roomId || left) return;
    let active = true;
    const controller = new AbortController();
    void (async () => {
      // Refresh/reconnect always starts from an authorized current snapshot.
      try {
        const state = await api<Room>("/rooms/" + roomId);
        if (active) acceptRoom(state);
      } catch {
        return;
      }
      while (active) {
        try {
          const token = await user.getIdToken();
          const response = await fetch("/api/v1/rooms/" + roomId + "/events", {
            headers: { Authorization: "Bearer " + token },
            signal: controller.signal,
          });
          if (!response.ok || !response.body)
            throw Error("Connection unavailable");
          const reader = response.body.getReader(),
            decoder = new TextDecoder();
          let buffer = "";
          try {
            while (active) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              let split;
              while ((split = buffer.indexOf("\n\n")) >= 0) {
                const event = buffer.slice(0, split);
                buffer = buffer.slice(split + 2);
                if (event.startsWith("data: ")) {
                  const state = JSON.parse(event.slice(6)) as Room;
                  if (active) {
                    acceptRoom(state);
                    setConnected(true);
                  }
                } else if (event.startsWith("event: lines\ndata: ")) {
                  const lines = JSON.parse(event.slice(19)) as Line[];
                  if (active) setLive((all) => [...all, ...lines].slice(-300));
                } else throw Error("Room unavailable");
              }
            }
          } finally {
            await reader.cancel();
          }
        } catch {
          if (active) setConnected(false);
        }
        if (active) {
          setConnected(false);
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    })();
    return () => {
      active = false;
      controller.abort();
      setConnected(false);
    };
  }, [user, roomId, left, epoch]);
  async function enter() {
    setBusy(true);
    setError("");
    try {
      localStorage.setItem("samepage:name", name);
      if (roomId) {
        const state = await api<Room>("/rooms/" + roomId + "/join", {
          name,
          invite: inviteToken,
        });
        acceptRoom(state);
        setLeft(false);
        history.replaceState(null, "", "?room=" + roomId); // invitation stays out of requests and referrers
        // Trigger snapshot/stream effect after an initial unauthorized read.
        setEpoch((value) => value + 1);
      } else {
        const result = await api<{ room: Room; invite: string }>("/rooms", {
          name,
        });
        acceptRoom(result.room);
        setRoomId(result.room.id);
        history.replaceState(null, "", "?room=" + result.room.id);
        setInvite(
          location.origin +
            "/?room=" +
            result.room.id +
            "#invite=" +
            encodeURIComponent(result.invite),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  const me = room?.members.find((m) => m.id === user?.uid);
  const host = Boolean(room && user && room.owner === user.uid);
  const notesEpoch = room?.notes.epoch;
  useEffect(() => setLive([]), [notesEpoch]); // deleted lines must not linger in the live buffer
  useEffect(() => {
    // A stream reconnect replays the last ten minutes: show only a fresh answer, once.
    const fresh = [...live].reverse().find(
      (l) =>
        l.kind === "pip" &&
        l.first_audio_ms != null &&
        !shownLatency.current.has(l.id) &&
        Date.now() / 1000 - l.at < 30,
    );
    if (!fresh) return;
    shownLatency.current.add(fresh.id);
    setLatency({ id: fresh.id, ms: fresh.first_audio_ms! });
    const timer = setTimeout(() => setLatency(null), 9000);
    return () => clearTimeout(timer);
  }, [live]);
  const pipOn = Boolean(room?.pip?.on);
  async function setConsent(consent: boolean) {
    setSavingConsent(true);
    try {
      acceptRoom(await api<Room>("/rooms/" + roomId + "/consent", { consent }));
    } catch {
      setError("Could not update whether Pip hears you.");
    } finally {
      setSavingConsent(false);
    }
  }
  async function setPipMode(mode: "conversational" | "asked") {
    try {
      acceptRoom((await api<{ room: Room }>("/rooms/" + roomId + "/pip", { on: true, mode })).room);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change how Pip joins in.");
    }
  }
  async function switchPip(on: boolean) {
    setSavingConsent(true);
    setConfirmPip(false);
    try {
      acceptRoom((await api<{ room: Room }>("/rooms/" + roomId + "/pip", { on })).room);
      if (on && !me?.consent) await setConsent(true); // the host turning Pip on opts in
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not switch Pip.");
    } finally {
      setSavingConsent(false);
    }
  }
  const latestJob = room?.plan.jobs.filter((j) => j.status === "completed").at(-1)?.id;
  useEffect(() => {
    if (view === "plan") setSeenJob(latestJob);
  }, [view, latestJob]);
  useEffect(() => {
    if (!planNudge) return;
    const timer = setTimeout(() => setPlanNudge(false), 9000);
    return () => clearTimeout(timer);
  }, [planNudge]);
  const proposal = room?.plan.proposal;
  const waiting =
    (proposal?.status === "proposed" &&
    user &&
    proposal.voters.includes(user.uid) &&
    !proposal.votes[user.uid]
      ? 1
      : 0) +
    (room && user && room.owner === user.uid && room.plan.action?.state === "awaiting_confirmation"
      ? 1
      : 0);
  const badge = waiting || (latestJob && latestJob !== seenJob && view !== "plan" ? "new" : 0);
  const entries = room?.board.entries ?? [];
  const budget: Budget = room?.board.conflicts.length
    ? "conflict"
    : entries.some((e) => e.kind === "constraint" && e.status === "confirmed")
      ? "confirmed"
      : entries.some((e) => e.kind === "constraint")
        ? "pending"
        : "none";
  const scene =
    webgl && !still ? (
      <Suspense fallback={null}>
        <div className="scene" aria-hidden="true">
          <Scene
            destinations={
              voiceJoined
                ? entries.flatMap((e) => (e.kind === "preference" ? [e.destination] : []))
                : []
            }
            peers={voiceJoined ? peers : []}
            budget={voiceJoined ? budget : "none"}
          />
        </div>
      </Suspense>
    ) : null;
  function leaveRoom() {
    setLeavingRoom(true);
    wasJoined.current = false;
    setVoiceJoined(false);
    setPeers([]);
    void api("/rooms/" + roomId + "/leave", {})
      .then(() => {
        setLeft(true);
        setRoom(null);
        setView("room");
      })
      .catch(() => setError("Could not leave room."))
      .finally(() => setLeavingRoom(false));
  }
  // Out of the room without leaving it: voice ends as the room unmounts.
  function goHome(landing = false) {
    setHome(landing);
    wasJoined.current = false;
    setVoiceJoined(false);
    setPeers([]);
    setRoom(null);
    setRoomId("");
    setInvite("");
    setLeft(false);
    setView("room");
    history.replaceState(null, "", location.pathname);
  }
  const inRoom = room && !left;
  return (
    <div className="app" data-view={inRoom ? view : "lobby"}>
      <div className="backdrop" aria-hidden="true" />
      {error && (
        <p role="alert" className="toast alert-toast">
          {error}
          <button className="btn-link" onClick={() => setError("")}>
            Dismiss
          </button>
        </p>
      )}
      {!inRoom && home ? (
        <Home onNext={leaveHome} />
      ) : !inRoom && intro ? (
        <Intro onDone={endIntro} />
      ) : !inRoom ? (
        <main className="lobby">
          {scene}
          <div className="lobby-card">
            <p className="eyebrow">SAMEPAGE / VOICE-FIRST GROUP DECISIONS</p>
            <h1 className="display">Decide together, out loud</h1>
            <p className="lede">
              Big group plans mean many people, many needs and hard limits. Just talk it through.
              Pip, the room's AI, listens to everyone who opts in, weighs every budget, preference
              and constraint, and helps the whole group land on a decision everyone says yes to.
            </p>
            {!roomId && (
              <ul className="uses" aria-label="What you can decide">
                {USES.map(([label, live]) => (
                  <li key={label}>
                    {live ? (
                      <button
                        type="button"
                        className="use use-live"
                        onClick={() => nameInput.current?.focus()}
                      >
                        {label}
                        <span className="chip use-tag">Start now</span>
                      </button>
                    ) : (
                      <span className="use" aria-disabled="true">
                        {label}
                        <span className="chip use-tag">Coming soon</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!auth ? (
              <p role="alert">Configure VITE_FIREBASE_CONFIG to enable Firebase sign-in.</p>
            ) : !user ? (
              <p className="fine">Signing in…</p>
            ) : null}
            <form
              className="glass join-form"
              onSubmit={(e) => {
                e.preventDefault();
                void enter();
              }}
            >
              <label>
                Your display name
                <input
                  ref={nameInput}
                  required
                  maxLength={35}
                  value={name}
                  placeholder="Asha"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <button className="btn-teal btn-big" disabled={!user || busy}>
                {roomId ? "Join room" : "Create room"}
              </button>
              {roomId && (
                <button type="button" className="btn-link" onClick={() => goHome()}>
                  Create a new room instead
                </button>
              )}
            </form>
          </div>
        </main>
      ) : (
        <>
          <TopBar
            key={room.id}
            title={room.title}
            pipOn={pipOn}
            pipMode={room.pip?.mode ?? "conversational"}
            onPipMode={host ? (mode) => void setPipMode(mode) : undefined}
            hearing={ai?.hearing ?? []}
            onConsent={(consent) => void setConsent(consent)}
            connected={connected}
            members={room.members}
            uid={user?.uid ?? ""}
            invite={invite}
            view={view}
            onView={(next) => {
              setView(next);
              setPlanNudge(false);
            }}
            badge={badge}
            leaving={leavingRoom}
            onLeave={leaveRoom}
            onHome={() => goHome(true)}
            pet={
              <Pet
                uid={user?.uid ?? ""}
                host={host}
                pipOn={pipOn}
                consent={me?.consent || false}
                saving={savingConsent}
                ai={ai}
                nudge={petNudge}
                onChange={(on) => {
                  if (!host) {
                    if (!pipOn && on) setPetNudge((n) => n + 1); // explains the host switch
                    void setConsent(on);
                  } else if (on) setConfirmPip(true);
                  else void switchPip(false);
                }}
              />
            }
          />
          <AnimatePresence mode="wait" initial={false}>
            {view === "room" ? (
              <motion.main
                key="room"
                className="room"
                initial={{ opacity: 0, x: -30 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -30 }}
                transition={{ duration: 0.25 }}
              >
                {scene}
                <div className="room-grid">
                <aside className="room-side">
                  <Agenda
                    key={`agenda-${room.title}-${room.agenda}`}
                    title={room.title}
                    agenda={room.agenda}
                    host={host}
                    save={async (title, agenda) => {
                      try {
                        acceptRoom(await api<Room>("/rooms/" + room.id + "/meta", { title, agenda }));
                      } catch (e) {
                        setError(e instanceof Error ? e.message : "Could not save the agenda.");
                        throw e;
                      }
                    }}
                  />
                  <GroupNeeds view={room.private_checkins} />
                </aside>
                <div className="room-main">
                  <Heard
                    suggestions={room.suggestions ?? []}
                    answer={async (id, accept) => {
                      try {
                        acceptRoom(
                          await api<Room>("/rooms/" + room.id + "/suggestions/" + id, { accept }),
                        );
                      } catch (e) {
                        setError(e instanceof Error ? e.message : "Could not update the board.");
                      }
                    }}
                  />
                {user && me?.active && voiceJoined ? (
                  <DecisionBoard
                    key={`board-${room.id}`}
                    part="hero"
                    board={room.board}
                    members={room.members}
                    uid={user.uid}
                    owner={room.owner}
                    update={async (body) =>
                      acceptRoom(await api<Room>("/rooms/" + room.id + "/board", body))
                    }
                  />
                ) : (
                  <div className="gate">
                    <div className="ghost-cards" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </div>
                    <div className="faces" aria-hidden="true">
                      {room.members
                        .filter((m) => m.online)
                        .map((m) => (
                          <span key={m.id} className={`avatar tone-${tone(m.id)}`}>
                            {initials(m.name)}
                          </span>
                        ))}
                    </div>
                    <p className="display">
                      {room.members.filter((m) => m.online).length} here, ready to decide
                    </p>
                    <p className="lede">Join voice to open the decision board.</p>
                  </div>
                )}
                </div>
                <aside className="room-side">
                  <Tracker board={room.board} plan={room.plan} />
                  <Consensus board={room.board} />
                </aside>
                </div>
              </motion.main>
            ) : view === "notes" ? (
              <motion.main
                key="notes"
                className="notes-page"
                initial={{ opacity: 0, x: 30 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 30 }}
                transition={{ duration: 0.25 }}
              >
                {user && me?.active && (
                  <Notes
                    roomId={room.id}
                    user={user}
                    host={host}
                    members={room.members}
                    summary={room.notes.summary}
                    epoch={room.notes.epoch}
                    live={live}
                  />
                )}
              </motion.main>
            ) : (
              <motion.main
                key="plan"
                className="plan"
                initial={{ opacity: 0, x: 30 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 30 }}
                transition={{ duration: 0.25 }}
              >
                {user && me?.active && (
                  <Planning
                    key={`plan-${room.id}`}
                    plan={room.plan}
                    members={room.members}
                    uid={user.uid}
                    owner={room.owner}
                    update={async (body) =>
                      acceptRoom(await api<Room>("/rooms/" + room.id + "/plan", body))
                    }
                    privateView={room.private_checkins}
                    extras={
                      <>
                        <Enquiries
                          enquiries={room.enquiries}
                          proposalRevision={
                            room.plan.proposal?.status === "approved"
                              ? room.plan.proposal.revision
                              : null
                          }
                          canDraft={room.plan.proposal?.status === "approved"}
                          members={room.members}
                          uid={user.uid}
                          isOwner={user.uid === room.owner}
                          update={async (body) =>
                            acceptRoom(
                              await api<Room>("/rooms/" + room.id + "/enquiries", body),
                            )
                          }
                        />
                        <CheckIn
                          key={`checkin-${room.id}`}
                          call={(method, path, body) =>
                            api("/rooms/" + room.id + "/checkin" + path, body, method)
                          }
                        />
                      </>
                    }
                    proposals={
                      <DecisionBoard
                        key={`proposals-${room.id}`}
                        part="proposals"
                        board={room.board}
                        members={room.members}
                        uid={user.uid}
                        owner={room.owner}
                        update={async (body) =>
                          acceptRoom(await api<Room>("/rooms/" + room.id + "/board", body))
                        }
                      />
                    }
                  />
                )}
              </motion.main>
            )}
          </AnimatePresence>
          {confirmPip && (
            <div className="modal" role="dialog" aria-modal="true" aria-labelledby="pip-on-title">
              <div className="modal-card">
                <h2 id="pip-on-title">Turn on Pip for this room?</h2>
                <ul className="fine">
                  <li>Pip writes down what people say, but only people who tap “Let Pip hear me”.</li>
                  <li>Everyone sees when Pip is on and who it hears.</li>
                  <li>Talk to Pip by name (“Pip, …”) and it answers out loud. It may also add a useful point; you can switch that off.</li>
                  <li>Notes are kept for 30 days. You can delete them at any time.</li>
                </ul>
                <button className="btn-teal" onClick={() => void switchPip(true)}>
                  Turn on Pip
                </button>{" "}
                <button className="btn-ghost" onClick={() => setConfirmPip(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {pipOn && me && !me.consent && !askLater && (
            <p role="status" className="toast optin">
              Pip is on in this room. It only hears people who opt in.
              <button className="btn-teal btn-small" onClick={() => void setConsent(true)}>
                Let Pip hear me
              </button>
              <button className="btn-link" onClick={() => setAskLater(true)}>
                Not now
              </button>
            </p>
          )}
          {latency && (
            <p role="status" className="toast latency-toast">
              Pip's first word came {seconds(latency.ms)} after the question
            </p>
          )}
          {planNudge && view === "room" && (
            <p role="status" className="toast">
              Voice ended. Pick up where you left off.
              <button
                className="btn-light btn-small"
                onClick={() => {
                  setView("plan");
                  setPlanNudge(false);
                }}
              >
                See the plan
              </button>
            </p>
          )}
          {user && me?.active && !leavingRoom && (
            <Voice
              pipOn={pipOn}
              ai={ai}
              key={`voice-${room.id}`}
              roomId={room.id}
              user={user}
              members={room.members}
              onJoined={(joined) => {
                if (wasJoined.current && !joined) setPlanNudge(true);
                wasJoined.current = joined;
                setVoiceJoined(joined);
              }}
              onPeers={setPeers}
              onAiState={setAi}
            />
          )}
        </>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
