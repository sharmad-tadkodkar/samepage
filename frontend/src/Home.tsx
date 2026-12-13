import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

// Layouts follow the Figma "Samepage — Homepage" file. Coordinates are design px on a
// fixed canvas; CSS scales them with container units (--u = 1 design px).
type Card = { img: string; who: string; where: string; say: string; x: number; y: number; w: number; h: number };
type Layout = {
  w: number; h: number; orb: [number, number, number]; cards: Card[];
  faces: [string, number, number, number][]; threads: string[];
  chips: [string, number, number, number, number][]; ticket: [number, number, number];
};

const PEOPLE = [
  { img: "desk", who: "Arjun", where: "Bengaluru", say: "Goa or Gokarna?" },
  { img: "bed", who: "Meera", where: "Pune", say: "Not before the 20th!" },
  { img: "kitchen", who: "Riya", where: "Kochi", say: "I'm veg, remember?" },
  { img: "train", who: "Kabir", where: "on a train", say: "Train or bus?" },
  { img: "sofa", who: "Dev", where: "Hyderabad", say: "Fit it into a long weekend?" },
  { img: "rooftop", who: "Tara", where: "Mumbai", say: "What's the budget?" },
];
const box = (i: number, x: number, y: number, w: number, h: number): Card => ({ ...PEOPLE[i], x, y, w, h });

const WIDE: Layout = {
  w: 840, h: 790, orb: [445, 420, 70],
  cards: [box(0, 50, 60, 290, 180), box(1, 560, 50, 270, 170), box(2, 10, 330, 250, 160),
    box(3, 600, 320, 230, 170), box(4, 20, 590, 280, 180), box(5, 590, 600, 240, 170)],
  faces: [],
  threads: ["M290 240 C315 330 365 325 400 388", "M600 220 C580 310 522 320 492 388", "M260 410 C310 400 340 430 381 422",
    "M600 410 C560 400 540 430 509 422", "M290 590 C325 530 365 510 400 460", "M590 600 C570 530 520 510 492 460"],
  chips: [["dots", 315, 282, 72, 42], ["note", 458, 226, 96, 54], ["photo", 522, 292, 58, 48], ["pin", 282, 452, 50, 50], ["dots", 538, 460, 62, 38]],
  ticket: [315, 538, 268],
};
const NARROW: Layout = {
  w: 390, h: 600, orb: [195, 240, 48],
  cards: [box(0, 16, 44, 150, 100), box(1, 224, 34, 150, 100), box(3, 16, 344, 150, 100), box(5, 224, 354, 150, 100)],
  faces: [["kitchen", 30, 216, 60], ["sofa", 300, 220, 60]],
  threads: ["M120 144 C140 190 160 200 175 215", "M280 134 C260 190 230 200 215 215", "M90 246 C115 242 135 250 150 248",
    "M300 250 C275 244 255 252 240 250", "M120 344 C140 310 160 295 175 282", "M280 354 C260 310 230 295 215 282"],
  chips: [],
  ticket: [20, 478, 350],
};
const SPEAK_MS = 1600, HOLD_MS = 6000;
const u = (n: number) => `calc(var(--u) * ${n})`;
const at = (x: number, y: number, w?: number, h?: number): CSSProperties => ({ left: u(x), top: u(y), width: w && u(w), height: h && u(h) });

function useMedia(q: string) {
  const [on, setOn] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q), f = () => setOn(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [q]);
  return on;
}

// step 0..5: that person is speaking; 6: the shared decision is shown.
function useChatter(still: boolean) {
  const [step, setStep] = useState(still ? 6 : 0);
  useEffect(() => {
    if (still) return setStep(6);
    const t = setTimeout(() => setStep(s => (s + 1) % 7), step === 6 ? HOLD_MS : SPEAK_MS);
    return () => clearTimeout(t);
  }, [step, still]);
  return step;
}

