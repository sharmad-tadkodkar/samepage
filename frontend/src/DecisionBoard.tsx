import { useEffect, useRef, useState, type FormEvent } from "react";
import { animate, motion, useReducedMotion } from "motion/react";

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
const amount = (c: Constraint) =>
  rupees.format(c.budget_per_person_inr) +
  (c.max_per_person_inr ? `–${rupees.format(c.max_per_person_inr)}` : "");
const optional = (value: FormDataEntryValue | null) => (value ? Number(value) : null);

/** Rolls up to the amount when a budget card appears. */
function Ticker({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null),
    still = useReducedMotion();
  useEffect(() => {
    if (still) return;
    const run = animate(0, value, {
      duration: 0.7,
      ease: "easeOut",
      onUpdate: (v) => {
        if (ref.current) ref.current.textContent = rupees.format(Math.round(v));
      },
    });
    return () => run.stop();
  }, [value, still]);
  return <span ref={ref}>{rupees.format(value)}</span>;
}

export default function DecisionBoard({
  board,
  members,
  uid,
  owner,
  update,
  part,
}: {
  part: "hero" | "proposals";
  board: Board;
  members: { id: string; name: string }[];
  uid: string;
  owner: string;
  update: (body: object) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState("");
  const name = (id: string) =>
    members.find((m) => m.id === id)?.name ?? "Participant";

  async function save(body: object) {
    setBusy(true);
    setError("");
    try {
      await update(body);
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update the board.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addProposal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (
      await save({
        action: "add_proposal",
        title: values.get("title"),
        cost_per_person_inr: Number(values.get("cost")),
      })
    )
      form.reset();
  }

  function renderEntry(entry: Entry, index: number) {
    const editable =
      entry.kind === "constraint" && entry.status === "confirmed"
        ? uid === owner
        : uid === entry.participant_id;
    const conflict = board.conflicts.find((c) => c.proposal_id === entry.id);
    const revision = { entry_id: entry.id, revision: entry.revision };
    const title =
      entry.kind === "preference"
        ? entry.destination
        : entry.kind === "constraint"
          ? `${amount(entry)} per person`
          : entry.title;
    const open = editing === entry.id;
    const tilt = entry.kind === "preference" ? (index % 2 ? 2.5 : -3) : 0;
    return (
      <motion.article
        key={`${entry.id}:${entry.revision}`}
        aria-label={title}
        className={`board-entry ${entry.kind} ${entry.kind === "preference" ? `tone-card-${index % 3}` : ""}`}
        data-board-entry={entry.kind}
        initial={{ opacity: 0, y: -24, rotate: tilt * 3 }}
        animate={{ opacity: 1, y: 0, rotate: tilt }}
        transition={{ type: "spring", stiffness: 260, damping: 18 }}
      >
        {entry.kind === "constraint" && <p className="eyebrow">Group budget</p>}
        <div className="entry-head">
          {entry.kind === "constraint" ? (
            <strong className={entry.max_per_person_inr ? "amount range" : "amount"}>
              {entry.max_per_person_inr ? amount(entry) : <Ticker value={entry.budget_per_person_inr} />}
              <small> per person</small>
            </strong>
          ) : (
            <strong className="place">{title}</strong>
          )}
          <span className={`pill ${entry.status}`}>
            {entry.kind === "preference" ? `${CHOICE[(entry.rank ?? 1) - 1]} choice` : entry.status}
          </span>
        </div>
        <p className="board-source">
          {name(entry.participant_id)} · revision {entry.revision}
          {entry.last_change?.turn_id ? " · from voice" : ""}
          {entry.last_change &&
          entry.last_change.participant_id !== entry.participant_id
            ? ` · updated by ${name(entry.last_change.participant_id)}`
            : ""}
        </p>
        {entry.kind === "proposal" && (
          <p className="cost">{rupees.format(entry.cost_per_person_inr)} per person</p>
        )}
        {conflict && (
          <p className="board-conflict">
            Over the confirmed budget by {rupees.format(conflict.over_by_inr)}{" "}
            per person.
          </p>
        )}
        <div className="entry-actions">
          {entry.kind === "preference" && editable && mine.length > 1 && (
            <>
              {mine.indexOf(entry) > 0 && (
                <button
                  className="btn-link"
                  aria-label={`Move ${entry.destination} up`}
                  disabled={busy}
                  onClick={() => void move(entry, -1)}
                >
                  ↑ Up
                </button>
              )}
              {mine.indexOf(entry) < mine.length - 1 && (
                <button
                  className="btn-link"
                  aria-label={`Move ${entry.destination} down`}
                  disabled={busy}
                  onClick={() => void move(entry, 1)}
                >
                  ↓ Down
                </button>
              )}
            </>
          )}
          {entry.kind === "constraint" &&
            entry.status === "pending" &&
            uid === owner && (
              <button
                className="btn-teal btn-small"
                disabled={busy}
                onClick={() =>
                  void save({ ...revision, action: "confirm_budget" })
                }
              >
                Confirm as group budget
              </button>
            )}
          {editable && entry.kind !== "proposal" && (
            <button
              className="btn-link"
              aria-expanded={open}
              onClick={() => setEditing(open ? "" : entry.id)}
            >
              Correct {entry.kind === "preference" ? "destination" : "budget"}
            </button>
          )}
          {editable && (
            <button
              className="btn-link"
              disabled={busy}
              onClick={() => void save({ ...revision, action: "withdraw" })}
            >
              Withdraw {entry.kind === "constraint" ? "budget" : entry.kind}
            </button>
          )}
        </div>
        {open && entry.kind !== "proposal" && (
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
              {entry.kind === "preference"
                ? "Corrected destination"
                : "Corrected budget per person (INR)"}
              {entry.kind === "preference" ? (
                <input
                  name="correction"
                  defaultValue={entry.destination}
                  maxLength={80}
                  required
                />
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
              {entry.status === "confirmed"
                ? "Save confirmed budget"
                : "Save correction"}
            </button>
          </motion.form>
        )}
      </motion.article>
    );
  }

  const of = (kind: Entry["kind"]) =>
    board.entries.filter((entry) => entry.kind === kind);
  const places = (of("preference") as Preference[]).sort((a, b) => (a.rank ?? 1) - (b.rank ?? 1));
  const placesOf = (pid: string) => places.filter((p) => p.participant_id === pid);
  const mine = placesOf(uid);
  const people = [uid, ...new Set(places.map((p) => p.participant_id))].filter(
    (pid, i, all) => all.indexOf(pid) === i && (pid === uid || placesOf(pid).length),
  );
  const myBudget = (of("constraint") as Constraint[]).some(
    (c) => c.participant_id === uid && c.status === "pending",
  );
  function move(entry: Preference, step: number) {
    const ids = mine.map((p) => p.id);
    const at = ids.indexOf(entry.id);
    [ids[at], ids[at + step]] = [ids[at + step], ids[at]];
    return save({ action: "rank_preferences", ids });
  }
  async function addPlace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const destination = new FormData(form).get("place");
    if (await save({ action: "set_preference", destination })) form.reset();
  }
  async function suggestBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const body = {
      action: "suggest_budget",
      budget_per_person_inr: Number(values.get("budget")),
      max_per_person_inr: optional(values.get("max")),
    };
    if (await save(body)) form.reset();
  }
  if (part === "proposals")
    return (
      <section aria-label="Draft proposals" className="card proposals">
        <h2 className="eyebrow">Draft proposals</h2>
        {error && <p role="alert">{error}</p>}
        <div className="proposal-list">{of("proposal").map(renderEntry)}</div>
        <form className="add-proposal" onSubmit={(event) => void addProposal(event)}>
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
  return (
    <section aria-label="Decision board" className="board">
      <h2 className="eyebrow">Decision board</h2>
      <p className="display">Where to, team?</p>
      {error && <p role="alert">{error}</p>}
      <h3 className="sr-only">Personal preferences</h3>
      {people.map((pid) => (
        <div key={pid} className="choices" role="group" aria-label={`${name(pid)}'s places`}>
          <p className="choices-name">
            {pid === uid ? "Your places" : name(pid)}{" "}
            <span className="fine">(up to 3, in order)</span>
          </p>
          <div className="postcards">
            {placesOf(pid).map((p) => renderEntry(p, places.indexOf(p)))}
            {pid === uid && mine.length < 3 && (
              <form className="board-entry slot add-place" onSubmit={(e) => void addPlace(e)}>
                <label>
                  Add a place
                  <input name="place" required maxLength={80} placeholder="Or say it out loud" />
                </label>
                <button className="btn-light btn-small" disabled={busy}>
                  Add
                </button>
              </form>
            )}
          </div>
        </div>
      ))}
      <h3 className="sr-only">Group constraints</h3>
      <div className="budgets">
        {of("constraint").map(renderEntry)}
        {!myBudget && (
          <form className="board-entry slot budget-slot" onSubmit={(e) => void suggestBudget(e)}>
            <p>Suggest a budget per person, one amount or a range. The room owner confirms it for the group.</p>
            <div className="row">
              <label>
                Your budget (INR)
                <input name="budget" type="number" min={1} max={10000000} step={1} required placeholder="40000" />
              </label>
              <label>
                Up to (optional)
                <input name="max" type="number" min={1} max={10000000} step={1} placeholder="60000" />
              </label>
            </div>
            <button className="btn-light btn-small" disabled={busy}>
              Suggest budget
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
