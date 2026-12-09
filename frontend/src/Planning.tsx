import { useState } from "react";
import { rupees } from "./DecisionBoard";

type Option = {
  id: string;
  name: string;
  destination: string;
  nights: number;
  cost_per_person_inr: number;
  matches_preference: boolean;
  over_by_inr?: number;
  evidence: string;
};
type Source = {
  kind: "web" | "sample";
  label: string;
  note?: string;
  model?: string;
  sources?: { title: string; uri: string }[];
  search_entry_point?: string;
};
type ActionState =
  | "awaiting_confirmation"
  | "queued"
  | "executing"
  | "completed"
  | "failed"
  | "reconciliation_required"
  | "superseded";
type Job = {
  id: string;
  intent_version: number;
  budget_per_person_inr: number;
  status: "queued" | "running" | "completed" | "failed" | "stale";
  result_count?: number;
  error?: string;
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
    source?: Source;
  } | null;
  action: {
    id: string;
    proposal_revision: number;
    state: ActionState;
    error?: string | null;
    html_link?: string | null;
    preview: {
      title: string;
      destination: string;
      nights: number;
      cost_per_person_inr: number;
      start_date: string;
      end_date: string;
      calendar: string;
      timezone: string;
    };
  } | null;
  events: { action_id: string; title: string; html_link: string | null }[];
  source: string;
};

const ACTION_LABEL: Record<ActionState, string> = {
  awaiting_confirmation: "awaiting your confirmation",
  queued: "queued",
  executing: "creating event",
  completed: "event created",
  failed: "failed",
  reconciliation_required: "result unknown, retry to check",
  superseded: "superseded",
};
const PREPARABLE = new Set<ActionState>(["awaiting_confirmation", "superseded"]);
const inDays = (days: number) =>
  new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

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
  const [start, setStart] = useState(inDays(14));
  const name = (id: string) =>
    members.find((m) => m.id === id)?.name ?? "Participant";
  const proposal = plan.proposal;
  const isOwner = uid === owner;
  const open = proposal && proposal.status !== "superseded";
  const revision = proposal ? { proposal_revision: proposal.revision } : {};
  const action = plan.action;
  const source = proposal?.source;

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
                ? ". No package fits this budget."
                : ""}
              {job.status === "failed" && job.error ? `: ${job.error}` : ""}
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
          {source && (
            <p className="board-source" data-source-kind={source.kind}>
              {source.label}
              {source.model ? ` (model ${source.model})` : ""}.
              {source.note ? ` ${source.note}` : ""}
            </p>
          )}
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
          {source?.sources && source.sources.length > 0 && (
            <>
              <h3>Sources</h3>
              <ul aria-label="Sources">
                {source.sources
                  .filter((s) => s.uri.startsWith("https://"))
                  .map((s) => (
                    <li key={s.uri}>
                      <a href={s.uri} target="_blank" rel="noopener noreferrer">
                        {s.title}
                      </a>
                    </li>
                  ))}
              </ul>
            </>
          )}
          {source?.search_entry_point && (
            // Google Search suggestions, required with grounded results. Sandboxed:
            // no scripts, links open in a new tab.
            <iframe
              title="Google Search suggestions"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={`<base target="_blank">${source.search_entry_point}`}
              style={{ border: 0, width: "100%", height: 64 }}
            />
          )}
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
            (!action ||
              action.proposal_revision !== proposal.revision ||
              PREPARABLE.has(action.state)) && (
              <p>
                <label>
                  Trip start date{" "}
                  <input
                    type="date"
                    value={start}
                    min={inDays(0)}
                    max={inDays(365)}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>{" "}
                <button
                  disabled={busy || !start}
                  onClick={() =>
                    void save({
                      ...revision,
                      action: "prepare_action",
                      start_date: start,
                    })
                  }
                >
                  Prepare calendar preview
                </button>
              </p>
            )}
        </article>
      )}
      {action && (
        <article aria-label="Action preview" data-action-state={action.state}>
          <h3>Calendar event · {ACTION_LABEL[action.state]}</h3>
          <dl>
            {[
              ["Event", action.preview.title],
              ["Calendar", action.preview.calendar],
              ["Time zone", action.preview.timezone],
              [
                "Dates (all day)",
                `${action.preview.start_date} to ${action.preview.end_date}`,
              ],
              ["Attendees", "None. No invitations are sent."],
              [
                "Estimate",
                `${rupees.format(action.preview.cost_per_person_inr)} per person`,
              ],
            ].map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {action.error && <p className="board-conflict">{action.error}</p>}
          {isOwner &&
            ["awaiting_confirmation", "failed", "reconciliation_required"].includes(
              action.state,
            ) && (
              <button
                disabled={busy}
                onClick={() =>
                  void save({ action: "confirm_action", action_id: action.id })
                }
              >
                {action.state === "awaiting_confirmation"
                  ? "Confirm and create event"
                  : "Retry (checks for an existing event first)"}
              </button>
            )}
          {action.state === "completed" && action.html_link && (
            <p>
              <a href={action.html_link} target="_blank" rel="noopener noreferrer">
                Open the event in Google Calendar
              </a>
            </p>
          )}
        </article>
      )}
    </section>
  );
}
