import { useState } from "react";
import { initials, tone } from "./ui";

type EnquiryState =
  | "drafted"
  | "approved"
  | "rejected"
  | "queued"
  | "sending"
  | "sent"
  | "replied"
  | "failed"
  | "reconciliation_required"
  | "superseded";
export type Enquiry = {
  id: string;
  ref: string;
  proposal_revision: number;
  revision: number;
  edited_by?: string;
  vendor: { name: string; email: string } | null;
  draft: { subject: string; body: string };
  voters: string[];
  votes: Record<string, "approve" | "reject">;
  state: EnquiryState;
  error?: string | null;
  checking?: string | null;
  check_error?: string | null;
  reply?: { from: string; snippet: string; at: number } | null;
};

const LABEL: Record<EnquiryState, string> = {
  drafted: "waiting for everyone's approval",
  approved: "approved, ready to send",
  rejected: "rejected, edit to reopen",
  queued: "queued",
  sending: "sending",
  sent: "sent, waiting for a reply",
  replied: "vendor replied",
  failed: "failed, nothing sent",
  reconciliation_required: "send result unknown, retry to check",
  superseded: "outdated: the approved option changed",
};
const EDITABLE = new Set<EnquiryState>(["drafted", "approved", "rejected"]);

/** Vendor enquiries: Pip drafts, every member approves the exact email, the host sends. */
export default function Enquiries({
  enquiries,
  proposalRevision,
  canDraft,
  members,
  uid,
  isOwner,
  update,
}: {
  enquiries: Enquiry[];
  proposalRevision: number | null;
  canDraft: boolean;
  members: { id: string; name: string }[];
  uid: string;
  isOwner: boolean;
  update: (body: object) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [questions, setQuestions] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ vendor_name: "", vendor_email: "", subject: "", body: "" });
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? "Participant";

  async function save(body: object) {
    setBusy(true);
    setError("");
    try {
      await update(body);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the enquiry.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function edit(e: Enquiry) {
    setEditing(e.id);
    setForm({
      vendor_name: e.vendor?.name ?? "",
      vendor_email: e.vendor?.email ?? "",
      subject: e.draft.subject,
      body: e.draft.body,
    });
  }

  if (!enquiries.length && !canDraft) return null;
  return (
    <section className="card span-3 enquiries" aria-label="Vendor enquiries">
      <h3 className="eyebrow">Vendor enquiries</h3>
      <p className="fine">
        Pip drafts an email to a vendor about the approved option. Everyone approves the
        exact text and recipient, then the host sends it. Nothing is booked or paid.
      </p>
      {error && <p role="alert">{error}</p>}
      {canDraft && isOwner && proposalRevision && (
        <div className="row">
          <label className="grow">
            Questions for the vendor (optional, one per line)
            <textarea
              rows={2}
              value={questions}
              maxLength={1000}
              onChange={(e) => setQuestions(e.target.value)}
            />
          </label>
          <button
            className="btn-dark"
            disabled={busy}
            onClick={async () => {
              const ok = await save({
                action: "draft_enquiry",
                proposal_revision: proposalRevision,
                questions: questions
                  .split("\n")
                  .map((q) => q.trim().slice(0, 200))
                  .filter(Boolean)
                  .slice(0, 5),
              });
              if (ok) setQuestions("");
            }}
          >
            {busy ? "Drafting…" : "Draft enquiry"}
          </button>
        </div>
      )}
      {enquiries.map((e) => (
        <article
          key={e.id}
          className="enquiry"
          aria-label={`Enquiry ${e.ref}`}
          data-enquiry-state={e.state}
        >
          <h4>
            {e.vendor ? `To ${e.vendor.name} <${e.vendor.email}>` : "No vendor yet"} ·{" "}
            <span className={`pill ${e.state}`}>{LABEL[e.state]}</span>
          </h4>
          {e.edited_by && <p className="fine">Edited by {name(e.edited_by)}</p>}
          {editing === e.id ? (
            <form
              className="enquiry-form"
              onSubmit={async (event) => {
                event.preventDefault();
                const ok = await save({
                  action: "edit_enquiry",
                  enquiry_id: e.id,
                  revision: e.revision,
                  ...form,
                });
                if (ok) setEditing(null);
              }}
            >
              <label>
                Vendor name
                <input
                  required
                  maxLength={80}
                  value={form.vendor_name}
                  onChange={(ev) => setForm({ ...form, vendor_name: ev.target.value })}
                />
              </label>
              <label>
                Vendor email
                <input
                  required
                  type="email"
                  maxLength={254}
                  value={form.vendor_email}
                  onChange={(ev) => setForm({ ...form, vendor_email: ev.target.value })}
                />
              </label>
              <label>
                Subject
                <input
                  required
                  maxLength={150}
                  value={form.subject}
                  onChange={(ev) => setForm({ ...form, subject: ev.target.value })}
                />
              </label>
              <label>
                Email
                <textarea
                  required
                  rows={10}
                  maxLength={4000}
                  value={form.body}
                  onChange={(ev) => setForm({ ...form, body: ev.target.value })}
                />
              </label>
              <p className="fine">Saving clears every approval; everyone approves again.</p>
              <div className="row">
                <button className="btn-dark" disabled={busy}>
                  Save draft
                </button>
                <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="email-preview">
              <p>
                <strong>Subject:</strong> {e.draft.subject} [{e.ref}]
              </p>
              <pre>{e.draft.body}</pre>
            </div>
          )}
          <ul aria-label="Enquiry approvals" className="votes">
            {e.voters.map((voter) => (
              <li key={voter} className="vote" data-vote={e.votes[voter] || "waiting"}>
                <span className={`mini-avatar tone-${tone(voter)}`} aria-hidden="true">
                  {initials(name(voter))}
                </span>
                {name(voter)}:{" "}
                {e.votes[voter] === "approve"
                  ? "approved"
                  : e.votes[voter] === "reject"
                    ? "rejected"
                    : "waiting"}
              </li>
            ))}
          </ul>
          {e.error && <p className="board-conflict">{e.error}</p>}
          {e.check_error && <p className="board-conflict">{e.check_error}</p>}
          {e.reply && (
            <blockquote className="reply" aria-label="Vendor reply">
              <p className="fine">Reply from {e.reply.from} (unverified vendor text):</p>
              <p>{e.reply.snippet}</p>
            </blockquote>
          )}
          <div className="row">
            {e.state === "drafted" && e.voters.includes(uid) && editing !== e.id && (
              <>
                <button
                  className="btn-teal"
                  disabled={busy || !e.vendor}
                  title={e.vendor ? undefined : "Add a vendor first"}
                  onClick={() =>
                    void save({
                      action: "vote_enquiry",
                      enquiry_id: e.id,
                      revision: e.revision,
                      approve: true,
                    })
                  }
                >
                  Approve revision {e.revision}
                </button>
                <button
                  className="btn-ghost"
                  disabled={busy}
                  onClick={() =>
                    void save({
                      action: "vote_enquiry",
                      enquiry_id: e.id,
                      revision: e.revision,
                      approve: false,
                    })
                  }
                >
                  Reject
                </button>
              </>
            )}
            {EDITABLE.has(e.state) && editing !== e.id && (
              <button className="btn-ghost" disabled={busy} onClick={() => edit(e)}>
                {e.vendor ? "Edit" : "Add vendor and edit"}
              </button>
            )}
            {isOwner && ["approved", "failed", "reconciliation_required"].includes(e.state) && (
              <button
                className="btn-dark"
                disabled={busy}
                onClick={() => void save({ action: "send_enquiry", enquiry_id: e.id })}
              >
                {e.state === "approved"
                  ? `Send to ${e.vendor?.email}`
                  : "Retry (checks the Sent folder first)"}
              </button>
            )}
            {["sent", "replied"].includes(e.state) && (
              <button
                className="btn-ghost"
                disabled={busy || Boolean(e.checking)}
                onClick={() => void save({ action: "check_replies", enquiry_id: e.id })}
              >
                {e.checking ? "Checking…" : "Check replies"}
              </button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
