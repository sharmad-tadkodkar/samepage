import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Icon, initials, tone } from "./ui";

type Member = {
  id: string;
  name: string;
  role: string;
  active: boolean;
  online: boolean;
  consent: boolean;
};
export type View = "room" | "plan" | "notes";
const TABS: Record<View, string> = { room: "Room", plan: "Plan", notes: "Notes" };

export default function TopBar({
  title,
  pipOn,
  pipMode,
  onPipMode,
  hearing,
  onConsent,
  connected,
  members,
  uid,
  invite,
  view,
  onView,
  badge,
  leaving,
  onLeave,
  onHome,
  pet,
}: {
  title: string;
  pipOn: boolean;
  pipMode: "conversational" | "asked";
  onPipMode?: (mode: "conversational" | "asked") => void; // host only
  hearing?: string[]; // who Pip hears; undefined when this browser cannot know (not in voice, Pip not joined)
  onConsent: (consent: boolean) => void;
  connected: boolean;
  members: Member[];
  uid: string;
  invite: string;
  view: View;
  onView: (view: View) => void;
  badge: number | "new";
  leaving: boolean;
  onLeave: () => void;
  onHome: () => void;
  pet: ReactNode;
}) {
  const [open, setOpen] = useState<"invite" | "people" | "pip" | null>(
    invite ? "invite" : null,
  );
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, []);
  const toggle = (panel: "invite" | "people" | "pip") => setOpen(open === panel ? null : panel);
  const online = members.filter((m) => m.online);
  const me = members.find((m) => m.id === uid);
  const heard = (m: Member) => Boolean(hearing?.includes(m.id));
  return (
    <header className="topbar">
      <span className="brand">samepage</span>
      <h1 className="chip glass room-name">{title}</h1>
      <span className="chip glass">
        <span className={connected ? "dot on" : "dot"} />
        <span role="status">{connected ? "Room synced" : "Connecting to room…"}</span>
      </span>
      <div className="tabs glass" role="tablist" aria-label="Room pages">
        {(["room", "plan", "notes"] as const).map((tab) => (
          <button
            key={tab}
            role="tab"
            className="tab"
            aria-selected={view === tab}
            onClick={() => onView(tab)}
          >
            {view === tab && (
              <motion.span layoutId="tab-highlight" className="tab-hl" transition={{ type: "spring", bounce: 0.25, duration: 0.45 }} />
            )}
            <span className="tab-label">
              {TABS[tab]}
              {tab === "plan" && badge !== 0 && (
                <span className="badge">{badge === "new" ? "new" : badge}</span>
              )}
            </span>
          </button>
        ))}
      </div>
      <div className="bar-actions">
        {pipOn && (
          <div className="anchor">
            <button
              className="chip glass pip-chip"
              aria-expanded={open === "pip"}
              onClick={() => toggle("pip")}
            >
              <span className="dot rec" aria-hidden="true" />
              Pip on ·{" "}
              {hearing
                ? `hears ${members.filter((m) => m.active && heard(m)).length} of ${online.length}`
                : `${online.filter((m) => m.consent).length} of ${online.length} opted in`}
            </button>
            {open === "pip" && (
              <div className="popover">
                <h2 className="eyebrow">Pip is listening in this room</h2>
                <p className="fine">
                  Pip transcribes only people who opt in and keeps notes for 30 days.{" "}
                  {pipMode === "conversational"
                    ? "It joins the conversation: talk to it by name, and it may add a useful point."
                    : "It speaks only when someone says “Hey Pip”."}
                </p>
                {onPipMode && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={pipMode === "conversational"}
                      onChange={(e) => onPipMode(e.target.checked ? "conversational" : "asked")}
                    />
                    Pip joins in (off: only after “Hey Pip”)
                  </label>
                )}
                <ul className="people">
                  {members
                    .filter((m) => m.active)
                    .map((m) => (
                      <li key={m.id}>
                        <span className={`mini-avatar tone-${tone(m.id)}`} aria-hidden="true">
                          {initials(m.name)}
                        </span>
                        {m.name} · {heard(m) ? "heard by Pip" : m.consent ? "opted in" : "not heard"}
                        {m.id === uid ? " (you)" : ""}
                      </li>
                    ))}
                </ul>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={me?.consent ?? false}
                    onChange={(e) => onConsent(e.target.checked)}
                  />
                  Let Pip hear me
                </label>
              </div>
            )}
          </div>
        )}
        <div className="anchor">
          <button
            className="btn-ghost avatars-btn"
            aria-label="People"
            aria-expanded={open === "people"}
            onClick={() => toggle("people")}
          >
            {online.slice(0, 3).map((m) => (
              <span key={m.id} className={`mini-avatar tone-${tone(m.id)}`} aria-hidden="true">
                {initials(m.name)}
              </span>
            ))}
            <span className="count">{online.length}</span>
          </button>
          <AnimatePresence>
            {open === "people" && (
              <motion.div
                className="popover"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
              >
                <h2 className="eyebrow">People in this room</h2>
                <ul className="people">
                  {members.map((m) => (
                    <li key={m.id}>
                      <span className={`mini-avatar tone-${tone(m.id)}`} aria-hidden="true">
                        {initials(m.name)}
                      </span>
                      {m.name} · {m.role} · {m.online ? "online" : m.active ? "offline" : "left"}
                      {m.id === uid ? " (you)" : ""}
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {invite && (
          <div className="anchor">
            <button
              className="btn-ghost"
              aria-expanded={open === "invite"}
              onClick={() => toggle("invite")}
            >
              <Icon name="link" />
              <span className="hide-sm">Invite</span>
            </button>
            {open === "invite" && (
              <div className="popover">
                <label>
                  Invitation link
                  <input readOnly value={invite} onFocus={(e) => e.target.select()} />
                </label>
                <p className="fine">
                  Share this private link with your group. Save it now; it is only shown when the
                  room is created.
                </p>
                <button
                  className="btn-light"
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(invite)
                      .then(() => setCopied(true))
                      .catch(() => {})
                  }
                >
                  <Icon name="copy" />
                  {copied ? "Copied" : "Copy link"}
                </button>
              </div>
            )}
          </div>
        )}
        <button
          className="btn-ghost btn-icon"
          aria-label="Home: start or join another room"
          title="Home (you stay a member of this room)"
          onClick={onHome}
        >
          <Icon name="home" />
        </button>
        <button
          className="btn-ghost btn-icon"
          aria-label="Leave room"
          title="Leave room"
          disabled={leaving}
          onClick={onLeave}
        >
          <Icon name="leave" />
        </button>
        {pet}
      </div>
    </header>
  );
}