const Check = ({ size = 18 }: { size?: number }) => (
  <svg className="check" width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
    <circle cx="9" cy="9" r="9" />
    <path d="M5 9.2l2.6 2.6L13 6.4" />
  </svg>
);
const Wave = () => <path className="wave" d="M2 22h14l6-12 8 26 8-34 8 34 6-14h22" />;
const CHIP_ART: Record<string, ReactNode> = {
  dots: <><i /><i /><i /></>,
  note: <svg viewBox="0 0 56 24" width="56%"><rect width="56" height="5" rx="2.5" /><rect y="10" width="44" height="5" rx="2.5" opacity=".8" /><rect y="19" width="30" height="5" rx="2.5" opacity=".6" /></svg>,
  photo: <svg viewBox="0 0 30 22" width="52%"><rect x="1" y="1" width="28" height="20" rx="4" fill="none" stroke="#fff" strokeWidth="2" /><path d="M4 18l7-8 5 5 4-3 6 6z" /><circle cx="21" cy="7" r="2.5" fill="#fac775" /></svg>,
  pin: <svg viewBox="0 0 20 26" width="40%"><path d="M10 25C3 16 1 13 1 9a9 9 0 0 1 18 0c0 4-2 7-9 16z" /><circle cx="10" cy="9" r="3.5" fill="#8e72f0" /></svg>,
};

function Ticket({ style }: { style?: CSSProperties }) {
  return (
    <div className="ticket" style={style}>
      <p className="ticket-status"><Check size={16} /> DECIDED · 6 OF 6 AGREE</p>
      <p className="ticket-title">Gokarna, 21–24 Mar</p>
      <p className="ticket-meta">₹9,800 each · Train · Veg-friendly stay</p>
      <div className="ticket-faces">{PEOPLE.map(p => <img key={p.img} src={`/home/${p.img}.webp`} alt="" />)}</div>
    </div>
  );
}

function Constellation({ step, wide }: { step: number; wide: boolean }) {
  const L = wide ? WIDE : NARROW;
  const [ox, oy, r] = L.orb;
  const speaker = PEOPLE[step]?.img;
  return (
    <div className="stage" style={{ "--cw": L.w, aspectRatio: `${L.w} / ${L.h}` } as CSSProperties}
      role="img" aria-label="Six friends in different places talking about a trip. Every message flows into Pip, and one shared decision comes out.">
      <svg className="threads" viewBox={`0 0 ${L.w} ${L.h}`} aria-hidden="true">
        {L.threads.map((d, i) => <path key={i} d={d} />)}
        {step < 6 && (
          <circle key={step} r="5" className="spark">
            <animateMotion dur="0.9s" fill="freeze" path={L.threads[step]} />
          </circle>
        )}
      </svg>
      {L.chips.map(([kind, x, y, w, h], i) => (
        <div key={i} className={`chip chip-${kind}`} style={{ ...at(x, y, w, h), animationDelay: `${i * -1.3}s` }}>{CHIP_ART[kind]}</div>
      ))}
      <div className="orb" style={at(ox - r * 2, oy - r * 2, r * 4, r * 4)}>
        <span className="orb-halo" />
        <span className="orb-ring" />
        <span key={step} className="orb-ping" />
        <svg className="orb-core" viewBox="-30 -50 138 138"><Wave /></svg>
        {wide && <span className="orb-label">Pip is listening</span>}
      </div>
      {L.faces.map(([img, x, y, s]) => (
        <img key={img} className={`face${speaker === img ? " is-now" : ""}`} src={`/home/${img}.webp`} alt="" style={at(x, y, s, s)} />
      ))}
      {L.cards.map(c => {
        const i = PEOPLE.findIndex(p => p.img === c.img);
        const state = step === i ? " is-now" : step > i ? " is-on" : "";
        return (
          <div key={c.img}>
            <figure className={`spot${state}`} style={at(c.x, c.y, c.w, c.h)}>
              <img src={`/home/${c.img}.webp`} alt="" />
              <figcaption><i />{c.who} · {c.where}</figcaption>
            </figure>
            <p className={`say${state}`} style={{ left: u(Math.min(c.x + c.w + 30, L.w - 6)), top: u(c.y + 14) }}>{c.say}</p>
          </div>
        );
      })}
      {L.faces.map(([img, x, y, s]) => {
        const i = PEOPLE.findIndex(p => p.img === img);
        const state = step === i ? " is-now" : step > i ? " is-on" : "";
        const left = x < L.w / 2;
        return <p key={img} className={`say${left ? " say-l" : ""}${state}`} style={{ left: u(left ? x - 6 : x + s + 6), top: u(y + 4) }}>{PEOPLE[i].say}</p>;
      })}
      <div className={`ticket-slot${step === 6 ? " is-on" : ""}`} style={at(L.ticket[0], L.ticket[1], L.ticket[2])}><Ticket /></div>
    </div>
  );
}

