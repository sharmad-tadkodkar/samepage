import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { User } from "firebase/auth";
import { Icon } from "./ui";

export type Line = {
  id: string;
  uid: string;
  name: string;
  kind: "speech" | "pip";
  text: string;
  at: number;
  question?: string;
  asker?: string;
  cites?: string[];
  first_audio_ms?: number; // server-measured: end of the question to Pip's first audio
  sources?: { title: string; uri: string; maps?: boolean }[];
};
/** "2.3 s" for the latency chip. */
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
type Part = { id: string; start: number; end: number; text: string };
type Usage = {
  lines: { unit: string; quantity: number; usd: number | null; source: string | null; checked: string | null }[];
  usd: number;
  unpriced: string[];
} | null;

/** A Notes card that folds open and shut; each one remembers its state. */
function Fold({ id, label, title, open, className, children }: {
  id: string;
  label: string;
  title: string;
  open: boolean;
  className: string;
  children: ReactNode;
}) {
  const key = "samepage.notes." + id;
  const [shown] = useState(() => {
    const saved = localStorage.getItem(key);
    return saved === null ? open : saved === "1";
  });
  return (
    <section className={className} aria-label={label}>
      <details open={shown} onToggle={(e) => localStorage.setItem(key, e.currentTarget.open ? "1" : "0")}>
        <summary className="fold">
          <h2 className="eyebrow">{title}</h2>
        </summary>
        {children}
      </details>
    </section>
  );
}

