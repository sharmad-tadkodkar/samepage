import { useState, type CSSProperties, type FormEvent, type ReactNode, type RefObject } from "react";
import { PipFace } from "./Canvas";

const KINDS: [string, string, boolean][] = [
  ["Trips", "M3 14l18-7-6 16-3-7-9-2zM12 16l-3 4", true],
  ["Renovation", "M4 11l8-7 8 7v9H4zM10 20v-5h4v5", false],
  ["Family event", "M8 8a2.5 2.5 0 1 0 0-.1M16 8a2.5 2.5 0 1 0 0-.1M4 20v-4a4 4 0 0 1 8 0v4M12 20v-4a4 4 0 0 1 8 0v4", false],
  ["Wedding", "M12 21a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM9.5 5.5 12 3l2.5 2.5-2.5 2.5z", false],
  ["Party", "M4 20l5-13 8 8zM14 4v2M19 9h2M17 6l2-2", false],
];
const ROOM_W = 860, ROOM_H = 385;
// Chair position in scene units: x is the centre of the backrest, y its top.
const SEATS = [
  { x: 112, y: 212, scale: 1, flip: false },
  { x: 234, y: 202, scale: 0.88, flip: false },
  { x: 366, y: 192, scale: 0.86, flip: false },
  { x: 497, y: 192, scale: 0.86, flip: true },
  { x: 657, y: 202, scale: 0.88, flip: true },
  { x: 752, y: 212, scale: 1, flip: true },
];
const pct = (n: number, of: number) => `${(n / of) * 100}%`;
const at = (x: number, y: number, w: number): CSSProperties => ({ left: pct(x, ROOM_W), top: pct(y, ROOM_H), width: pct(w, ROOM_W) });

function Chair({ seat, on }: { seat: number; on: boolean }) {
  const { x, y, scale, flip } = SEATS[seat];
  return (
    <g className={on ? "chair on" : "chair"} transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}>
      <path className="limb" d="M-26 90l-7 58h7l7-42zM40 110l2 32h7l-1-34zM-14 115l-7 57h9l8-56zM66 107l6 53h8l-5-56zM-25 58l3 26h7l-3-26zM26 55l4 22h7l-3-23z" />
      <path className="cushion" d="M-24 82l56-8q8-1 14 4l28 20q6 6-4 10l-76 10q-8 0-10-6l-12-22q-2-7 4-8z" />
      <path className="back" d="M-37 6q1-12 15-13l46-1q13 0 14 12l2 43q0 9-10 10l-56 3q-9 0-9-10z" />
    </g>
  );
}

