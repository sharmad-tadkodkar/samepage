import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import DecisionBoard, { amount, placeGroups, type Board } from "./DecisionBoard";
import type { AiState } from "./Pet";
import type { Plan } from "./Planning";
import { firstChoices } from "./consensus";
import { Icon } from "./ui";

export type State = "discussing" | "shortlisted" | "awaiting" | "agreed";
type TopicId = "dates" | "areas" | "activities" | "stay" | "food" | "transport" | "vibe" | "questions";
type CardId = "destination" | "budget" | TopicId;
type Option = { id: string; label: string; picked: boolean; mentions: number; url?: string };
export type Topic = { category: TopicId; state: State; options: Option[]; at: number };
export type CanvasState = { topics: Topic[]; active: { category: string; at: number } | null };
type IconName = Parameters<typeof Icon>[0]["name"];
type Spec = {
  id: CardId;
  title: string;
  hint: string;
  size: "small" | "medium" | "large" | "wide";
  section: number;
  icon: IconName;
};

// Planning order: foundational decisions stay above the ones that depend on them.
export const CARDS: Spec[] = [
  { id: "destination", title: "Destination", hint: "Where the group could go", size: "small", section: 0, icon: "pin" },
  { id: "budget", title: "Budget", hint: "Per person", size: "small", section: 0, icon: "wallet" },
  { id: "dates", title: "Dates & duration", hint: "When, and for how long", size: "small", section: 0, icon: "calendar" },
  { id: "areas", title: "Areas to explore", hint: "Regions, beaches and neighbourhoods", size: "large", section: 1, icon: "map" },
  { id: "activities", title: "Activities & experiences", hint: "Things to do, experiences and events", size: "large", section: 1, icon: "sparkle" },
  { id: "stay", title: "Accommodation", hint: "Where to stay", size: "medium", section: 2, icon: "bed" },
  { id: "food", title: "Food & dining", hint: "What and where to eat", size: "medium", section: 2, icon: "food" },
  { id: "transport", title: "Transportation", hint: "Getting there and around", size: "medium", section: 2, icon: "car" },
  { id: "vibe", title: "Trip vibe", hint: "The experience you're going for", size: "medium", section: 2, icon: "vibe" },
  { id: "questions", title: "Open questions", hint: "Unresolved decisions and conflicts", size: "wide", section: 3, icon: "question" },
];
const SECTIONS = ["The essentials", "Shape the experience", "Work out the details", "Still open"];
export const STATE_LABEL: Record<State, string> = {
  discussing: "Discussing",
  shortlisted: "Shortlisted",
  awaiting: "Awaiting approval",
  agreed: "Agreed",
};
// Small pen sketches for the two big cards; every other card gets the heading scribble from CSS.
const DOODLES: Partial<Record<CardId, string>> = {
  areas:
    "M3 41c6-8 12-10 18-5 5-7 14-9 24 5M34.2 8.8c3-.2 5.2 2.2 5 5.2-.2 2.8-2.6 4.8-5.4 4.6-2.8-.2-4.6-2.6-4.4-5.2.2-2.6 2.2-4.6 5.2-4.4M34 3.6v2.2M42.4 13.8h2.2M40.6 6.8l1.6-1.6M8 17q2-2.2 4 0 2-2.2 4 0M14 44h4M26 45h7",
  activities:
    "M30 5l11 13-12.6 10.4L19 15.6zM30 5l-1.6 23.4M19 15.6l22 2.4M28.4 28.4c-2.4 4 2 6.4-.8 10.2-2.6 3.4.8 5.8-1.6 8.4M25.6 34l3.4 1.2M25.4 40.6l3.2 1",
};
const GLOW = 20; // seconds a card glows after Pip updates it

