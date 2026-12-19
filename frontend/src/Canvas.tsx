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
type Option = { id: string; label: string; picked: boolean; mentions: number };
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

/** "Pip is listening…" above the canvas, with what it is updating. */
function PipStrip({ pipOn, ai, updating }: { pipOn: boolean; ai: AiState | null; updating?: string }) {
  const text = !pipOn
    ? "Pip is off. The host can turn it on to build this canvas from your conversation."
    : ai?.state === "speaking"
      ? "Pip is answering the room…"
      : ai?.state === "thinking"
        ? "Pip is thinking…"
        : updating
          ? `Pip is updating ${updating}…`
          : "Pip is listening and updating the canvas…";
  return (
    <div className="pip-strip glass" role="status" data-on={pipOn}>
      <Icon name="sparkle" />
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
        {shown.map((o) => (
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
        ))}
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
      <PipStrip pipOn={pipOn} ai={ai} updating={list.find((c) => c.id === active)?.title} />
      {error && <p role="alert">{error}</p>}
      {SECTIONS.map((section, i) => {
        const cards = list.filter((c) => c.section === i);
        if (!cards.length) return null;
        return (
          <section key={section} className="canvas-section" aria-labelledby={`section-${i}`}>
            <h2 className="section-head" id={`section-${i}`}>
              {String(i + 1).padStart(2, "0")} / {section}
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
                      data-size={card.size}
                      data-state={card.state}
                      data-active={glowing}
                      data-collapsed={collapsed}
                      aria-labelledby={`card-${card.id}`}
                      initial={{ opacity: 0, scale: 0.94, y: 16 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.94 }}
                      transition={{ type: "spring", stiffness: 260, damping: 26 }}
                    >
                      <header className="dcard-head">
                        <span className="dcard-icon">
                          <Icon name={card.icon} />
                        </span>
                        <div className="grow">
                          <h3 id={`card-${card.id}`}>{card.title}</h3>
                          {!collapsed && <p className="dcard-hint">{card.hint}</p>}
                        </div>
                        <span className="state" data-state={glowing ? "active" : card.state}>
                          {glowing && <Icon name="sparkle" />}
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