const clock = (at: number) =>
  new Date(at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Meeting notes: live transcript, Pip's answers with cited lines, summaries,
 * deletion controls and (for the host) metered usage. */
export default function Notes({
  roomId,
  user,
  host,
  members,
  summary,
  epoch,
  live,
}: {
  roomId: string;
  user: User;
  host: boolean;
  members: { id: string; name: string }[];
  summary: string;
  epoch: number;
  live: Line[];
}) {
  const [loaded, setLoaded] = useState<Line[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [usage, setUsage] = useState<Usage>(null);
  const [confirm, setConfirm] = useState<"mine" | "all" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function call(method: string, path = "") {
    const response = await fetch(`/api/v1/rooms/${encodeURIComponent(roomId)}/notes${path}`, {
      method,
      headers: { Authorization: "Bearer " + (await user.getIdToken()) },
      signal: AbortSignal.timeout(20000),
    });
    const data = await response.json();
    if (!response.ok) throw Error(typeof data.detail === "string" ? data.detail : "Notes unavailable.");
    return data;
  }
  useEffect(() => {
    let active = true;
    call("GET", "?limit=200")
      .then((data) => {
        if (!active) return;
        setLoaded(data.lines);
        setParts(data.summaries);
        setUsage(data.usage);
      })
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [roomId, epoch]);
  const lines = useMemo(() => {
    const byId = new Map<string, Line>();
    const floor = loaded[0]?.at ?? 0;
    for (const line of [...loaded, ...live.filter((l) => l.at >= floor)]) byId.set(line.id, line);
    return [...byId.values()].sort((a, b) => a.at - b.at);
  }, [loaded, live]);
  const name = (id?: string) => members.find((m) => m.id === id)?.name || "Someone";
  async function remove(which: "mine" | "all") {
    setBusy(true);
    setError("");
    try {
      await call("DELETE", which === "mine" ? "/mine" : "");
      setLoaded((all) => (which === "all" ? [] : all.filter((l) => l.uid !== user.uid)));
      setConfirm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="notes">
      <aside className="notes-side">
        <Fold id="summary" label="Meeting summary" title="Summary" open className="glass note-card">
          <p className="summary">{summary || "Pip summarises every five minutes of conversation."}</p>
          {parts.length > 1 && (
            <details>
              <summary className="fine">Summaries by part ({parts.length})</summary>
              {parts.map((p) => (
                <p key={p.id} className="fine">
                  <b>
                    {clock(p.start)}–{clock(p.end)}
                  </b>{" "}
                  {p.text}
                </p>
              ))}
            </details>
          )}
        </Fold>
        {host && usage && (
          <Fold id="usage" label="Pip usage" title="Pip usage in this room" open={false} className="glass note-card">
            {!usage.lines.length && <p className="fine">Nothing metered yet.</p>}
            <ul className="usage">
              {usage.lines.map((l) => (
                <li key={l.unit}>
                  <span>{l.unit}</span>
                  <span>{l.quantity.toLocaleString()}</span>
                  <span>{l.usd === null ? "unpriced" : `$${l.usd.toFixed(4)}`}</span>
                </li>
              ))}
            </ul>
            <p className="fine">
              ≈ ${usage.usd.toFixed(2)} at list prices
              {usage.unpriced.length ? `, plus ${usage.unpriced.length} unpriced units` : ""}. Your
              Google Cloud and LiveKit bills are the source of truth.
            </p>
          </Fold>
        )}
        <Fold id="data" label="Your data" title="Your data" open={false} className="glass note-card">
          <p className="fine">Notes auto-delete after 30 days. Only room members can read them.</p>
          {confirm ? (
            <div className="sheet">
              <p className="fine">
                {confirm === "mine"
                  ? "Delete everything you said, and Pip's answers to you? This can't be undone."
                  : "Delete the whole transcript and every summary for everyone? This can't be undone."}
              </p>
              <button className="btn-coral btn-small" disabled={busy} onClick={() => void remove(confirm)}>
                Delete
              </button>{" "}
              <button className="btn-ghost btn-small" onClick={() => setConfirm(null)}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="row">
              <button className="btn-ghost btn-small" onClick={() => setConfirm("mine")}>
                Delete my lines
              </button>
              {host && (
                <button className="btn-ghost btn-small" onClick={() => setConfirm("all")}>
                  Delete all notes
                </button>
              )}
            </div>
          )}
        </Fold>
        {error && <p role="alert" className="fine notes-error">{error}</p>}
      </aside>
      <Fold id="transcript" label="Transcript" title="Transcript" open className="transcript glass">
        <p className="fine">Pip's answers may include Google Maps information.</p>
        {lines.length === 0 ? (
          <p className="fine">
            Nothing yet. When the host turns Pip on, it writes down what people who opted in say.
          </p>
        ) : (
          <ol>
            {lines.map((line) =>
              line.kind === "pip" ? (
                <li key={line.id} id={`line-${line.id}`} className="qa" aria-label="Pip answer">
                  <p className="fine">
                    <time>{clock(line.at)}</time>{" "}
                    {line.asker ? `${name(line.asker)} asked: ${line.question}` : "Pip joined in"}
                    {line.first_audio_ms != null && (
                      <span
                        className="latency-chip"
                        title="Measured on the server from the end of the question to the first sound of Pip's answer"
                      >
                        first word in {seconds(line.first_audio_ms)}
                      </span>
                    )}
                  </p>
                  <p>
                    <Icon name="sparkle" /> <b>Pip:</b> {line.text}
                  </p>
                  {!!line.cites?.length && (
                    <p className="fine">
                      From:{" "}
                      {line.cites.map((id) => {
                        const cited = lines.find((l) => l.id === id);
                        return cited ? (
                          <a key={id} href={`#line-${id}`} className="cite">
                            {cited.name} {clock(cited.at)}
                          </a>
                        ) : null;
                      })}
                    </p>
                  )}
                  {!!line.sources?.length && (
                    <p className="fine sources-row">
                      Sources:{" "}
                      {line.sources.map((s) => (
                        <a key={s.uri} href={s.uri} target="_blank" rel="noreferrer" className="cite">
                          {s.maps ? (
                            <>
                              {s.title} ·{" "}
                              <span translate="no" className="maps-label">
                                Google Maps
                              </span>
                            </>
                          ) : (
                            s.title
                          )}
                        </a>
                      ))}
                    </p>
                  )}
                </li>
              ) : (
                <li key={line.id} id={`line-${line.id}`} data-line-speaker={line.uid}>
                  <time>{clock(line.at)}</time> <b>{line.name}</b> {line.text}
                </li>
              ),
            )}
          </ol>
        )}
      </Fold>
    </div>
  );
}
