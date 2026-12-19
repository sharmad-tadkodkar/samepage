import { useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "motion/react";

type EntryBase = {
  id: string;
  participant_id: string;
  revision: number;
  last_change: { participant_id: string; turn_id: string | null } | null;
};
type Preference = EntryBase & {
  kind: "preference";
  destination: string;
  status: "personal";
  rank?: number;
};
type Constraint = EntryBase & {
  kind: "constraint";
  budget_per_person_inr: number;
  max_per_person_inr?: number | null;
  status: "pending" | "confirmed";
};
type Proposal = EntryBase & {
  kind: "proposal";
  title: string;
  cost_per_person_inr: number;
  status: "draft";
};
type Entry = Preference | Constraint | Proposal;

export type Board = {
  entries: Entry[];
  conflicts: {
    proposal_id: string;
    constraint_id: string;
    over_by_inr: number;
  }[];
};

export const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const CHOICE = ["1st", "2nd", "3rd"];
export const amount = (c: { budget_per_person_inr: number; max_per_person_inr?: number | null }) =>
  rupees.format(c.budget_per_person_inr) +
  (c.max_per_person_inr ? `–${rupees.format(c.max_per_person_inr)}` : "");
const optional = (value: FormDataEntryValue | null) => (value ? Number(value) : null);

/** Places grouped across people, most first choices first. */
export function placeGroups(entries: Entry[]) {
  const groups = new Map<string, { name: string; entries: Preference[]; firsts: number }>();
  for (const e of entries) {
    if (e.kind !== "preference") continue;
    const key = e.destination.toLowerCase();
    const group = groups.get(key) ?? { name: e.destination, entries: [], firsts: 0 };
    group.entries.push(e);
    if ((e.rank ?? 1) === 1) group.firsts += 1;
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, g]) => ({ key, ...g }))
    .sort((a, b) => b.firsts - a.firsts || b.entries.length - a.entries.length);
}

