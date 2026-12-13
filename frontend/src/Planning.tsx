import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";
import { rupees } from "./DecisionBoard";
import { initials, tone } from "./ui";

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
export type PrivateView = {
  checked_in: number;
  requirements: string[];
  over_limit: Record<string, number>;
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

/** Search links for getting to the approved destination. Estimates only; the same
 * formats as integrations.travel_links (checked 2026-12-13). */
function GettingThere({ destination, day }: { destination: string; day?: string }) {
  const [from, setFrom] = useState(() => localStorage.getItem("samepage.from") ?? "");
  const origin = from.trim();
  const when = day ? ` on ${day}` : "";
  const words = `from ${origin} to ${destination}${when}`;
  const slug = `${origin}-to-${destination}`.toLowerCase().replace(/\s+/g, "-");
  // redBus wants 23-Jan-2027; locale month names vary ("Sept"), so spell them out.
  const [y, m, d] = (day ?? "").split("-");
  const month = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(m) - 1];
  const busDay = day ? `${d}-${month}-${y}` : "";
  const links = [
    ["Flights", "https://www.google.com/travel/flights?q=" + encodeURIComponent("Flights " + words)],
    ["Trains", "https://www.google.com/search?q=" + encodeURIComponent("trains " + words)],
    ["Buses", "https://www.redbus.in/bus-tickets/" + encodeURIComponent(slug) + (busDay ? `?onward=${busDay}&doj=${busDay}` : "")],
  ];
  return (
    <div className="getting-there">
      <h3 className="eyebrow">Getting there</h3>
      <label>
        From
        <input
          value={from}
          maxLength={60}
          placeholder="Your city"
          onChange={(e) => {
            setFrom(e.target.value);
            localStorage.setItem("samepage.from", e.target.value);
          }}
        />
      </label>
      {origin && (
        <p className="row">
          {links.map(([label, href]) => (
            <a key={label} href={href} target="_blank" rel="noreferrer" className="btn-ghost btn-small">
              {label}
            </a>
          ))}
        </p>
      )}
      <p className="fine">Search links only: fares and seats are on those sites.</p>
    </div>
  );
}

const CONFETTI = ["#5DCAA5", "#FAC775", "#F0997B", "#CECBF6", "#26215C"];
/** A short burst when the group approves unanimously. */
function Confetti() {
  const still = useReducedMotion();
  const [done, setDone] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDone(true), 2200);
    return () => clearTimeout(timer);
  }, []);
  if (still || done) return null;
  return createPortal(
    <div className="confetti" aria-hidden="true">
      {Array.from({ length: 36 }, (_, i) => (
        <motion.span
          key={i}
          style={{ background: CONFETTI[i % CONFETTI.length] }}
          initial={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
          animate={{
            x: (Math.random() - 0.5) * 900,
            y: [0, -260 - Math.random() * 200, 520],
            rotate: Math.random() * 720,
            opacity: [1, 1, 0],
          }}
          transition={{ duration: 1.9, ease: "easeOut" }}
        />
      ))}
    </div>,
    document.body,
  );
}

