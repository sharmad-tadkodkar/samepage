import type { ReactNode } from "react";

type Scene = { x: number; y: number; say: string; bg: string; prop: ReactNode; hair: string; shirt: string };

// Card centres in a 1000x760 canvas; Pip's orb sits in the middle.
const SCENES: Scene[] = [
  { x: 260, y: 120, say: "Goa or Gokarna?", bg: "#8f86e0", hair: "#1d1640", shirt: "#e4e1ff",
    prop: <><path d="M-80 -75v18" className="cord" /><path d="M-96 -52h32l-6 -10h-20z" fill="#3c3489" /><circle cx="-80" cy="-48" r="5" fill="#fac775" /><rect x="40" y="10" width="62" height="40" rx="4" fill="#26215c" /></> },
  { x: 750, y: 130, say: "Not before the 20th!", bg: "#a48be0", hair: "#1d1640", shirt: "#ffffff",
    prop: <><path d="M-80 -20h40l-8 -14h-24z" fill="#f0c8a0" /><rect x="-100" y="20" width="200" height="40" rx="12" fill="#f0997b" opacity="0.7" /></> },
  { x: 200, y: 380, say: "Veg only for Riya.", bg: "#c79ad8", hair: "#1d1640", shirt: "#f4f0ea",
    prop: <><rect x="35" y="28" width="56" height="22" rx="6" fill="#3c3489" /><path d="M48 24c4 -10 -4 -14 0 -22M66 24c4 -10 -4 -14 0 -22" className="steam" /><rect x="-100" y="-60" width="10" height="26" rx="3" fill="#534ab7" /><rect x="-84" y="-60" width="10" height="26" rx="3" fill="#534ab7" /></> },
  { x: 820, y: 400, say: "Train vs bus?", bg: "#9c8fe8", hair: "#f4f0ea", shirt: "#7a6fd0",
    prop: <><rect x="-100" y="-58" width="78" height="70" rx="14" fill="#cfe8ff" /><path d="M-100 0l26 -24 22 16 30 -20v40h-78z" fill="#5dcaa5" /></> },
  { x: 260, y: 640, say: "Fit it into a long weekend?", bg: "#d39ad6", hair: "#1d1640", shirt: "#f0997b",
    prop: <><path d="M-92 50v-50c0 -10 8 -16 16 -8M-86 10l10 -26 10 26" className="leaf" /><rect x="22" y="16" width="70" height="44" rx="4" fill="#26215c" /></> },
  { x: 760, y: 650, say: "What's the budget? 👀", bg: "#b3a6ee", hair: "#1d1640", shirt: "#ffffff",
    prop: <><rect x="70" y="-20" width="20" height="16" rx="4" fill="#fff" /><path d="M-100 -60h200" stroke="#ffffff33" strokeWidth="2" /></> },
];
const CHIPS: [number, number, string][] = [
  [420, 250, "dots"], [560, 190, "lines"], [600, 280, "image"], [660, 360, "dots"],
  [390, 480, "dots"], [570, 560, "lines"], [480, 600, "pin"],
];

function Person({ hair, shirt }: { hair: string; shirt: string }) {
  return (
    <g className="person">
      <path d="M-46 75c0 -40 20 -56 46 -56s46 16 46 56z" fill={shirt} />
      <circle cy="-8" r="22" fill="#e9b48f" />
      <path d="M-24 -10c-2 -24 12 -34 26 -34s28 10 22 34c-6 -10 -16 -14 -26 -14s-16 6 -22 14z" fill={hair} />
      <rect x="18" y="18" width="12" height="20" rx="3" fill="#26215c" />
    </g>
  );
}

export default function Home({ onNext }: { onNext: () => void }) {
  return (
    <main className="home">
      <div className="home-copy">
        <p className="eyebrow">SAMEPAGE</p>
        <h1 className="display">From scattered chats to a shared decision.</h1>
        <p className="lede">
          Bring everyone into one voice room. Talk, research, weigh options and decide
          together with Pip, the AI that keeps everyone on the same page.
        </p>
        <button className="btn-teal btn-big home-cta" onClick={onNext}>
          Start a room <span aria-hidden="true">→</span>
        </button>
      </div>
      <svg className="home-art" viewBox="0 0 1000 760" role="img"
        aria-label="Friends in different places chatting about a trip, all connected to Pip in the middle">
        <defs>
          <radialGradient id="orb">
            <stop offset="0.55" stopColor="#7f5ce8" />
            <stop offset="1" stopColor="#7f5ce8" stopOpacity="0" />
          </radialGradient>
        </defs>
        {SCENES.map((s, i) => (
          <path key={"l" + i} className="link" style={{ animationDelay: `${i * -0.7}s` }}
            d={`M${s.x} ${s.y} C${(s.x + 500) / 2} ${s.y} ${(s.x + 500) / 2} 380 500 380`} />
        ))}
        {CHIPS.map(([x, y, kind], i) => (
          <g key={"c" + i} className="chip-float" style={{ animationDelay: `${i * 0.6}s` }} transform={`translate(${x} ${y})`}>
            <rect x="-34" y="-20" width="68" height="40" rx="10" fill="#7d6fe0" opacity="0.85" />
            {kind === "dots" && [-14, 0, 14].map((d, j) => <circle key={d} className="typing" style={{ animationDelay: `${j * 0.2}s` }} cx={d} r="4.5" fill="#fff" />)}
            {kind === "lines" && <path d="M-20 -6h40M-20 6h26" stroke="#fff" strokeWidth="4" strokeLinecap="round" />}
            {kind === "image" && <path d="M-18 10l12 -14 10 8 14 -12v18z" fill="#fff" />}
            {kind === "pin" && <path d="M0 12c-10 -12 -12 -16 -12 -22a12 12 0 0 1 24 0c0 6 -2 10 -12 22z" fill="#fff" />}
          </g>
        ))}
        <g transform="translate(500 380)">
          <circle r="110" fill="url(#orb)" className="orb-glow" />
          <circle r="62" fill="#3c2a9a" stroke="#cbb8ff" strokeWidth="5" />
          <path className="wave" d="M-34 0h12l6 -16 8 32 8 -40 8 40 6 -16h20" />
        </g>
        {SCENES.map((s, i) => (
          <g key={s.say} transform={`translate(${s.x} ${s.y})`}>
            <clipPath id={"card" + i}><rect x="-120" y="-78" width="240" height="156" rx="30" /></clipPath>
            <g clipPath={`url(#card${i})`}>
              <rect x="-120" y="-78" width="240" height="156" fill={s.bg} />
              {s.prop}
              <g style={{ animationDelay: `${i * 0.4}s` }} className="bob"><Person hair={s.hair} shirt={s.shirt} /></g>
            </g>
            <rect x="-120" y="-78" width="240" height="156" rx="30" fill="none" stroke="#ffffff55" strokeWidth="2" />
            <g className="bubble" style={{ animationDelay: `${i * -1.3}s` }} transform="translate(80 -86)">
              <rect x={-s.say.length * 4.6 - 16} y="-22" width={s.say.length * 9.2 + 32} height="44" rx="22" fill="#fff" />
              <path d="M-20 18l-8 14 20 -12z" fill="#fff" />
              <text textAnchor="middle" y="6" className="bubble-text">{s.say}</text>
            </g>
          </g>
        ))}
      </svg>
    </main>
  );
}
