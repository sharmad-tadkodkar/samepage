import { useEffect, useRef, useState } from "react";

import { Room, RoomEvent } from "livekit-client";
import "./style.css";

async function post<T>(
  path: string,
  body: object = {},
  session?: string,
): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: session } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json();
  if (!response.ok) {
    // Only the backend's configuration errors are safe to display verbatim.
    throw new Error(
      response.status === 503 && typeof data.detail === "string"
        ? data.detail
        : "Backend request failed. Check the local server.",
    );
  }
  return data;
}

export default function Diagnostics() {
  const [health, setHealth] = useState("Checking backend…");
  const [connection, setConnection] = useState("Not connected");
  const [busy, setBusy] = useState(false);
  const room = useRef<Room | null>(null);
  const membership = useRef<{ path: string; session: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/health", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    })
      .then(async (response) => {
        if (!response.ok || (await response.json()).status !== "ok")
          throw new Error();
        setHealth("Backend healthy");
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setHealth("Backend unavailable. Start the local API.");
      });
    return () => {
      controller.abort();
      void room.current?.disconnect();
    };
  }, []);

  async function connect() {
    setBusy(true);
    setConnection("Connecting…");
    let candidate: Room | null = null;
    try {
      // Reuse the existing local demo's token authorization; no new room API.
      if (!membership.current) {
        const created = await post<{ code: string }>("/api/rooms");
        const path = `/api/rooms/${encodeURIComponent(created.code)}`;
        const joined = await post<{ session: string }>(`${path}/join`, {
          name: "Phase 0 smoke client",
        });
        membership.current = { path, session: joined.session };
      }
      const { path, session } = membership.current;
      const credentials = await post<{ url: string; token: string }>(
        `${path}/voice`,
        {},
        session,
      );
      candidate = new Room();
      room.current = candidate;
      candidate.on(RoomEvent.Disconnected, () => {
        room.current = null;
        setConnection("Disconnected");
      });
      await candidate.connect(credentials.url, credentials.token, {
        autoSubscribe: false,
        maxRetries: 0,
        websocketTimeout: 10_000,
        peerConnectionTimeout: 10_000,
      });
      setConnection("LiveKit connected — microphone off");
    } catch (error) {
      await candidate?.disconnect();
      room.current = null;
      setConnection(
        candidate
          ? "LiveKit connection failed. Check credentials and network."
          : error instanceof Error
            ? error.message
            : "Connection failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <p className="eyebrow">SAMEPAGE / PHASE 0</p>
      <h1>Connection check</h1>
      <p>A local foundation check. No microphone or camera is requested.</p>
      <section aria-label="Backend health">
        <h2>Control API</h2>
        <p role="status">{health}</p>
      </section>
      <section aria-label="LiveKit connection">
        <h2>Media connection</h2>
        <p role="status">{connection}</p>
        <button
          disabled={busy || room.current !== null}
          onClick={() => void connect()}
        >
          Test LiveKit connection
        </button>
        <button
          disabled={busy || room.current === null}
          onClick={() => void room.current?.disconnect()}
        >
          Disconnect
        </button>
      </section>
      <p>
        Gemini is tested separately from the backend terminal. This page does
        not claim AI connectivity.
      </p>
    </main>
  );
}
