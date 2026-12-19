import { STATE_LABEL, type cardList, type CanvasState } from "./Canvas";
import { firstChoices } from "./consensus";
import type { Board } from "./DecisionBoard";
import type { PrivateView } from "./Planning";
import { Icon } from "./ui";

/** Every card on the canvas, locked ones ticked. */
export function Progress({ cards }: { cards: ReturnType<typeof cardList> }) {
  const done = cards.filter((c) => c.state === "agreed").length;
  return (
    <section className="glass widget" aria-label="Trip progress">
      <header className="widget-head">
        <Icon name="flag" />
        <div>
          <h2>Trip progress</h2>
          <p className="fine">
            {done} of {cards.length} decisions locked
          </p>
        </div>
      </header>
      <div className="segments" aria-hidden="true">
        {cards.map((c) => (
          <i key={c.id} data-state={c.state} />
        ))}
      </div>
      <ul className="track">
        {cards.map((c) => (
          <li key={c.id} data-done={c.state === "agreed"}>
            <span className="tick" aria-hidden="true" />
            <span className="grow">
              {c.title}
              {c.state === "agreed" && c.summary ? ` — ${c.summary}` : ""}
              <span className="sr-only"> ({STATE_LABEL[c.state]})</span>
            </span>
            {c.state === "agreed" && <Icon name="lock" />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Shares of the trip-vibe card's mentions. */
export function Pulse({ canvas }: { canvas: CanvasState }) {
  const vibe = canvas.topics.find((t) => t.category === "vibe");
  const rows = [...(vibe?.options ?? [])].sort((a, b) => b.mentions - a.mentions).slice(0, 4);
  const total = rows.reduce((sum, o) => sum + o.mentions, 0);
  return (
    <section className="glass widget" aria-label="Group pulse">
      <header className="widget-head">
        <Icon name="people" />
        <div>
          <h2>Group pulse</h2>
          <p className="fine">What the group is leaning towards</p>
        </div>
      </header>
      {rows.length ? (
        <ul className="pulse">
          {rows.map((o) => {
            const share = Math.round((o.mentions / total) * 100);
            return (
              <li key={o.id}>
                <span className="grow">
                  {o.label}
                  <span className="bar" aria-hidden="true">
                    <i style={{ width: `${share}%` }} />
                  </span>
                </span>
                <b>{share}%</b>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="fine">Fills in once the group talks about the kind of trip it wants.</p>
      )}
    </section>
  );
}

export function Consensus({ board }: { board: Board }) {
  const { n, total, top } = firstChoices(board.entries);
  return (
    <section className="glass widget consensus" aria-label="Consensus so far">
      <Icon name="pin" />
      <div>
        <h2>Consensus so far</h2>
        {total === 0 ? (
          <p className="fine">No first choices yet.</p>
        ) : top.length === 1 ? (
          <p>
            <b>{top[0]}</b> ({Math.round((n / total) * 100)}% agreement)
            <span className="fine"> · {n} of {total} put it first</span>
          </p>
        ) : (
          <p>Split: {top.join(", ")} have {n} first choice{n > 1 ? "s" : ""} each</p>
        )}
      </div>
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