/** Card bodies for the destination and budget cards, and the Plan tab's drafts. */
export default function DecisionBoard({
  board,
  members,
  uid,
  owner,
  update,
  part,
}: {
  part: "places" | "budget" | "proposals";
  board: Board;
  members: { id: string; name: string }[];
  uid: string;
  owner: string;
  update: (body: object) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState("");
  const [open, setOpen] = useState("");
  const [adding, setAdding] = useState(false);
  const name = (id: string) =>
    members.find((m) => m.id === id)?.name ?? "Participant";
  const source = (entry: Entry) =>
    `${name(entry.participant_id)} · revision ${entry.revision}` +
    (entry.last_change?.turn_id ? " · from voice" : "") +
    (entry.last_change && entry.last_change.participant_id !== entry.participant_id
      ? ` · updated by ${name(entry.last_change.participant_id)}`
      : "");

  async function save(body: object) {
    setBusy(true);
    setError("");
    try {
      await update(body);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the board.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>, body: (v: FormData) => object) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await save(body(new FormData(form)))) {
      form.reset();
      setAdding(false);
    }
  }

  function correction(entry: Preference | Constraint) {
    const revision = { entry_id: entry.id, revision: entry.revision };
    return (
      <motion.form
        className="sheet"
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: "auto" }}
        onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const value = values.get("correction");
          void save(
            entry.kind === "preference"
              ? { ...revision, action: "correct_preference", destination: value }
              : {
                  ...revision,
                  action: "correct_budget",
                  budget_per_person_inr: Number(value),
                  max_per_person_inr: optional(values.get("max")),
                },
          ).then((ok) => ok && setEditing(""));
        }}
      >
        <label>
          {entry.kind === "preference" ? "Corrected destination" : "Corrected budget per person (INR)"}
          {entry.kind === "preference" ? (
            <input name="correction" defaultValue={entry.destination} maxLength={80} required />
          ) : (
            <input
              name="correction"
              type="number"
              defaultValue={entry.budget_per_person_inr}
              min={1}
              max={10000000}
              step={1}
              required
            />
          )}
        </label>
        {entry.kind === "constraint" && (
          <label>
            Up to (optional)
            <input
              name="max"
              type="number"
              defaultValue={entry.max_per_person_inr ?? ""}
              min={1}
              max={10000000}
              step={1}
            />
          </label>
        )}
        <button className="btn-light btn-small" disabled={busy}>
          {entry.status === "confirmed" ? "Save confirmed budget" : "Save correction"}
        </button>
      </motion.form>
    );
  }

  const of = (kind: Entry["kind"]) => board.entries.filter((entry) => entry.kind === kind);
  const alert = error && <p role="alert">{error}</p>;

  if (part === "places") {
    const groups = placeGroups(board.entries);
    const mine = (of("preference") as Preference[])
      .filter((p) => p.participant_id === uid)
      .sort((a, b) => (a.rank ?? 1) - (b.rank ?? 1));
    const move = (entry: Preference, step: number) => {
      const ids = mine.map((p) => p.id);
      const at = ids.indexOf(entry.id);
      [ids[at], ids[at + step]] = [ids[at + step], ids[at]];
      return save({ action: "rank_preferences", ids });
    };
    const shown = groups.find((g) => g.key === open);
    return (
      <>
        {alert}
        <div className="opts">
          {groups.map((g) => (
            <article
              key={g.key}
              aria-label={g.name}
              className="opt-wrap"
              data-board-entry="preference"
              data-picked={g.entries.some((e) => e.participant_id === uid)}
            >
              <button
                className="opt"
                aria-expanded={open === g.key}
                title={`${g.entries.length} want this, ${g.firsts} as first choice`}
                onClick={() => setOpen(open === g.key ? "" : g.key)}
              >
                <span className="tick" aria-hidden="true" />
                {g.name}
                {g.entries.length > 1 && <span className="count">{g.entries.length}</span>}
              </button>
              <span className="sr-only">
                {g.entries.map((e) => `${source(e)} · ${CHOICE[(e.rank ?? 1) - 1]} choice`).join("; ")}
              </span>
            </article>
          ))}
          {mine.length < 3 &&
            (adding ? (
              <form
                className="opt-add"
                onSubmit={(e) => void submit(e, (v) => ({ action: "set_preference", destination: v.get("place") }))}
              >
                <label className="sr-only" htmlFor="add-place">
                  Add a place
                </label>
                <input id="add-place" name="place" required maxLength={80} placeholder="A place" autoFocus />
                <button className="btn-light btn-small" disabled={busy}>
                  Add
                </button>
              </form>
            ) : (
              <button className="opt opt-plus" aria-label="Add a place" onClick={() => setAdding(true)}>
                +
              </button>
            ))}
        </div>
        {!groups.length && <p className="card-hint">Say where you'd like to go, or add a place.</p>}
        <AnimatePresence>
          {shown && (
            <motion.ul
              key={shown.key}
              className="opt-detail"
              aria-label={`Who wants ${shown.name}`}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
            >
              {shown.entries.map((e) => {
                const own = e.participant_id === uid;
                const at = mine.indexOf(e);
                return (
                  <li key={e.id}>
                    <span>
                      <b>{own ? "You" : name(e.participant_id)}</b> · {CHOICE[(e.rank ?? 1) - 1]} choice
                      {e.last_change?.turn_id ? " · from voice" : ""}
                    </span>
                    {own && (
                      <span className="entry-actions">
                        {at > 0 && (
                          <button className="btn-link" disabled={busy} onClick={() => void move(e, -1)}>
                            ↑ Up
                          </button>
                        )}
                        {at < mine.length - 1 && (
                          <button className="btn-link" disabled={busy} onClick={() => void move(e, 1)}>
                            ↓ Down
                          </button>
                        )}
                        <button
                          className="btn-link"
                          aria-expanded={editing === e.id}
                          onClick={() => setEditing(editing === e.id ? "" : e.id)}
                        >
                          Correct destination
                        </button>
                        <button
                          className="btn-link"
                          disabled={busy}
                          onClick={() =>
                            void save({ entry_id: e.id, revision: e.revision, action: "withdraw" })
                          }
                        >
                          Withdraw preference
                        </button>
                      </span>
                    )}
                    {editing === e.id && correction(e)}
                  </li>
                );
              })}
              {!shown.entries.some((e) => e.participant_id === uid) && mine.length < 3 && (
                <li>
                  <button
                    className="btn-light btn-small"
                    disabled={busy}
                    onClick={() => void save({ action: "set_preference", destination: shown.name })}
                  >
                    Add {shown.name} to my places
                  </button>
                </li>
              )}
            </motion.ul>
          )}
        </AnimatePresence>
      </>
    );
  }

  if (part === "budget") {
    const budgets = of("constraint") as Constraint[];
    const confirmed = budgets.find((c) => c.status === "confirmed");
    const lows = budgets.map((c) => c.budget_per_person_inr);
    const highs = budgets.map((c) => c.max_per_person_inr ?? c.budget_per_person_inr);
    const top = Math.max(...highs, 1) * 1.2;
    const span = confirmed ?? { budget_per_person_inr: Math.min(...lows), max_per_person_inr: Math.max(...highs) };
    const lo = span.budget_per_person_inr,
      hi = span.max_per_person_inr ?? lo;
    const myBudget = budgets.some((c) => c.participant_id === uid && c.status === "pending");
    return (
      <>
        {alert}
        {budgets.length ? (
          <>
            <p className="budget-head">
              <strong>{lo === hi ? rupees.format(lo) : `${rupees.format(lo)} – ${rupees.format(hi)}`}</strong>
              <small>{confirmed ? "per person, agreed" : "per person, suggested"}</small>
            </p>
            <div className="range" aria-hidden="true">
              <i style={{ left: `${(lo / top) * 100}%`, width: `max(10px, ${((hi - lo) / top) * 100}%)` }} />
            </div>
          </>
        ) : (
          <p className="card-hint">Mention a per-person budget, or suggest one.</p>
        )}
        <div className="budget-list">
          {budgets.map((c) => {
            const editable = c.status === "confirmed" ? uid === owner : uid === c.participant_id;
            const conflict = board.conflicts.some((x) => x.constraint_id === c.id);
            return (
              <motion.article
                key={`${c.id}:${c.revision}`}
                aria-label={`${amount(c)} per person`}
                className="budget-row"
                data-board-entry="constraint"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
              >
                <div className="entry-head">
                  <b>{amount(c)}</b>
                  <span className={`pill ${c.status}`}>{c.status}</span>
                </div>
                <p className="board-source">{source(c)}</p>
                {conflict && <p className="board-conflict">A draft plan costs more than this.</p>}
                <div className="entry-actions">
                  {c.status === "pending" && uid === owner && (
                    <button
                      className="btn-teal btn-small"
                      disabled={busy}
                      onClick={() =>
                        void save({ entry_id: c.id, revision: c.revision, action: "confirm_budget" })
                      }
                    >
                      Confirm as group budget
                    </button>
                  )}
                  {editable && (
                    <button
                      className="btn-link"
                      aria-expanded={editing === c.id}
                      onClick={() => setEditing(editing === c.id ? "" : c.id)}
                    >
                      Correct budget
                    </button>
                  )}
                  {editable && (
                    <button
                      className="btn-link"
                      disabled={busy}
                      onClick={() => void save({ entry_id: c.id, revision: c.revision, action: "withdraw" })}
                    >
                      Withdraw budget
                    </button>
                  )}
                </div>
                {editing === c.id && correction(c)}
              </motion.article>
            );
          })}
        </div>
        {!myBudget &&
          (adding ? (
            <form
              className="sheet budget-form"
              onSubmit={(e) =>
                void submit(e, (v) => ({
                  action: "suggest_budget",
                  budget_per_person_inr: Number(v.get("budget")),
                  max_per_person_inr: optional(v.get("max")),
                }))
              }
            >
              <div className="row">
                <label>
                  Your budget (INR)
                  <input name="budget" type="number" min={1} max={10000000} step={1} required placeholder="25000" autoFocus />
                </label>
                <label>
                  Up to (optional)
                  <input name="max" type="number" min={1} max={10000000} step={1} placeholder="40000" />
                </label>
              </div>
              <button className="btn-light btn-small" disabled={busy}>
                Suggest budget
              </button>
            </form>
          ) : (
            <button className="btn-link" onClick={() => setAdding(true)}>
              + Suggest a budget
            </button>
          ))}
      </>
    );
  }

  return (
    <section aria-label="Draft proposals" className="card proposals">
      <h2 className="eyebrow">Draft proposals</h2>
      {alert}
      <div className="proposal-list">
        {(of("proposal") as Proposal[]).map((p) => {
          const conflict = board.conflicts.find((c) => c.proposal_id === p.id);
          return (
            <motion.article
              key={`${p.id}:${p.revision}`}
              aria-label={p.title}
              className="board-entry proposal"
              data-board-entry="proposal"
              initial={{ opacity: 0, y: -24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 260, damping: 18 }}
            >
              <div className="entry-head">
                <strong className="place">{p.title}</strong>
                <span className={`pill ${p.status}`}>{p.status}</span>
              </div>
              <p className="board-source">{source(p)}</p>
              <p className="cost">{rupees.format(p.cost_per_person_inr)} per person</p>
              {conflict && (
                <p className="board-conflict">
                  Over the confirmed budget by {rupees.format(conflict.over_by_inr)} per person.
                </p>
              )}
              {uid === p.participant_id && (
                <div className="entry-actions">
                  <button
                    className="btn-link"
                    disabled={busy}
                    onClick={() => void save({ entry_id: p.id, revision: p.revision, action: "withdraw" })}
                  >
                    Withdraw proposal
                  </button>
                </div>
              )}
            </motion.article>
          );
        })}
      </div>
      <form
        className="add-proposal"
        onSubmit={(e) =>
          void submit(e, (v) => ({
            action: "add_proposal",
            title: v.get("title"),
            cost_per_person_inr: Number(v.get("cost")),
          }))
        }
      >
        <label>
          Proposal name
          <input name="title" required maxLength={80} placeholder="Long weekend in Goa" />
        </label>
        <label>
          Estimated cost per person (INR)
          <input name="cost" type="number" min={1} max={10000000} step={1} required placeholder="45000" />
        </label>
        <button className="btn-dark" disabled={busy}>
          Add draft proposal
        </button>
      </form>
    </section>
  );
}
