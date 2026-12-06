import { useState } from "react";

type Option = {
  id: string;
  name: string;
  destination: string;
  nights: number;
  cost_per_person_inr: number;
  matches_preference: boolean;
  over_by_inr?: number;
};
type Job = {
  id: string;
  intent_version: number;
  budget_per_person_inr: number;
  status: "queued" | "running" | "completed" | "failed" | "stale";
  result_count?: number;
};
export type Plan = {
  intent_version: number;
  jobs: Job[];
  active_job: { id: string; status: string } | null;
  proposal: {
    revision: number;
    intent_version: number;
    budget_per_person_inr: number;
    options: Option[];
    excluded: Option[];
    selected: string;
    status: "proposed" | "approved" | "rejected" | "superseded";
    voters: string[];
    votes: Record<string, "approve" | "reject">;
  } | null;
  action: {
    id: string;
    proposal_revision: number;
    state: "awaiting_confirmation" | "ready" | "superseded";
    preview: Record<string, string | number>;
  } | null;
  source: string;
};

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const JOB_LABEL: Record<Job["status"], string> = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  stale: "Stale: requirements changed, result not applied",
};

export default function Planning({
  plan,
  members,
  uid,
  owner,
  update,
}: {
  plan: Plan;
  members: { id: string; name: string }[];
  uid: string;
  owner: string;
  update: (body: object) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = (id: string) =>
    members.find((m) => m.id === id)?.name ?? "Participant";
  const proposal = plan.proposal;
  const isOwner = uid === owner;
  const open = proposal && proposal.status !== "superseded";
  const revision = proposal ? { proposal_revision: proposal.revision } : {};

  async function save(body: object) {
    setBusy(true);
    setError("");
    try {
      await update(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the plan.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Trip planning">
      <h2>Trip planning</h2>
      <p className="board-source">
        Requirements version {plan.intent_version}. {plan.source}.
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        disabled={busy || Boolean(plan.active_job)}
        onClick={() => void save({ action: "start_research" })}
      >
        Research options
      </button>
      {plan.jobs.length > 0 && (
        <ul aria-label="Research jobs">
          {plan.jobs.map((job) => (
            <li key={job.id} data-job-status={job.status}>
              Research for {rupees.format(job.budget_per_person_inr)} per person
              (version {job.intent_version}): {JOB_LABEL[job.status]}
              {job.status === "completed" && job.result_count === 0
                ? ". No sample package fits this budget."
                : ""}
            </li>
          ))}
        </ul>
      )}
      {proposal && (
        <article
          aria-label={`Proposal revision ${proposal.revision}`}
          data-proposal-status={proposal.status}
        >
          <h3>
            Proposal revision {proposal.revision} · {proposal.status}
          </h3>
          <p className="board-source">
            Within {rupees.format(proposal.budget_per_person_inr)} per person
            (requirements version {proposal.intent_version}).
          </p>
          {proposal.status === "superseded" && (
            <p className="board-conflict">
              Outdated: the confirmed budget changed. Research again.
            </p>
          )}
          {proposal.options.map((option) => (
            <div
              key={option.id}
              className="board-entry"
              aria-label={option.name}
              role="group"
            >
              <strong>{option.name}</strong>
              {option.id === proposal.selected ? " · selected" : ""}
              <p>
                {option.destination} · {option.nights} nights ·{" "}
                {rupees.format(option.cost_per_person_inr)} per person
                {option.matches_preference ? " · matches a preference" : ""}
              </p>
              {isOwner && open && option.id !== proposal.selected && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void save({
                      ...revision,
                      action: "select_option",
                      option_id: option.id,
                    })
                  }
                >
                  Propose {option.name}
                </button>
              )}
            </div>
          ))}
          {proposal.excluded.length > 0 && (
            <p className="board-source">
              Excluded over budget:{" "}
              {proposal.excluded
                .map(
                  (o) =>
                    `${o.name} (+${rupees.format(o.over_by_inr ?? 0)})`,
                )
                .join(", ")}
            </p>
          )}
          <h3>Approvals (everyone must approve)</h3>
          <ul aria-label="Approvals">
            {proposal.voters.map((voter) => (
              <li key={voter}>
                {name(voter)}:{" "}
                {proposal.votes[voter] === "approve"
                  ? "approved"
                  : proposal.votes[voter] === "reject"
                    ? "rejected"
                    : "waiting"}
              </li>
            ))}
          </ul>
          {proposal.status === "proposed" &&
            proposal.voters.includes(uid) && (
              <>
                <button
                  disabled={busy}
                  onClick={() =>
                    void save({ ...revision, action: "vote", approve: true })
                  }
                >
                  Approve revision {proposal.revision}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void save({ ...revision, action: "vote", approve: false })
                  }
                >
                  Reject
                </button>
              </>
            )}
          {isOwner && proposal.status === "rejected" && (
            <p className="board-source">
              Propose another option to reopen the vote.
            </p>
          )}
          {isOwner &&
            proposal.status === "approved" &&
            plan.action?.proposal_revision !== proposal.revision && (
              <button
                disabled={busy}
                onClick={() => void save({ ...revision, action: "prepare_action" })}
              >
                Prepare calendar preview
              </button>
            )}
        </article>
      )}
      {plan.action && (
        <article
          aria-label="Action preview"
          data-action-state={plan.action.state}
        >
          <h3>Action preview · {plan.action.state.replaceAll("_", " ")}</h3>
          <dl>
            {Object.entries(plan.action.preview)
              .filter(([key]) => key !== "type")
              .map(([key, value]) => (
                <div key={key}>
                  <dt>{key.replaceAll("_", " ")}</dt>
                  <dd>
                    {key === "cost_per_person_inr"
                      ? rupees.format(Number(value))
                      : value}
                  </dd>
                </div>
              ))}
          </dl>
          {isOwner && plan.action.state === "awaiting_confirmation" && (
            <button
              disabled={busy}
              onClick={() =>
                void save({ action: "confirm_action", action_id: plan.action!.id })
              }
            >
              Confirm preview
            </button>
          )}
          {plan.action.state === "ready" && (
            <p>Confirmed. External execution is not enabled yet.</p>
          )}
        </article>
      )}
    </section>
  );
}