const STEPS = [
  ["01", "Open a room, share the link", "Everyone joins by voice from wherever they are: desk, bed, kitchen, train. Nothing to install."],
  ["02", "Talk it out. Pip keeps track.", "Pip hears budgets, dates and must-haves as you speak, then researches options that fit all of them."],
  ["03", "Everyone says yes", "Approve the plan together. Pip drafts the bookings and vendor emails, the host hits send."],
];
const USE_ICON: Record<string, ReactNode> = {
  Trips: <><rect x="8" y="12" width="24" height="20" rx="4" /><path d="M15 12V8h10v4M14 32v3M26 32v3M8 20h24" /></>,
  Events: <><rect x="6" y="9" width="28" height="25" rx="5" /><path d="M6 17h28M13 5v7M27 5v7" /></>,
  Birthdays: <><rect x="7" y="20" width="26" height="14" rx="3" /><path d="M7 26c4 3 9 3 13 0s9-3 13 0M20 20v-6M20 6c2 2.5 2 4.5 0 6-2-1.5-2-3.5 0-6z" /></>,
  Parties: <path d="M8 34l7-20 12 12zM22 10c3-1 4-4 3-6M28 16c2-2 5-2 7-1M26 8l1 1M32 10l1-1M33 22l1 1" />,
  Weddings: <><circle cx="15" cy="24" r="9" /><circle cx="25" cy="24" r="9" /><path d="M22 9l3-4 3 4-3 3z" /></>,
};
const USES = [
  ["Trips", "Where, when, how and how much, for everyone.", "#5fe0a8, #2fa57c", true],
  ["Events", "Offsites, reunions, meetups that actually happen.", "#9c7bff, #5b34e0", false],
  ["Birthdays", "Surprise plans without a leaky group chat.", "#f0997b, #c65a3c", false],
  ["Parties", "Venue, menu, playlist, split. Done.", "#fac775, #d9922b", false],
  ["Weddings", "Two families, one plan everyone can live with.", "#f09595, #c34e6a", false],
] as const;

