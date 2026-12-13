import { useEffect, useState } from "react";

type Share = "private" | "anonymous";
type Item = {
  id: string;
  kind: string;
  text: string;
  budget_ceiling_inr?: number | null;
  share: Share;
  status: "pending" | "saved";
};
type Mine = {
  items: Item[];
  turns: { role: "user" | "model"; text: string }[];
};

const KIND: Record<string, string> = {
  budget_ceiling_inr: "Budget ceiling",
  non_negotiable: "Must-have",
  comfort: "Comfort",
  concern: "Concern",
  unavailable_dates: "Can't do",
};

/** Private one-to-one chat with Pip. Only you see this; the group sees counts only. */
export default function CheckIn({
  call,
}: {
  call: (method: string, path: string, body?: object) => Promise<Mine>;
}) {
  const [mine, setMine] = useState<Mine | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shares, setShares] = useState<Record<string, Share>>({});

  async function run(method: string, path: string, body?: object) {
    setBusy(true);
    setError("");
    try {
      setMine(await call(method, path, body));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check-in unavailable.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run("GET", "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const label = (i: Item) =>
    i.kind === "budget_ceiling_inr" && i.budget_ceiling_inr
      ? `Up to ₹${i.budget_ceiling_inr.toLocaleString("en-IN")} per person`
      : i.text;
  const pending = mine?.items.filter((i) => i.status === "pending") ?? [];
  const saved = mine?.items.filter((i) => i.status === "saved") ?? [];
  return (
    <section className="card span-2 checkin" aria-label="Private check-in">
      <h3 className="eyebrow">Private check-in with Pip</h3>
      <p className="fine">
        Only you see this chat. Tell Pip your real budget limit, must-haves or worries.
        Nothing is kept until you tap Save. The group sees only unnamed counts, and only
        once two or more people have checked in. Anything you mark “Anonymous” may appear
        without your name, including in vendor enquiries.
      </p>
      {error && <p role="alert">{error}</p>}
      <ol className="chat" aria-label="Check-in conversation">
        {(mine?.turns ?? []).map((t, n) => (
          <li key={n} className={t.role === "user" ? "chat-me" : "chat-pip"}>
            {t.role === "user" ? "You: " : "Pip: "}
            {t.text}
          </li>
        ))}
      </ol>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (text.trim() && (await run("POST", "/messages", { text: text.trim() })))
            setText("");
        }}
      >
        <input
          className="grow"
          aria-label="Message Pip privately"
          placeholder={mine?.turns.length ? "Reply…" : "Hi Pip, my real budget is…"}
          maxLength={600}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn-dark" disabled={busy || !text.trim()}>
          {busy ? "…" : "Send"}
        </button>
      </form>
      {pending.length > 0 && (
        <ul className="heard" aria-label="Notes to save">
          {pending.map((i) => (
            <li key={i.id} className="glass heard-chip">
              <span>
                <span className="fine">{KIND[i.kind] ?? i.kind}: </span>
                {label(i)}
              </span>
              <select
                aria-label="Who can see this"
                value={shares[i.id] ?? i.share}
                onChange={(e) => setShares({ ...shares, [i.id]: e.target.value as Share })}
              >
                <option value="private">Private</option>
                <option value="anonymous">Anonymous</option>
              </select>
              <button
                className="btn-teal btn-small"
                disabled={busy}
                onClick={() =>
                  void run("POST", `/items/${i.id}`, {
                    save: true,
                    share: shares[i.id] ?? i.share,
                  })
                }
              >
                Save
              </button>
              <button
                className="btn-ghost btn-small"
                disabled={busy}
                onClick={() => void run("POST", `/items/${i.id}`, { save: false })}
              >
                Discard
              </button>
            </li>
          ))}
        </ul>
      )}
      {saved.length > 0 && (
        <>
          <h4 className="eyebrow">Saved</h4>
          <ul aria-label="Saved notes" className="saved-notes">
            {saved.map((i) => (
              <li key={i.id}>
                {KIND[i.kind] ?? i.kind}: {label(i)} ·{" "}
                <span className="fine">{i.share === "anonymous" ? "anonymous" : "private"}</span>{" "}
                <button
                  className="btn-ghost btn-small"
                  disabled={busy}
                  onClick={() => void run("POST", `/items/${i.id}`, { save: false })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {mine && (mine.turns.length > 0 || saved.length > 0) && (
        <button
          className="btn-ghost btn-small"
          disabled={busy}
          onClick={() => void run("DELETE", "")}
        >
          Delete my check-in
        </button>
      )}
    </section>
  );
}
