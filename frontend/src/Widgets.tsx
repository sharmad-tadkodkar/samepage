import { firstChoices } from "./consensus";
import { rupees, type Board } from "./DecisionBoard";
import type { Plan, PrivateView } from "./Planning";

export function Tracker({ board, plan }: { board: Board; plan: Plan }) {
  const places = firstChoices(board.entries);
  const budget = board.entries.find((e) => e.kind === "constraint" && e.status === "confirmed");
  const approved = plan.proposal?.status === "approved";
  const booked =
    approved &&
    plan.action?.state === "completed" &&
    plan.action.proposal_revision === plan.proposal?.revision;
  const rows: [string, boolean, string][] = [
    ["Places", places.total > 0, places.top.join(", ") || "Not suggested yet"],
    [
      "Budget",
      Boolean(budget),
      budget?.kind === "constraint"
        ? `Up to ${rupees.format(budget.max_per_person_inr ?? budget.budget_per_person_inr)} each`
        : "Host to confirm",
    ],
    ["Plan", approved, approved ? "Approved by everyone" : "Not approved yet"],
    ["Calendar", booked, booked ? "Dates added" : "No dates yet"],
  ];
  const done = rows.filter(([, ok]) => ok).length;
  return (
    <section className="glass widget" aria-label="Trip decision tracker">
      <h2 className="eyebrow">Trip decision tracker</h2>
      <p className="fine">
        {done} of {rows.length} steps done
      </p>
      <progress value={done} max={rows.length} aria-label="Steps done" />
      <ul className="track">
        {rows.map(([label, ok, detail]) => (
          <li key={label} data-done={ok}>
            <span aria-hidden="true">{ok ? "✓" : "○"}</span>
            <span>
              <b>{label}</b>: {detail}
              <span className="sr-only">{ok ? " (done)" : " (open)"}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Consensus({ board }: { board: Board }) {
  const { n, total, top } = firstChoices(board.entries);
  return (
    <section className="glass widget" aria-label="Consensus so far">
      <h2 className="eyebrow">Consensus so far</h2>
      <p>
        {total === 0
          ? "No first choices yet."
          : top.length === 1
            ? `${n} of ${total} put ${top[0]} first`
            : `Split: ${top.join(", ")} have ${n} first choice${n > 1 ? "s" : ""} each`}
      </p>
    </section>
  );
}

/** Anonymous check-in totals; the server withholds needs until enough people check in. */
export function GroupNeeds({ view }: { view: PrivateView }) {
  return (
    <section className="glass widget" aria-label="Group needs">
      <h2 className="eyebrow">Group needs</h2>
      <p className="fine">{view.checked_in} checked in privately</p>
      {view.requirements.length ? (
        <ul>
          {view.requirements.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : (
        <p className="fine">Anonymous needs appear once enough people check in from the Plan tab.</p>
      )}
    </section>
  );
}
