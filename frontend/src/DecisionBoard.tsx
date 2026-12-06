import { useState, type FormEvent } from "react";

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
};
type Constraint = EntryBase & {
  kind: "constraint";
  budget_per_person_inr: number;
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

export default function DecisionBoard({
  board,
  members,
  uid,
  owner,
  update,
}: {
  board: Board;
  members: { id: string; name: string }[];
  uid: string;
  owner: string;
  update: (body: object) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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

  function renderEntry(entry: Entry) {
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
          ? `${rupees.format(entry.budget_per_person_inr)} per person`
          : entry.title;
    return (
      <article
        key={`${entry.id}:${entry.revision}`}
        aria-label={title}
        className="board-entry"
        data-board-entry={entry.kind}
      >
        <strong>{title}</strong>
        {" · "}
        {entry.status}
        <p className="board-source">
          {name(entry.participant_id)} · revision {entry.revision}
          {entry.last_change?.turn_id ? " · from voice" : ""}
          {entry.last_change &&
          entry.last_change.participant_id !== entry.participant_id
            ? ` · updated by ${name(entry.last_change.participant_id)}`
            : ""}
        </p>
        {entry.kind === "proposal" && (
          <p>{rupees.format(entry.cost_per_person_inr)} per person</p>
        )}
        {conflict && (
          <p className="board-conflict">
            Over the confirmed budget by {rupees.format(conflict.over_by_inr)}{" "}
            per person.
          </p>
        )}
        {editable && entry.kind !== "proposal" && (
          <details>
            <summary>
              Correct {entry.kind === "preference" ? "destination" : "budget"}
            </summary>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get(
                  "correction",
                );
                void save(
                  entry.kind === "preference"
                    ? {
                        ...revision,
                        action: "correct_preference",
                        destination: value,
                      }
                    : {
                        ...revision,
                        action: "correct_budget",
                        budget_per_person_inr: Number(value),
                      },
                );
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
              <button disabled={busy}>
                {entry.status === "confirmed"
                  ? "Save confirmed budget"
                  : "Save correction"}
              </button>
            </form>
          </details>
        )}
        {entry.kind === "constraint" &&
          entry.status === "pending" &&
          uid === owner && (
            <button
              disabled={busy}
              onClick={() =>
                void save({ ...revision, action: "confirm_budget" })
              }
            >
              Confirm as group budget
            </button>
          )}
        {editable && (
          <button
            disabled={busy}
            onClick={() => void save({ ...revision, action: "withdraw" })}
          >
            Withdraw {entry.kind === "constraint" ? "budget" : entry.kind}
          </button>
        )}
      </article>
    );
  }

  return (
    <section aria-label="Decision board">
      <h2>Decision board</h2>
      <p>
        Tell SamePage AI your preferred destination or suggest a budget in
        rupees per person. The room owner confirms the group budget.
      </p>
      {error && <p role="alert">{error}</p>}
      <h3>Personal preferences</h3>
      {board.entries
        .filter((entry) => entry.kind === "preference")
        .map(renderEntry)}
      <h3>Group constraints</h3>
      {board.entries
        .filter((entry) => entry.kind === "constraint")
        .map(renderEntry)}
      <h3>Draft proposals</h3>
      {board.entries
        .filter((entry) => entry.kind === "proposal")
        .map(renderEntry)}
      <form onSubmit={(event) => void addProposal(event)}>
        <label>
          Proposal name
          <input name="title" required maxLength={80} />
        </label>
        <label>
          Estimated cost per person (INR)
          <input
            name="cost"
            type="number"
            min={1}
            max={10000000}
            step={1}
            required
          />
        </label>
        <button disabled={busy}>Add draft proposal</button>
      </form>
    </section>
  );
}