/** The meeting room, drawn in one ink colour with pale washes. Decorative: the seats are real radios on top. */
function RoomScene({ seat }: { seat: number }) {
  return (
    <svg className="cs-room" viewBox={`0 0 ${ROOM_W} ${ROOM_H}`} aria-hidden="true">
      <g className="wash">
        <path d="M22 6L138 60V265L4 300V60zM838 4L680 60V255L856 322V30z" />
        <path d="M150 292q170-22 330-12 170-6 250 22-60 44-250 58-250 14-340-14-50-30 10-54z" />
      </g>
      <g className="thin">
        <path d="M20 5L138 60H680L840 2M138 60V265M680 60V255M4 300L138 265H262M600 262H680L856 324" />
        <path d="M190 4l34 56M330 4l12 56M520 4l-10 56M680 4l-60 56M84 34H766M112 47H728" />
        {/* notices and light switch */}
        <path d="M4 130l16-1v32l-16 2zM18 176l9-1v18l-9 1zM592 92h22v32h-22zM622 98h20v28h-20zM596 100h14M596 106h10M626 106h12M626 112h8" />
      </g>
      <g className="ink">
        {/* door */}
        <path d="M34 296V92l70-6v190M42 294V101l54-5v183M50 112l38-4v68l-38 5z" />
        <path className="paper" d="M50 62l50 7v24l-50-7z" />
        <path d="M46 196h7v18h-7zM52 203h10M58 160l22-36M66 166l16-26" />
        {/* bookshelf */}
        <path className="tint" d="M154 104h104v162H154z" />
        <path d="M162 112h88v30h-88zM162 148h88v30h-88zM162 184h88v30h-88zM162 220h88v38h-88z" />
        <path d="M168 142v-22h7v22M178 142v-25h6v25M187 142v-20h9v20M200 142l7-23 7 2-6 21M226 142v-24h8v24M238 142v-20h6v20M168 178v-24h8v24M180 178v-20h6v20M192 178h24v-6h-24M194 172h20v-6h-20M226 178l6-22 7 2-5 20M168 214v-22h6v22M178 214v-25h8v25M190 214v-20h6v20M208 214v-24h8v24M220 214v-20h7v20M232 214v-24h8v24" />
        {/* whiteboard */}
        <path className="paper" d="M288 80h276v98H288z" />
        <path d="M282 74h288v110H282zM286 184h280v7H286zM352 184v-4h20v4M382 184v-4h20v4M462 184v-4h18v4M494 184v-7h24v7" />
        {/* window with trees */}
        <path className="tint" d="M718 78L854 46v160l-136-14z" />
        <path d="M712 72L858 38v176l-146-16zM764 66v132M812 55v148M718 128l136-14" />
        <path d="M736 190v-24M736 168q-15 2-13-13-4-13 9-15 12-6 17 6 10 8 1 17-4 7-14 5M788 196v-30M788 168q-16 1-15-14-3-14 11-17 13-3 17 9 8 11-1 18-5 6-12 4M832 200v-34M832 168q-13 0-11-16 1-16 13-16 12 1 13 16 1 14-15 16M726 118l16-20M776 104l18-22M824 92l14-18" />
        {/* low shelf */}
        <path className="tint" d="M702 212l156 26v76L702 256z" />
        <path d="M698 206l160 26M750 221v50M804 230v62M712 252v-24h7v26M723 256v-24h7v26M758 268v-28h8v31M770 272v-28h7v31M812 290v-32h8v35M825 294v-32h8v35" />
        {/* plants */}
        <path d="M654 60v22M654 82l-15 18M654 82l15 18M638 100h33q0 18-16 18t-17-18zM642 102q-10 8-6 22M648 118q-6 12-1 22M664 116q8 10 4 24M670 102q9 10 5 24" />
        <path d="M694 250l-3-27h22l-3 27zM701 223q-3-24-15-34 16 6 17 32-1-28 5-44 4 20-3 44 6-22 19-27-9 11-16 29" />
      </g>

      <g className="ink">
        {[1, 2, 3, 4].map((i) => <Chair key={i} seat={i} on={i === seat} />)}
        {/* Pip's body: the head is the same PipFace used everywhere else */}
        <path className="paper" d="M590 214q-13 24-14 58l4 24q18 14 48 2 14-10 10-36-5-32-31-49z" />
        <path className="paper" d="M584 288q-24 2-32 14l-18 38q-10 2-14 9 14 4 25-2l22-34 26-8zM606 296q-22 4-26 18l-14 38q-10 2-13 9 14 4 25-3l20-38 22-12z" />
        {/* table */}
        <path className="paper" d="M276 232h304l38 40H238z" />
        <path className="tint" d="M238 272h380v13H238z" />
        <path className="paper" d="M254 285h14l-3 86h-10zM588 285h14l-1 82h-10zM296 285h10l-1 44h-7z" />
        <path className="paper" d="M288 256l14-12 38 2-10 14zM346 240l26-2 6 14-28 2zM352 246l28-2 4 14-28 1zM452 256l20-16 32 6-16 18zM546 246l30-6 14 14-34 6z" />
        <path d="M290 260l40 4 10-14M352 262l14-10M508 244l14 14M464 252l22 4M468 247l22 4M356 244h12M558 250l20-3" />
        {/* the arm Pip leans on, elbow on the table */}
        <path className="paper" d="M567 222q-15 14-15 25 4 9 14 6l28-16-6-13-19 11q-3-1 6-11z" />
        <Chair seat={0} on={seat === 0} />
        <Chair seat={5} on={seat === 5} />
        {/* backpack */}
        <path className="tint" d="M590 372q-8-2-6-24 1-30 25-31 24 0 27 30 2 24-5 27-20 5-41-2z" />
        <path d="M600 318q0-12 9-12t9 11M592 344q18 5 38-1l2 23q-20 6-40 1zM602 330h15v6h-15zM606 352h12M585 344q-9 6-6 24l7 2" />
      </g>
      <path className="cs-doodles" d="M18-28q18 12 34-2 12-14 4-24-10-8-14 4-2 14 18 18 18 2 34-6M800-62q2 14 15 17-13 3-15 17-2-14-15-17 13-3 15-17zM768-28q1 7 8 8-7 2-8 9-1-7-8-9 7-1 8-8zM822-66l6-12M830-58l12-8M833-48l13-1M852 398q-2 32-36 42M828 430l-13 11 16 5M22 436q2 12 13 15-11 3-13 15-2-12-13-15 11-3 13-15z" />
      <text className="cs-doorplate" x="75" y="83" transform="rotate(8 75 78)" textAnchor="middle">Room 1</text>
    </svg>
  );
}

