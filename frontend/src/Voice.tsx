import { useEffect, useRef, useState } from "react";
import {
  ConnectionState,
  createLocalAudioTrack,
  LocalAudioTrack,
  Participant,
  RemoteTrack,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";
import type { User } from "firebase/auth";
import type { AiState } from "./Pet";
import { Icon, initials, tone } from "./ui";

const PIP = "samepage-ai";

type Props = {
  roomId: string;
  user: User;
  members: { id: string; name: string }[];
  pipOn: boolean;
  ai: AiState | null;
  onJoined?: (joined: boolean) => void;
  onPeers?: (peers: Peer[]) => void;
  onAiState?: (state: AiState | null) => void;
};
export type Peer = { id: string; muted: boolean; speaking: boolean };
type Session = {
  room: Room;
  mic?: LocalAudioTrack;
  abort: AbortController;
  playback: Map<
    string,
    { track: RemoteTrack; element: HTMLMediaElement; identity: string }
  >;
};

function removePlayback(current: Session, sid: string) {
  const item = current.playback.get(sid);
  if (!item) return;
  item.track.detach(item.element);
  item.element.remove();
  current.playback.delete(sid);
}

export default function Voice({
  roomId,
  user,
  members,
  pipOn,
  ai,
  onJoined,
  onPeers,
  onAiState,
}: Props) {
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const session = useRef<Session | null>(null),
    audio = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("Voice disconnected"),
    [error, setError] = useState("");
  const [joined, setJoined] = useState(false),
    [busy, setBusy] = useState(false),
    [muted, setMuted] = useState(false),
    [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [peers, setPeers] = useState<Peer[]>([]);
  useEffect(() => onJoined?.(joined), [joined]);
  useEffect(() => onPeers?.(peers), [peers]);
  const pipHere = peers.some((p) => p.id === PIP);
  // While Pip is on but not in the call, people in voice bring it in; the server
  // dedupes dispatches, so every client retrying every 20 s is safe.
  useEffect(() => {
    if (!joined || !pipOn || pipHere) return;
    const bring = async () => {
      await fetch(`/api/v1/rooms/${encodeURIComponent(roomId)}/agent`, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + (await user.getIdToken()),
          "Content-Type": "application/json",
        },
        body: "{}",
      }).catch(() => {});
    };
    const first = setTimeout(bring, 500);
    const again = setInterval(bring, 20000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [joined, pipOn, pipHere]);
  async function hush() {
    const room = session.current?.room;
    const sid = room?.remoteParticipants.get(PIP)?.sid;
    if (!room || !sid) return;
    // The worker ignores RPCs not addressed to its current session (see voice_agent.py).
    await room.localParticipant
      .performRpc({
        destinationIdentity: PIP,
        method: "samepage.ai",
        payload: JSON.stringify({ action: "hush", to: sid }),
        responseTimeout: 8000,
      })
      .catch(() => setError("Could not stop Pip. Say “Pip, stop” instead."));
  }

  function dispose(current: Session) {
    current.abort.abort();
    current.mic?.stop();
    current.room.removeAllListeners();
    for (const sid of current.playback.keys()) removePlayback(current, sid);
    void current.room.disconnect(true);
  }
  function leave() {
    setActiveRoom(null);
    const current = session.current;
    session.current = null;
    if (current) dispose(current);
    audio.current?.replaceChildren();
    onAiState?.(null);
    setJoined(false);
    setBusy(false);
    setMuted(false);
    setPeers([]);
    setPlaybackBlocked(false);
    setStatus("Voice disconnected");
  }
  useEffect(() => {
    const end = () => {
      const current = session.current;
      session.current = null;
      if (current) dispose(current);
    };
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      end();
    };
  }, []);

  async function join() {
    if (session.current) return;
    setError("");
    setBusy(true);
    setStatus("Requesting microphone…");
    const current: Session = {
      room: new Room({ stopLocalTrackOnUnpublish: true }),
      abort: new AbortController(),
      playback: new Map(),
    };
    session.current = current;
    const valid = () => session.current === current;
    const update = () => {
      if (!valid()) return;
      const all: Participant[] = [
        current.room.localParticipant,
        ...current.room.remoteParticipants.values(),
      ];
      setPeers(
        all.map((p) => ({
          id: p.identity,
          muted: !p.isMicrophoneEnabled,
          speaking: p.isSpeaking && p.isMicrophoneEnabled,
        })),
      );
      setMuted(!current.room.localParticipant.isMicrophoneEnabled);
      const raw = current.room.remoteParticipants.get(PIP)?.attributes["samepage.ai"];
      try {
        onAiState?.(raw ? JSON.parse(raw) : { state: "off", hearing: [] });
      } catch {
        onAiState?.({ state: "off", hearing: [] });
      }
    };
    try {
      if (!window.isSecureContext || !navigator.mediaDevices)
        throw new DOMException("Secure context required", "SecurityError");
      // Own the capture track even while permission/connect/publish is pending.
      const mic = await createLocalAudioTrack({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      });
      current.mic = mic;
      if (!valid()) {
        mic.stop();
        return;
      }
      const response = await fetch(
        `/api/v1/rooms/${encodeURIComponent(roomId)}/voice`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + (await user.getIdToken()),
            "Content-Type": "application/json",
          },
          body: "{}",
          signal: AbortSignal.any([
            current.abort.signal,
            AbortSignal.timeout(15000),
          ]),
        },
      );
      if (!response.ok) {
        const data = await response.json();
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Voice authorization failed.",
        );
      }
      const credentials: { url: string; token: string } = await response.json();
      if (!valid()) return;
      current.room.on(
        RoomEvent.TrackSubscribed,
        (track, publication, participant) => {
          if (
            !valid() ||
            track.kind !== Track.Kind.Audio ||
            publication.source !== Track.Source.Microphone
          )
            return;
          // Track detach can happen inside the SDK before unsubscribe is emitted.
          // Keep ownership of DOM elements, including across a participant rejoin.
          for (const [sid, item] of current.playback) {
            if (item.identity === participant.identity)
              removePlayback(current, sid);
          }
          const element = track.attach();
          element.dataset.participant = participant.identity;
          element.dataset.track = publication.trackSid;
          audio.current?.append(element);
          current.playback.set(publication.trackSid, {
            track,
            element,
            identity: participant.identity,
          });
          update();
        },
      );
      current.room.on(RoomEvent.TrackUnsubscribed, (_track, publication) => {
        removePlayback(current, publication.trackSid);
        update();
      });
      current.room.on(RoomEvent.ParticipantDisconnected, (participant) => {
        for (const [sid, item] of current.playback) {
          if (item.identity === participant.identity)
            removePlayback(current, sid);
        }
        update();
      });
      for (const event of [
        RoomEvent.ParticipantConnected,
        RoomEvent.ParticipantAttributesChanged,
        RoomEvent.ActiveSpeakersChanged,
        RoomEvent.TrackMuted,
        RoomEvent.TrackUnmuted,
        RoomEvent.LocalTrackPublished,
        RoomEvent.LocalTrackUnpublished,
      ])
        current.room.on(event, update);
      current.room.on(RoomEvent.ConnectionStateChanged, (state) => {
        if (valid())
          setStatus(
            state === ConnectionState.Reconnecting
              ? "Voice reconnecting…"
              : state === ConnectionState.Connected
                ? "Voice connected"
                : "Voice connecting…",
          );
      });
      current.room.on(RoomEvent.SignalReconnecting, () => {
        if (valid()) setStatus("Voice reconnecting…");
      });
      current.room.on(RoomEvent.Reconnected, () => {
        if (valid()) {
          setStatus("Voice connected");
          update();
        }
      });
      current.room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (valid()) setPlaybackBlocked(!current.room.canPlaybackAudio);
      });
      current.room.on(RoomEvent.TrackSubscriptionFailed, () => {
        if (valid())
          setError(
            "An audio track could not be received. Leave voice and try joining again.",
          );
      });
      current.room.on(RoomEvent.Disconnected, () => {
        if (valid()) {
          leave();
          setError(
            "Voice disconnected. Join again to reconnect. Another tab using your identity may have joined.",
          );
        }
      });
      setStatus("Voice connecting…");
      await current.room.connect(credentials.url, credentials.token, {
        autoSubscribe: true,
        websocketTimeout: 10000,
        peerConnectionTimeout: 10000,
        maxRetries: 1,
      });
      if (!valid()) return;
      await current.room.localParticipant.publishTrack(mic, {
        source: Track.Source.Microphone,
      });
      if (!valid()) return;
      await current.room.startAudio().catch(() => {
        if (valid()) setPlaybackBlocked(true);
      });
      if (valid()) {
        setJoined(true);
        setActiveRoom(current.room);
        setStatus("Voice connected");
        update();
      }
    } catch (e) {
      if (valid()) {
        const message =
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "Microphone permission denied. Allow microphone access in your browser, then join again."
            : e instanceof DOMException && e.name === "NotFoundError"
              ? "No microphone found. Connect a microphone and try again."
              : e instanceof DOMException && e.name === "SecurityError"
                ? "Microphone access requires HTTPS or localhost."
                : e instanceof Error && e.message.startsWith("Set LIVEKIT_")
                  ? e.message
                  : "Could not join voice. Check microphone availability, room membership and network, then retry.";
        leave();
        setError(message);
      }
    } finally {
      if (!valid()) dispose(current);
      else setBusy(false);
    }
  }
  async function toggleMute() {
    const current = session.current;
    if (!current?.mic || busy) return;
    setBusy(true);
    setError("");
    try {
      if (current.mic.isMuted) await current.mic.unmute();
      else await current.mic.mute();
      if (session.current === current) setMuted(current.mic.isMuted);
    } catch {
      if (session.current === current)
        setError("Could not change microphone state. Leave voice and retry.");
    } finally {
      if (session.current === current) setBusy(false);
    }
  }
  const label = (id: string) =>
    id === PIP
      ? "Pip"
      : members.find((m) => m.id === id)?.name || "Participant";
  const connecting = busy && !joined;
  return (
    <section aria-label="Voice room" className="dock glass">
      <h2 className="sr-only">Room audio</h2>
      {peers.length > 0 && (
        <ul className="avatars" aria-label="Voice participants">
          {peers.map((p) => (
            <li
              key={p.id}
              className={`avatar tone-${p.id === PIP ? "ai" : tone(p.id)}`}
              title={label(p.id) + (ai?.hearing.includes(p.id) ? " · heard by Pip" : "")}
              data-voice-participant={p.id}
              data-speaking={p.speaking}
              data-muted={p.muted}
              data-heard={Boolean(ai?.hearing.includes(p.id))}
            >
              <span aria-hidden="true">{p.id === PIP ? "Pip" : initials(label(p.id))}</span>
              <span className="sr-only">
                {label(p.id)}
                {p.id === user.uid ? " (you)" : ""} ·{" "}
                {p.muted ? "microphone muted" : p.speaking ? "speaking" : "microphone on"}
                {ai?.hearing.includes(p.id) ? " · heard by Pip" : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="dock-col">
        <button
          className={joined ? "btn-rose" : connecting ? "btn-ghost" : "btn-teal"}
          onClick={() => (joined || connecting ? leave() : void join())}
        >
          <Icon name={joined || connecting ? "leave" : "headphones"} />
          {joined ? "Leave voice" : connecting ? "Cancel voice connection" : "Join voice"}
        </button>
        <span className="caption" role="status">
          {status}
        </span>
      </div>
      {joined && (
        <button
          className={muted ? "btn-rose btn-icon" : "btn-ghost btn-icon"}
          disabled={busy}
          aria-label={muted ? "Unmute microphone" : "Mute microphone"}
          title={muted ? "Unmute microphone" : "Mute microphone"}
          onClick={() => void toggleMute()}
        >
          <Icon name={muted ? "micOff" : "mic"} />
        </button>
      )}
      {playbackBlocked && (
        <button
          className="btn-amber"
          onClick={() => {
            void session.current?.room
              .startAudio()
              .then(() => setPlaybackBlocked(false))
              .catch(() =>
                setError("Audio playback is blocked. Check browser sound settings."),
              );
          }}
        >
          <Icon name="speaker" />
          Enable audio playback
        </button>
      )}
      <div ref={audio} data-testid="remote-audio" />
      {ai?.state === "speaking" && (
        <button className="btn-coral" onClick={() => void hush()}>
          <Icon name="stop" />
          Stop Pip
        </button>
      )}
      {error && (
        <p role="alert" className="dock-alert">
          {error}
        </p>
      )}
    </section>
  );
}
