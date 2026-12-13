import type { ReactNode, RefObject } from "react";
import { CRITTERS, Critter, type CritterId } from "./Critters";

const KINDS: [string, string, boolean][] = [
  ["Trips", "M3 14l18-7-6 16-3-7-9-2zM12 16l-3 4", true],
  ["Renovation", "M4 11l8-7 8 7v9H4zM10 20v-5h4v5", false],
  ["Family event", "M8 8a2.5 2.5 0 1 0 0-.1M16 8a2.5 2.5 0 1 0 0-.1M4 20v-4a4 4 0 0 1 8 0v4M12 20v-4a4 4 0 0 1 8 0v4", false],
  ["Wedding", "M12 21a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM9.5 5.5 12 3l2.5 2.5-2.5 2.5z", false],
  ["Party", "M4 20l5-13 8 8zM14 4v2M19 9h2M17 6l2-2", false],
];
// Seat centre x and head top y, in % of the stage. The two end seats sit in front of the table.
const SEATS: [number, number][] = [[12, 36], [27, 21], [42, 13], [58, 13], [73, 21], [88, 36]];
const sparkle = "M12 2c.6 5 2.4 7.4 10 10-7.6 2.6-9.4 5-10 10-.6-5-2.4-7.4-10-10C9.6 9.4 11.4 7 12 2z";

type Props = {
  name: string;
  onName: (name: string) => void;
  avatar: CritterId;
  onAvatar: (id: CritterId) => void;
  joining: boolean;
  ready: boolean;
  status: ReactNode;
  nameInput: RefObject<HTMLInputElement | null>;
  onSubmit: () => void;
  onNewRoom: () => void;
};

export default function Lobby({ name, onName, avatar, onAvatar, joining, ready, status, nameInput, onSubmit, onNewRoom }: Props) {
  return (
    <main className="cs">
      <header className="cs-head">
        <span className="cs-brand">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={sparkle} /></svg>
          SamePage
        </span>
        <nav className="cs-tabs glass" aria-label="What are you planning?">
          {KINDS.map(([label, icon, live]) => (
            <button
              key={label}
              type="button"
              className={live ? "cs-tab on" : "cs-tab"}
              aria-pressed={live}
              disabled={!live}
              title={live ? undefined : "Coming soon"}
              onClick={() => nameInput.current?.focus()}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>
              {label}
              {!live && <span className="cs-soon">Soon</span>}
            </button>
          ))}
        </nav>
      </header>

      <h1 className="cs-title">
        Who’s in the <span>room?</span>
      </h1>
      <p className="cs-sub">Pick your character, add your name, and shape the plan together.</p>
      {status}

      <div className="cs-bubble glass">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={KINDS[0][1]} /></svg>
        <span>
          <b>{joining ? "You’re invited" : "Trip planning"}</b>
          <small>{joining ? "Your group is waiting at the table" : "Weekend getaway · decide it out loud"}</small>
        </span>
        <span className="cs-live">Live</span>
      </div>
      <div className="cs-stage">
        <div className="cs-table" aria-hidden="true">
          <div className="cs-disc">
            <svg viewBox="0 0 24 24"><path d={sparkle} /></svg>
          </div>
        </div>
        {CRITTERS.map((c, i) => {
          const on = c.id === avatar;
          return (
            <button
              key={c.id}
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              className={"cs-seat" + (on ? " on" : "") + (i === 0 || i === 5 ? " front" : "")}
              style={{ left: SEATS[i][0] + "%", top: SEATS[i][1] + "%", animationDelay: i * -0.45 + "s" }}
              onClick={() => onAvatar(c.id)}
            >
              <span className="cs-tag">{on ? name.trim() || "You" : c.label}</span>
              <span className="cs-chair" />
              <span className="cs-glow" />
              <Critter id={c.id} className="cs-body" />
            </button>
          );
        })}
      </div>

      <form
        className="cs-bar glass"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <label className="cs-name">
          Your name
          <input
            ref={nameInput}
            aria-label="Your display name"
            required
            maxLength={35}
            value={name}
            placeholder="Enter your name…"
            onChange={(e) => onName(e.target.value)}
          />
        </label>
        <fieldset className="cs-picks">
          <legend className="sr-only">Your character</legend>
          {CRITTERS.map((c) => (
            <label key={c.id} className="cs-pick" title={c.label}>
              <input type="radio" name="avatar" value={c.id} checked={c.id === avatar} onChange={() => onAvatar(c.id)} />
              <Critter id={c.id} />
              <span className="sr-only">{c.label}</span>
            </label>
          ))}
        </fieldset>
        <div className="cs-go">
          <button className="cs-join" disabled={!ready}>
            {joining ? "Join room" : "Create room"}
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
          {joining && (
            <button type="button" className="btn-link" onClick={onNewRoom}>
              Create a new room instead
            </button>
          )}
        </div>
      </form>
    </main>
  );
}