export default function Home({ onNext }: { onNext: () => void }) {
  const wide = useMedia("(min-width: 900px)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const step = useChatter(still);
  // The page renders after load, so the browser's own jump to #how / #uses finds nothing.
  useEffect(() => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, []);

  return (
    <div className="home">
      <nav className="home-nav">
        <span className="logo"><i />samepage</span>
        <span className="home-links"><a href="#how">How it works</a><a href="#uses">Use cases</a></span>
        <button className="btn-ghost-pill" onClick={onNext}>Get started</button>
      </nav>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <p className="live-pill"><i />Live now for group trips</p>
            <h1 className="hero-title">From scattered chats to <em>a shared decision.</em></h1>
            <p className="hero-lede">Bring everyone into one voice room. Pip, your AI planner, listens, researches options and keeps score until the whole group says yes.</p>
            <div className="hero-ctas">
              <button className="btn-mint" onClick={onNext}>Start a room <span aria-hidden="true">→</span></button>
              <a className="hero-how" href="#how">See how it works</a>
            </div>
            <p className="hero-fine">No app to install · Works in any browser · Pip only hears people who opt in</p>
          </div>
          <Constellation step={step} wide={wide} />
        </section>

        <section id="how" className="band">
          <header className="band-head">
            <p className="kicker">HOW IT WORKS</p>
            <h2>From “idk, you decide” to booked, in one call.</h2>
            <p>No more 400-message group chats. Talk for twenty minutes, leave with a plan everyone signed off on.</p>
          </header>
          <ol className="steps">
            {STEPS.map(([n, t, b], i) => (
              <li key={n} className="step">
                <div className="step-art" aria-hidden="true">
                  {i === 0 && <>
                    <p className="invite">samepage.app/r/gokarna <b>Copy</b></p>
                    <p className="joined">{PEOPLE.map(p => <img key={p.img} src={`/home/${p.img}.webp`} alt="" />)} 6 joined</p>
                  </>}
                  {i === 1 && <>
                    <p className="said"><img src="/home/train.webp" alt="" />Under <mark>₹10k</mark> for me</p>
                    <p className="said"><img src="/home/bed.webp" alt="" />Only <mark>after the 20th</mark></p>
                    <p className="said"><img src="/home/kitchen.webp" alt="" />Somewhere with <mark>veg food</mark></p>
                    <p className="pip-says"><i />Pip: 3 options fit everyone. Want them?</p>
                  </>}
                  {i === 2 && <>
                    <p className="vote lead" style={{ "--v": 1 } as CSSProperties}>Gokarna, 21–24 Mar <b>6/6</b></p>
                    <p className="vote" style={{ "--v": 1 / 6 } as CSSProperties}>Goa, 28–31 Mar <b>1/6</b></p>
                    <p className="locked"><Check size={20} /> Unanimous. Plan locked.</p>
                  </>}
                </div>
                <p className="step-n">{n}</p>
                <h3>{t}</h3>
                <p>{b}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="band board-band">
          <div className="board-copy">
            <p className="kicker">THE DECISION BOARD</p>
            <h2>Pip keeps score, so nobody has to.</h2>
            <p>Every budget, date and dealbreaker said out loud lands on one shared board. Nothing gets lost in scroll.</p>
            <ul>
              {["Budgets suggested, then confirmed by each person", "Constraints and must-haves, ranked",
                "Live research within budget, with sources", "Private check-ins if you would rather not say it aloud"].map(t => <li key={t}><Check size={20} />{t}</li>)}
            </ul>
          </div>
          <div className="board" aria-label="Example decision board">
            <div className="board-top"><div><h3>Gokarna trip</h3><p>Decision board · 6 people · live</p></div><span className="listening"><i />Pip listening</span></div>
            <div className="board-cells">
              <div><p className="lbl">BUDGET</p><p className="big">₹9,000–10,000 each</p><p className="ok"><Check size={14} />Confirmed by 6/6</p></div>
              <div><p className="lbl">DATES</p><p className="big">21–24 March</p><p className="ok"><Check size={14} />Long weekend, after the 20th</p></div>
            </div>
            <p className="lbl">MUST-HAVES &amp; DEALBREAKERS</p>
            <p className="musts">
              {[["Veg food for Riya", "#5dcaa5"], ["No overnight bus", "#f0997b"], ["Beach, not party", "#9c7bff"], ["Back by Sunday", "#fac775"]]
                .map(([t, c]) => <span key={t} style={{ "--c": c } as CSSProperties}>{t}</span>)}
            </p>
            <p className="lbl">OPTIONS PIP FOUND</p>
            {[["Gokarna · Zostel + Om beach", "₹9,400 pp · Train via Madgaon · veg cafes nearby", 6],
              ["Goa · Palolem huts", "₹11,200 pp · over budget for 2", 1],
              ["Varkala · cliff stays", "₹9,900 pp · 14h travel", 0]].map(([t, m, v], i) => (
              <div key={i} className={`option${i === 0 ? " lead" : ""}`} style={{ "--v": (v as number) / 6 } as CSSProperties}>
                <p><b>{t}</b><span>{m}</span></p><strong>{v} of 6</strong>
              </div>
            ))}
            <p className="pip-summary"><i />“Gokarna fits everyone’s budget, the long weekend and Riya’s veg list. Shall I lock it in?”</p>
          </div>
        </section>

        <section id="uses" className="band">
          <header className="band-head">
            <p className="kicker">USE CASES</p>
            <h2>For plans with too many people and too many opinions</h2>
          </header>
          <ul className="uses">
            {USES.map(([t, b, g, live]) => (
              <li key={t} className={live ? "live" : ""}>
                <span className="use-tile" style={{ background: `linear-gradient(135deg, ${g})` }}><svg viewBox="0 0 40 40" aria-hidden="true">{USE_ICON[t]}</svg></span>
                <h3>{t}</h3>
                <p>{b}</p>
                <span className="use-badge">{live ? "Live now" : "Coming soon"}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="final">
          <div>
            <h2>Get everyone on the same page.</h2>
            <p className="final-ctas">
              <button className="btn-mint" onClick={onNext}>Start your room <span aria-hidden="true">→</span></button>
              <span>Works in any browser · No sign-up to join</span>
            </p>
          </div>
          <div className="final-orb" aria-hidden="true">
            <span className="orb-ring" /><span className="orb-ring r2" />
            <svg className="orb-core" viewBox="-30 -50 138 138"><Wave /></svg>
            <div className="orbit">{PEOPLE.map((p, i) => <img key={p.img} src={`/home/${p.img}.webp`} alt="" style={{ "--a": `${i * 60}deg` } as CSSProperties} />)}</div>
          </div>
        </section>
      </main>

      <footer className="home-foot">
        <span className="logo"><i />samepage</span>
        <span>A shared place to decide.</span>
      </footer>
    </div>
  );
}