/** Every card on the canvas, in planning order, with its state and a one-line summary. */
export function cardList(board: Board, canvas: CanvasState, plan: Plan) {
  const places = firstChoices(board.entries);
  const budgets = board.entries.filter((e) => e.kind === "constraint");
  const confirmed = budgets.find((c) => c.status === "confirmed");
  const known: Partial<Record<CardId, { state: State; summary: string }>> = {
    destination: {
      state:
        plan.proposal?.status === "approved" || (places.total > 1 && places.n === places.total)
          ? "agreed"
          : places.total
            ? "shortlisted"
            : "discussing",
      summary: placeGroups(board.entries)[0]?.name ?? "",
    },
    budget: {
      state: confirmed ? "agreed" : budgets.length ? "awaiting" : "discussing",
      summary: confirmed?.kind === "constraint" ? amount(confirmed) : "",
    },
  };
  for (const t of canvas.topics)
    known[t.category] = {
      state: t.state,
      summary: t.options.filter((o) => o.picked).map((o) => o.label).join(", "),
    };
  return CARDS.flatMap((spec) => (known[spec.id] ? [{ ...spec, ...known[spec.id]! }] : []));
}

/** A voice write to the board glows its card too. */
function useBoardGlow(board: Board) {
  const seen = useRef<Map<string, number> | null>(null);
  const [glow, setGlow] = useState<{ category: string; at: number } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map(board.entries.map((e) => [e.id, e.revision]));
    const fresh = board.entries.filter(
      (e) => e.kind !== "proposal" && before && before.get(e.id) !== e.revision && e.last_change?.turn_id,
    );
    if (fresh.length)
      setGlow({ category: fresh.at(-1)!.kind === "preference" ? "destination" : "budget", at: Date.now() / 1000 });
  }, [board]);
  return glow;
}

export type Mood = "listening" | "thinking" | "scribbling" | "suggesting" | "waiting" | "secret";
// Pip is an egg-shaped pen doodle: dot eyes, one line or dot for a mouth; a hand to the chin while thinking.
const MOUTH: Record<Mood, string> = {
  listening: "M22.6 28.4q1.7.8 3.4 0",
  thinking: "",
  scribbling: "M22.4 28.6h3.2",
  suggesting: "M21.2 27.2q3 3.4 6 0",
  waiting: "M22.6 28.6h3",
  secret: "", // a finger covers the lips
};
// One open outline: the fill closes it (so the hand hides the chin behind it), the stroke does not.
const HAND =
  "M11 44.6l3.2-4.2c-.4-1.2.2-2.4 0-3.6-.2-1.2-1.2-2-1.4-3.2-.2-.9.9-1.4 1.5-.6l1.8 2.8 6.6-4.2c1.1-.7 2.6-.2 2.4.9-.1.6-.7 1-1.4 1.4l-3.6 2.4c1 .1 1.2 1.3.2 1.6l-.6.1c.9.2.9 1.4-.1 1.6.4 1.4-.6 2.4-1.8 2.4-1 1.1-2.4 1.5-3.6 1.6l-1.8 3";

/** Pip as a small pen-doodle face; the expression follows what Pip is doing. */
export function PipFace({ mood }: { mood: Mood }) {
  const eyeY = mood === "thinking" ? 17.8 : mood === "scribbling" ? 19.4 : 18.5;
  return (
    <svg className="pip-face" data-mood={mood} viewBox="0 0 48 48" aria-hidden="true">
      <path className="pip-head" d="M19 4.6C21.4 2.8 24 2 26.6 2.1c8 .5 14.4 8.5 14.2 18.3-.2 11-7.2 19.8-15.4 19.8C17 40.2 11 32 11 21.4c0-8 3-14.2 8.6-17M18.6 5.8l2.8-1.5" />
      <path className="pip-sprout" d="M27.2 2.2c-.2-1.8.4-3.4 1.6-4.4M28.8-2.2c.6-1.8 2.6-2.6 3.6-1.4.8 1.2-1 2.6-3.6 1.4" />
      {mood === "waiting" || mood === "secret" ? (
        <path d="M19.4 18.6q1.1.9 2.2 0M28 18.8q1.1.9 2.2 0" />
      ) : (
        <g className="pip-eyes" stroke="none" fill="currentColor">
          <circle cx="20.5" cy={eyeY} r="1.15" />
          <circle cx="29.1" cy={eyeY + 0.3} r="1.15" />
        </g>
      )}
      {mood === "thinking" ? (
        <circle className="pip-lips" cx="24.1" cy="28.2" r="1.35" fill="currentColor" stroke="none" />
      ) : (
        <path className="pip-lips" d={MOUTH[mood]} />
      )}
      {mood === "thinking" && <path className="pip-hand" d={HAND} />}
      {/* "shh": the same hand, raised so the finger rests over the lips */}
      {mood === "secret" && <path className="pip-hand" d={HAND} transform="translate(-0.6 -4.4)" />}
      {mood === "suggesting" && (
        <g className="pip-blush" stroke="none">
          <circle cx="16.4" cy="25.4" r="1.7" />
          <circle cx="33.4" cy="25.6" r="1.7" />
        </g>
      )}
      {mood === "scribbling" && <path className="pip-mark" d="M38.6 38.6l5.4-5.8 1.6 1.6-5.4 5.8-2.4.8z" />}
    </svg>
  );
}