/** The room and invite in a pasted link, or null. Only these two parts are used, never the link's own site. */
export function parseInvite(link: string) {
  try {
    const url = new URL(link.trim());
    const room = url.searchParams.get("room");
    if (!room) return null;
    return `/?${new URLSearchParams({ room })}#${new URLSearchParams({ invite: new URLSearchParams(url.hash.slice(1)).get("invite") ?? "" })}`;
  } catch {
    return null;
  }
}

type Props = {
  name: string;
  onName: (name: string) => void;
  joining: boolean;
  ready: boolean;
  status: ReactNode;
  nameInput: RefObject<HTMLInputElement | null>;
  onSubmit: () => void;
  onNewRoom: () => void;
};

export default function Lobby({ name, onName, joining, ready, status, nameInput, onSubmit, onNewRoom }: Props) {
  const [seat, setSeat] = useState(() => Math.max(0, SEATS.findIndex((_, i) => String(i) === localStorage.getItem("samepage:seat"))));
  const [pasting, setPasting] = useState(false);
  const [badLink, setBadLink] = useState(false);
  function openLink(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const target = parseInvite(String(new FormData(e.currentTarget).get("link")));
    if (!target) return setBadLink(true);
    localStorage.setItem("samepage:name", name); // the page reloads into the invited room's lobby
    location.assign(target);
  }
  return (
    <main className="cs">
      <header className="cs-head">
        <span className="cs-brand">samepage</span>
        <nav className="cs-tabs" aria-label="What are you planning?">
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
      <p className="cs-sub">Pick your seat, add your name, and shape the plan together.</p>
      {status}

      <p className="cs-session">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.5-5.5L16 4l4 4L9.500 18.500zM14 6l4 4" /></svg>
        {joining ? "You’re invited" : "Room 1 · Planning session"} ·
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12h.01M8.500 15.500a5 5 0 0 1 0-7M15.500 8.500a5 5 0 0 1 0 7M5.500 18.500a9 9 0 0 1 0-13M18.500 5.500a9 9 0 0 1 0 13" /></svg>
        Live
      </p>

      <div className="cs-stage">
        <RoomScene seat={seat} />
        <p className="cs-board" style={at(290, 82, 272)}>
          {joining ? "Your group is waiting" : "1/6 seated"} · Pip holding the door
        </p>
        <div className="cs-pip" style={at(548, 142, 88)}><PipFace mood="thinking" /></div>
        <fieldset className="cs-seats">
          <legend className="sr-only">Your seat</legend>
          {SEATS.map(({ x, y, scale }, i) => (
            <label key={i} className="cs-seat" style={{ ...at(x - 40 * scale, y - 8, 80 * scale), height: pct(125 * scale, ROOM_H) }}>
              <input
                type="radio"
                name="seat"
                aria-label={`Seat ${i + 1}`}
                checked={i === seat}
                onChange={() => {
                  setSeat(i);
                  localStorage.setItem("samepage:seat", String(i));
                }}
              />
              <span className="cs-sign">
                {i === seat && name.trim() ? name.trim() : <><span className="cs-word">Seat </span>0{i + 1}</>}
              </span>
            </label>
          ))}
        </fieldset>
      </div>

      <div className="cs-ticket">
        <svg className="cs-stub" viewBox="0 0 560 130" preserveAspectRatio="none" aria-hidden="true">
          <path d="M10 3Q280 0 550 3q-1 7 6 9-9 5 0 12-9 6 0 12-9 5 0 11-15 3-15 18t15 18q-9 6 0 11-9 6 0 12-9 6 0 12-7 2-6 19Q280 130 10 127q1-17-6-19 9-6 0-12 9-6 0-12 9-5 0-11 15-3 15-18T4 47q9-6 0-11 9-6 0-12 9-7 0-12 7-2 6-9z" />
          <path className="perf" d="M28 6V124M532 6V124" />
        </svg>
        <form
          className="cs-form"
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
          <button className="cs-join" disabled={!ready}>
            {joining ? "Join room" : "Create room"}
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" /></svg>
          </button>
        </form>
        {joining ? (
          <button type="button" className="cs-link" onClick={onNewRoom}>
            Create a new room instead
          </button>
        ) : pasting ? (
          <form className="cs-paste" onSubmit={openLink}>
            <input name="link" aria-label="Room link" aria-invalid={badLink} required autoFocus placeholder="Paste your room link" onChange={() => setBadLink(false)} />
            <button className="cs-open">Open</button>
            {badLink && <p role="alert">That isn’t a SamePage room link. Copy the whole invite link and try again.</p>}
          </form>
        ) : (
          <button type="button" className="cs-link" onClick={() => setPasting(true)}>
            Have a room link? Paste it
          </button>
        )}
      </div>
    </main>
  );
}
