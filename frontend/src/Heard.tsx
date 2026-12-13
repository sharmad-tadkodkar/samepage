import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "./ui";

export type Suggestion = {
  id: string;
  kind: "preference" | "budget";
  destination?: string;
  budget_per_person_inr?: number;
  quote: string;
};

/** "Pip heard you…" offers. The server sends each person only their own. */
export function Heard({
  suggestions,
  answer,
}: {
  suggestions: Suggestion[];
  answer: (id: string, accept: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState("");
  return (
    <ul className="heard" aria-label="Pip heard you">
      <AnimatePresence initial={false}>
        {suggestions.map((s) => (
          <motion.li
            key={s.id}
            className="glass heard-chip"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9 }}
          >
            <Icon name="sparkle" />
            <span>
              {s.quote && <span className="fine">Pip heard you: “{s.quote}”. </span>}
              {s.kind === "preference"
                ? `Add ${s.destination} as your preference?`
                : `Suggest ₹${s.budget_per_person_inr?.toLocaleString("en-IN")} per person?`}
            </span>
            <button
              className="btn-teal btn-small"
              disabled={busy === s.id}
              onClick={() => {
                setBusy(s.id);
                void answer(s.id, true).finally(() => setBusy(""));
              }}
            >
              Add
            </button>
            <button
              className="btn-ghost btn-small"
              disabled={busy === s.id}
              onClick={() => {
                setBusy(s.id);
                void answer(s.id, false).finally(() => setBusy(""));
              }}
            >
              Dismiss
            </button>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

/** Room title and agenda; the host edits them, Pip reads them as context. */
export function Agenda({
  title,
  agenda,
  host,
  save,
}: {
  title: string;
  agenda: string;
  host: boolean;
  save: (title: string, agenda: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title, agenda });
  const [busy, setBusy] = useState(false);
  if (!agenda && !host) return null;
  return (
    <section className="glass agenda" aria-label="Agenda">
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void save(draft.title, draft.agenda)
              .then(() => setEditing(false))
              .finally(() => setBusy(false));
          }}
        >
          <label>
            Room title
            <input
              required
              maxLength={60}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            Agenda
            <textarea
              maxLength={600}
              rows={4}
              value={draft.agenda}
              placeholder={"Dates\nBudget\nWhere to"}
              onChange={(e) => setDraft({ ...draft, agenda: e.target.value })}
            />
          </label>
          <button className="btn-teal btn-small" disabled={busy}>
            Save agenda
          </button>{" "}
          <button type="button" className="btn-ghost btn-small" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <h2 className="eyebrow">Agenda</h2>
          {agenda ? (
            <ul className="agenda-text">
              {agenda
                .split("\n")
                .filter((line) => line.trim())
                .map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
            </ul>
          ) : (
            <p className="agenda-text">Add an agenda so Pip knows what to track.</p>
          )}
          {host && (
            <button
              className="btn-link"
              onClick={() => {
                setDraft({ title, agenda });
                setEditing(true);
              }}
            >
              Edit agenda
            </button>
          )}
        </>
      )}
    </section>
  );
}