/** "Pip is listening…" above the canvas, with what it is updating. */
function PipStrip({
  pipOn,
  ai,
  updating,
  drawing,
}: {
  pipOn: boolean;
  ai: AiState | null;
  updating?: string;
  drawing?: string;
}) {
  const [mood, text]: [Mood, string] = !pipOn
    ? ["waiting", "Pip is off. The host can turn it on to build this canvas from your conversation."]
    : ai?.state === "speaking"
      ? ["suggesting", "Pip is answering the room…"]
      : ai?.state === "thinking"
        ? ["thinking", "Pip is thinking…"]
        : drawing
          ? ["scribbling", `Pip is drawing a new card: ${drawing}…`]
          : updating
            ? ["scribbling", `Pip is scribbling on ${updating}…`]
            : ["listening", "Pip is listening and scribbling…"];
  return (
    <div className="pip-strip glass" role="status" data-on={pipOn} data-mood={mood}>
      <PipFace mood={mood} />
      <span className="grow">{text}</span>
      {pipOn && (
        <span className="wave" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            <i key={i} style={{ animationDelay: `${(i * 137) % 900}ms` }} />
          ))}
        </span>
      )}
    </div>
  );
}

function TopicBody({
  topic,
  spec,
  host,
  act,
}: {
  topic: Topic;
  spec: Spec;
  host: boolean;
  act: (body: object) => Promise<boolean>;
}) {
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (body: object) => {
    setBusy(true);
    const ok = await act({ category: topic.category, ...body });
    setBusy(false);
    return ok;
  };
  const locked = topic.state === "agreed";
  const options = [...topic.options].sort(
    (a, b) => Number(b.picked) - Number(a.picked) || b.mentions - a.mentions,
  );
  const limit = spec.size === "large" || spec.size === "wide" ? 8 : 5;
  const shown = all ? options : options.slice(0, limit);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await run({ action: "add", label: new FormData(form).get("label") })) {
      form.reset();
      setAdding(false);
    }
  }
  return (
    <>
      <div className="opts">
        {shown.map((o) =>
          o.url ? (
            <span key={o.id} className="opt opt-linked" data-picked={o.picked}>
              <button
                aria-pressed={o.picked}
                aria-label={`Shortlist ${o.label}`}
                disabled={busy || locked}
                onClick={() => void run({ action: "pick", option_id: o.id, picked: !o.picked })}
              >
                <span className="tick" aria-hidden="true" />
              </button>
              <a href={o.url} target="_blank" rel="noopener noreferrer">
                {o.label}
                <span aria-hidden="true"> ↗</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              {o.mentions > 1 && <span className="count">{o.mentions}</span>}
            </span>
          ) : (
          <button
            key={o.id}
            className="opt"
            aria-pressed={o.picked}
            disabled={busy || locked}
            title={o.mentions > 1 ? `Came up ${o.mentions} times` : undefined}
            onClick={() => void run({ action: "pick", option_id: o.id, picked: !o.picked })}
          >
            <span className="tick" aria-hidden="true" />
            {o.label}
            {o.mentions > 1 && <span className="count">{o.mentions}</span>}
          </button>
          ),
        )}
        {options.length > limit && (
          <button className="btn-link" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : `+${options.length - limit} more`}
          </button>
        )}
        {!locked &&
          (adding ? (
            <form className="opt-add" onSubmit={(e) => void add(e)}>
              <label className="sr-only" htmlFor={`add-${spec.id}`}>
                Add to {spec.title}
              </label>
              <input id={`add-${spec.id}`} name="label" required maxLength={60} placeholder="Add an idea" autoFocus />
              <button className="btn-light btn-small" disabled={busy}>
                Add
              </button>
            </form>
          ) : (
            <button className="opt opt-plus" aria-label={`Add to ${spec.title}`} onClick={() => setAdding(true)}>
              +
            </button>
          ))}
      </div>
      {(host ? topic.state !== "discussing" : topic.state === "awaiting") && (
        <footer className="dcard-foot">
          {host && !locked && (
            <button
              className={topic.state === "awaiting" ? "btn-teal btn-small" : "btn-ghost btn-small"}
              disabled={busy}
              onClick={() => void run({ action: "agree", agreed: true })}
            >
              <Icon name="lock" />
              Lock in
            </button>
          )}
          {host && locked && (
            <button className="btn-link" disabled={busy} onClick={() => void run({ action: "agree", agreed: false })}>
              Reopen
            </button>
          )}
          {!host && topic.state === "awaiting" && (
            <span className="fine">Sounds agreed. Waiting for the host to lock it in.</span>
          )}
        </footer>
      )}
    </>
  );
}

