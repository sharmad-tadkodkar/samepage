import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  signInAnonymously,
  browserLocalPersistence,
  setPersistence,
  type User,
} from "firebase/auth";
import Diagnostics from "./Diagnostics";
import DecisionBoard, { type Board } from "./DecisionBoard";
import Planning, { type Plan } from "./Planning";
import Voice from "./Voice";
import "./style.css";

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
  members: Member[];
  board: Board;
  plan: Plan;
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
  const acceptRoom = (next: Room) =>
    setRoom((previous) =>
      previous?.id === next.id && previous.revision > next.revision
        ? previous
        : next,
    );
  async function api<T>(path: string, body?: object): Promise<T> {
    if (!auth?.currentUser) throw Error("Sign in is unavailable.");
    const response = await fetch("/api/v1" + path, {
      method: body ? "POST" : "GET",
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
  return (
    <main>
      <p className="eyebrow">SAMEPAGE / ROOMS</p>
      <h1>A shared place to decide</h1>
      {!auth ? (
        <p role="alert">
          Configure VITE_FIREBASE_CONFIG to enable Firebase sign-in.
        </p>
      ) : !user ? (
        <p>Signing in…</p>
      ) : null}
      {error && <p role="alert">{error}</p>}
      {!room || left ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void enter();
          }}
        >
          <label>
            Your display name{" "}
            <input
              required
              maxLength={35}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button disabled={!user || busy}>
            {roomId ? "Join room" : "Create room"}
          </button>
        </form>
      ) : (
        <>
          <section>
            <h2>Travel room</h2>
            <p role="status">
              {connected ? "Room synced" : "Connecting to room…"}
            </p>
            <ul>
              {room.members.map((m) => (
                <li key={m.id}>
                  {m.name} · {m.role} ·{" "}
                  {m.online ? "online" : m.active ? "offline" : "left"}
                  {m.id === user?.uid ? " (you)" : ""}
                </li>
              ))}
            </ul>
            {invite && (
              <>
                <label>
                  Invitation link <input readOnly value={invite} />
                </label>
                <p>
                  Share this private link with your group. Save it now; it is
                  only shown when the room is created.
                </p>
              </>
            )}
          </section>
          {user && me?.active && !leavingRoom && (
            <Voice
              consent={me.consent}
              key={`voice-${room.id}`}
              roomId={room.id}
              user={user}
              members={room.members}
            />
          )}
          <section>
            <h2>AI listening consent</h2>
            <p>
              Human voice is independent of AI. Enable consent to use Talk to
              AI.
            </p>
            <label>
              <input
                type="checkbox"
                disabled={savingConsent}
                checked={me?.consent || false}
                onChange={(e) => {
                  setSavingConsent(true);
                  void api<Room>("/rooms/" + roomId + "/consent", {
                    consent: e.target.checked,
                  })
                    .then(acceptRoom)
                    .catch(() => setError("Could not update consent."))
                    .finally(() => setSavingConsent(false));
                }}
              />{" "}
              Allow AI listening when available
            </label>
          </section>
          {user && me?.active && (
            <DecisionBoard
              key={`board-${room.id}`}
              board={room.board}
              members={room.members}
              uid={user.uid}
              owner={room.owner}
              update={async (body) =>
                acceptRoom(
                  await api<Room>("/rooms/" + room.id + "/board", body),
                )
              }
            />
          )}
          {user && me?.active && (
            <Planning
              key={`plan-${room.id}`}
              plan={room.plan}
              members={room.members}
              uid={user.uid}
              owner={room.owner}
              update={async (body) =>
                acceptRoom(
                  await api<Room>("/rooms/" + room.id + "/plan", body),
                )
              }
            />
          )}
          <button
            onClick={() => {
              setLeavingRoom(true);
              void api("/rooms/" + roomId + "/leave", {})
                .then(() => {
                  setLeft(true);
                  setRoom(null);
                })
                .catch(() => setError("Could not leave room."))
                .finally(() => setLeavingRoom(false));
            }}
          >
            Leave room
          </button>
        </>
      )}
      <p>
        <a href="/diagnostics">Phase 0 connection checks</a>
      </p>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  location.pathname === "/diagnostics" ? <Diagnostics /> : <App />,
);