export default function Planning({
  plan,
  members,
  uid,
  owner,
  update,
  proposals,
  privateView,
  extras,
}: {
  proposals: ReactNode;
  privateView: PrivateView;
  extras: ReactNode;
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
  const lastStatus = useRef(proposal?.status);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    if (lastStatus.current === "proposed" && proposal?.status === "approved")
      setBurst((n) => n + 1);
    lastStatus.current = proposal?.status;
  }, [proposal?.status]);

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
    <section aria-label="Trip planning" className="planning">
      {burst > 0 && <Confetti key={burst} />}
      <div className="plan-head">
        <div>
          <h2 className="eyebrow">Trip planning</h2>
          <p className="display">Your trip, taking shape</p>
          <p className="board-source">
            Requirements version {plan.intent_version}. {plan.source}.
          </p>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="bento">
        {proposals}
        <section className="card research" aria-label="Research">
          <h3 className="eyebrow">Research</h3>
          <p className="fine">
            Finds packages within the confirmed budget, using web estimates.
          </p>
          <button
            className="btn-dark"
            disabled={busy || Boolean(plan.active_job)}
            onClick={() => void save({ action: "start_research" })}
          >
            {plan.active_job ? "Researching…" : "Research options"}
          </button>
          {plan.jobs.length > 0 && (
            <ul aria-label="Research jobs" className="jobs">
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
        </section>
        {proposal ? (
          <article
            className="card span-3 proposal"
            aria-label={`Proposal revision ${proposal.revision}`}
            data-proposal-status={proposal.status}
          >
            <div className="proposal-head">
              <h3>
                Proposal revision {proposal.revision} ·{" "}
                <span className={`pill ${proposal.status}`}>{proposal.status}</span>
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
            </div>
            <div className="options">
              {proposal.options.map((option) => (
                <div
                  key={option.id}
                  className={
                    option.id === proposal.selected ? "option selected" : "option"
                  }
                  aria-label={option.name}
                  role="group"
                >
                  <div>
                    <strong>{option.name}</strong>
                    {option.id === proposal.selected ? " · selected" : ""}
                  </div>
                  <p>
                    {option.destination} · {option.nights} nights ·{" "}
                    {rupees.format(option.cost_per_person_inr)} per person
                    {option.matches_preference ? " · matches a preference" : ""}
                  </p>
                  {privateView.over_limit[option.id] ? (
                    <p className="board-conflict" data-over-private-limit>
                      Above {privateView.over_limit[option.id]} member
                      {privateView.over_limit[option.id] > 1 ? "s'" : "'s"} private limit
                    </p>
                  ) : null}
                  {isOwner && open && option.id !== proposal.selected && (
                    <button
                      className="btn-dark btn-small"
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
            </div>
            {privateView.checked_in >= 2 && (
              <p className="board-source">
                {privateView.checked_in} private check-ins.
                {privateView.requirements.length > 0 &&
                  ` Shared anonymously: ${privateView.requirements.join("; ")}.`}
              </p>
            )}
            {proposal.excluded.length > 0 && (
              <p className="board-source">
                Excluded over budget:{" "}
                {proposal.excluded
                  .map((o) => `${o.name} (+${rupees.format(o.over_by_inr ?? 0)})`)
                  .join(", ")}
              </p>
            )}
            <div className="proposal-foot">
              <div className="approvals">
                <h3 className="eyebrow">Approvals (everyone must approve)</h3>
                <ul aria-label="Approvals" className="votes">
                  {proposal.voters.map((voter) => (
                    <li key={voter} className="vote" data-vote={proposal.votes[voter] || "waiting"}>
                      <span className={`mini-avatar tone-${tone(voter)}`} aria-hidden="true">
                        {initials(name(voter))}
                      </span>
                      {name(voter)}:{" "}
                      {proposal.votes[voter] === "approve"
                        ? "approved"
                        : proposal.votes[voter] === "reject"
                          ? "rejected"
                          : "waiting"}
                    </li>
                  ))}
                </ul>
                {proposal.status === "proposed" && proposal.voters.includes(uid) && (
                  <div className="row">
                    <button
                      className="btn-teal"
                      disabled={busy}
                      onClick={() =>
                        void save({ ...revision, action: "vote", approve: true })
                      }
                    >
                      Approve revision {proposal.revision}
                    </button>
                    <button
                      className="btn-ghost"
                      disabled={busy}
                      onClick={() =>
                        void save({ ...revision, action: "vote", approve: false })
                      }
                    >
                      Reject
                    </button>
                  </div>
                )}
                {proposal.status === "approved" && (
                  <GettingThere
                    destination={
                      proposal.options.find((o) => o.id === proposal.selected)?.destination ?? ""
                    }
                    day={
                      action?.proposal_revision === proposal.revision
                        ? action.preview.start_date
                        : undefined
                    }
                  />
                )}
                {isOwner && proposal.status === "rejected" && (
                  <p className="board-source">
                    Propose another option to reopen the vote.
                  </p>
                )}
              </div>
              {isOwner &&
                proposal.status === "approved" &&
                (!action ||
                  action.proposal_revision !== proposal.revision ||
                  PREPARABLE.has(action.state)) && (
                  <div className="prepare">
                    <label>
                      Trip start date
                      <input
                        type="date"
                        value={start}
                        min={inDays(0)}
                        max={inDays(365)}
                        onChange={(e) => setStart(e.target.value)}
                      />
                    </label>
                    <button
                      className="btn-dark"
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
                  </div>
                )}
            </div>
            {source?.sources && source.sources.length > 0 && (
              <div className="sources">
                <h3 className="eyebrow">Sources</h3>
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
              </div>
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
          </article>
        ) : (
          <section className="card span-2 empty" aria-label="Options">
            <h3 className="eyebrow">Options</h3>
            <p className="display-sm">Confirm a budget, then research options.</p>
          </section>
        )}
        {action && (
          <article
            className="card dark span-3 ticket"
            aria-label="Action preview"
            data-action-state={action.state}
          >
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
                  className="btn-teal"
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
        {extras}
      </div>
    </section>
  );
}