/** The living decision canvas: cards appear as topics come up in the conversation. */
export default function Canvas({
  board,
  canvas,
  plan,
  members,
  uid,
  owner,
  pipOn,
  ai,
  updateBoard,
  updateCanvas,
}: {
  pipOn: boolean;
  ai: AiState | null;
  board: Board;
  canvas: CanvasState;
  plan: Plan;
  members: { id: string; name: string }[];
  uid: string;
  owner: string;
  updateBoard: (body: object) => Promise<void>;
  updateCanvas: (body: object) => Promise<void>;
}) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [opened, setOpened] = useState<string[]>([]); // agreed cards shown in full
  const [starting, setStarting] = useState<Spec | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 4000);
    return () => clearInterval(timer);
  }, []);
  const boardGlow = useBoardGlow(board);
  // shortcut: compares the server's clock with this one; a skewed device glows longer or not at all.
  const active = [canvas.active, boardGlow]
    .filter((a) => a && now - a.at < GLOW)
    .sort((a, b) => b!.at - a!.at)[0]?.category;
  const list = cardList(board, canvas, plan);
  const host = uid === owner;
  // A card that was not on the board a moment ago: Pip is drawing it.
  const seen = useRef<Set<string> | null>(null);
  const [drawing, setDrawing] = useState<string>();
  const ids = list.map((c) => c.id).join();
  useEffect(() => {
    const before = seen.current;
    seen.current = new Set(ids.split(","));
    const fresh = before && list.find((c) => !before.has(c.id));
    if (fresh) setDrawing(fresh.title);
  }, [ids]); // ids stands for list: a new list object every render
  useEffect(() => {
    if (!drawing) return;
    const timer = setTimeout(() => setDrawing(undefined), 6000);
    return () => clearTimeout(timer);
  }, [drawing]);
  async function act(body: object) {
    setError("");
    try {
      await updateCanvas(body);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the canvas.");
      return false;
    }
  }
  const body = (card: (typeof list)[number]): ReactNode => {
    if (card.id === "destination" || card.id === "budget")
      return (
        <DecisionBoard
          part={card.id === "destination" ? "places" : "budget"}
          board={board}
          members={members}
          uid={uid}
          owner={owner}
          update={updateBoard}
        />
      );
    const topic = canvas.topics.find((t) => t.category === card.id)!;
    return <TopicBody topic={topic} spec={card} host={host} act={act} />;
  };
  const missing = CARDS.filter((c) => c.id !== "destination" && c.id !== "budget" && !list.some((x) => x.id === c.id));
  return (
    <div className="canvas" aria-label="Decision canvas">
      <PipStrip pipOn={pipOn} ai={ai} updating={list.find((c) => c.id === active)?.title} drawing={drawing} />
      {error && <p role="alert">{error}</p>}
      {SECTIONS.map((section, i) => {
        const cards = list.filter((c) => c.section === i);
        if (!cards.length) return null;
        return (
          <section key={section} className="canvas-section" aria-labelledby={`section-${i}`}>
            <h2 className="section-head" id={`section-${i}`}>
              <span className="section-num">{String(i + 1).padStart(2, "0")}</span> {section}
            </h2>
            <div className="cards">
              <AnimatePresence initial={false}>
                {cards.map((card) => {
                  // Board cards stay open: their entries keep corrections after agreement.
                  const folds = card.state === "agreed" && card.id !== "destination" && card.id !== "budget";
                  const collapsed = folds && !opened.includes(card.id);
                  const glowing = active === card.id;
                  return (
                    <motion.section
                      layout
                      key={card.id}
                      className="dcard glass"
                      data-card={card.id}
                      data-size={card.size}
                      data-state={card.state}
                      data-active={glowing}
                      data-collapsed={collapsed}
                      aria-labelledby={`card-${card.id}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.25 }}
                    >
                      {/* the outline drawn in by pen when a card first appears (CSS animates it once) */}
                      <svg className="dcard-ink" aria-hidden="true">
                        <rect width="100%" height="100%" rx="20" pathLength={1} />
                      </svg>
                      {DOODLES[card.id] && (
                        <svg className="card-doodle doodle" viewBox="0 0 48 48" aria-hidden="true">
                          <path d={DOODLES[card.id]} />
                        </svg>
                      )}
                      <header className="dcard-head">
                        <span className="dcard-icon">
                          <Icon name={card.icon} />
                        </span>
                        <div className="grow">
                          <h3 id={`card-${card.id}`}>{card.title}</h3>
                          {!collapsed && <p className="dcard-hint">{card.hint}</p>}
                        </div>
                        <span className="state" data-state={glowing ? "active" : card.state}>
                          {glowing ? <Icon name="sparkle" /> : card.state === "agreed" && <Icon name="check" />}
                          {glowing ? "Pip is updating" : STATE_LABEL[card.state]}
                        </span>
                      </header>
                      {collapsed ? (
                        <button
                          className="dcard-summary"
                          aria-expanded={false}
                          onClick={() => setOpened([...opened, card.id])}
                        >
                          <Icon name="check" />
                          <span className="grow">{card.summary || "Agreed"}</span>
                          <span className="fine">Show</span>
                        </button>
                      ) : (
                        <>
                          {body(card)}
                          {folds && (
                            <button
                              className="btn-link"
                              aria-expanded={true}
                              onClick={() => setOpened(opened.filter((id) => id !== card.id))}
                            >
                              Collapse
                            </button>
                          )}
                        </>
                      )}
                    </motion.section>
                  );
                })}
              </AnimatePresence>
            </div>
          </section>
        );
      })}
      {missing.length > 0 && (
        <section className="dcard ghost" aria-label="Topics not discussed yet">
          <p className="dcard-hint">
            Cards appear here as these come up in the conversation. Start one yourself:
          </p>
          <div className="opts">
            {missing.map((c) => (
              <button
                key={c.id}
                className="opt"
                aria-pressed={starting?.id === c.id}
                onClick={() => setStarting(starting?.id === c.id ? null : c)}
              >
                <Icon name={c.icon} />
                {c.title}
              </button>
            ))}
          </div>
          {starting && (
            <form
              className="opt-add"
              onSubmit={(event) => {
                event.preventDefault();
                const label = new FormData(event.currentTarget).get("label");
                void act({ action: "add", category: starting.id, label }).then((ok) => ok && setStarting(null));
              }}
            >
              <label className="sr-only" htmlFor="start-card">
                First idea for {starting.title}
              </label>
              <input id="start-card" name="label" required maxLength={60} placeholder={`First idea for ${starting.title}`} autoFocus />
              <button className="btn-light btn-small">Add</button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
