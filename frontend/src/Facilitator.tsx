import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent } from "livekit-client";
import type { User } from "firebase/auth";

const agentId = "samepage-ai";
type AgentState = {
  state: string;
  speaker?: string;
  generation?: number;
  metrics?: Record<string, number>;
};

export default function Facilitator({
  room,
  roomId,
  user,
  consent,
  members,
  muteAgentPlayback,
}: {
  muteAgentPlayback: () => void;
  room: Room | null;
  roomId: string;
  user: User;
  consent: boolean;
  members: { id: string; name: string }[];
}) {
  const [state, setState] = useState<AgentState>({ state: "disconnected" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ownTurn = useRef<number | null>(null);
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    const update = () => {
      const raw =
        room?.remoteParticipants.get(agentId)?.attributes["samepage.ai"];
      try {
        setState(raw ? JSON.parse(raw) : { state: "disconnected" });
      } catch {
        setState({ state: "error" });
      }
    };
    update();
    room?.on(RoomEvent.ParticipantAttributesChanged, update);
    room?.on(RoomEvent.ParticipantConnected, update);
    room?.on(RoomEvent.ParticipantDisconnected, update);
    return () => {
      room?.off(RoomEvent.ParticipantAttributesChanged, update);
      room?.off(RoomEvent.ParticipantConnected, update);
      room?.off(RoomEvent.ParticipantDisconnected, update);
      ownTurn.current = null;
    };
  }, [room]);
  useEffect(() => {
    if (!consent && ownTurn.current !== null && room) {
      ownTurn.current = null;
      muteAgentPlayback();
      void room.localParticipant
        .performRpc({
          destinationIdentity: agentId,
          method: "samepage.ai",
          payload: JSON.stringify({ action: "cancel" }),
          responseTimeout: 8000,
        })
        .catch(() => {});
    }
  }, [consent, room]);
  useEffect(() => {
    if (state.state !== "disconnected") {
      setRequested(false);
      return;
    }
    if (!requested || state.state !== "disconnected") return;
    const timer = setTimeout(() => {
      setError("AI worker has not joined. Start the worker, then retry.");
      setRequested(false);
    }, 20000);
    return () => clearTimeout(timer);
  }, [requested, state.state]);
  async function start() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/rooms/${encodeURIComponent(roomId)}/agent`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + (await user.getIdToken()),
            "Content-Type": "application/json",
          },
          body: "{}",
          signal: AbortSignal.timeout(15000),
        },
      );
      if (!response.ok)
        throw Error(
          "Could not start AI. Check consent and worker availability.",
        );
      setRequested(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI unavailable.");
    } finally {
      setBusy(false);
    }
  }
  async function control(action: "begin" | "commit" | "cancel" | "stop") {
    if (!room) return;
    if (action !== "commit") muteAgentPlayback();
    setBusy(true);
    setError("");
    try {
      const result = JSON.parse(
        await room.localParticipant.performRpc({
          destinationIdentity: agentId,
          method: "samepage.ai",
          payload: JSON.stringify({
            action,
            ...(action === "commit" ? { generation: ownTurn.current } : {}),
          }),
          responseTimeout: 15000,
        }),
      );
      if (action === "begin") ownTurn.current = result.generation;
      if (action === "stop" || action === "cancel") ownTurn.current = null;
    } catch {
      setError(
        "AI control failed. Check consent, active speaker and connection; then retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  const connected = state.state !== "disconnected";
  return (
    <section aria-label="AI facilitator">
      <h2>AI facilitator</h2>
      <p role="status" data-agent-metrics={JSON.stringify(state.metrics)}>
        AI {state.state}
        {requested && !connected ? " — waiting for worker" : ""}
      </p>
      <p>
        AI hears only the consenting person who selects Talk to AI. Wait for
        listening, speak, then select Send turn. Other human audio continues.
        Each new turn starts fresh; AI does not remember earlier turns.
      </p>
      {state.speaker && (
        <p>
          Selected speaker:{" "}
          {members.find((m) => m.id === state.speaker)?.name || "Participant"}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        disabled={!room || !consent || busy || connected}
        onClick={() => void start()}
      >
        Start AI
      </button>
      <button
        disabled={
          !room || !consent || !connected || busy || state.state === "listening"
        }
        onClick={() => void control("begin")}
      >
        Talk to AI
      </button>
      <button
        disabled={
          !consent ||
          busy ||
          state.state !== "listening" ||
          state.speaker !== user.uid
        }
        onClick={() => void control("commit")}
      >
        Send turn
      </button>
      <button
        disabled={!connected || busy}
        onClick={() => void control("cancel")}
      >
        Interrupt AI
      </button>
      <button
        disabled={!connected || busy}
        onClick={() => void control("stop")}
      >
        Stop AI
      </button>
    </section>
  );
}
