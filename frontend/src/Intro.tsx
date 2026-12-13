import { useEffect, useState, type CSSProperties } from "react";

// Pip says hello between the homepage and the categories. ~5s, skippable.
const LINES = [
  "Hi, I'm Pip.",
  "I'm here to listen to you all and help everyone decide.",
  "And your secrets? Safe with me.",
];
const AT = [0, 1300, 3300, 5400]; // ms: each line starts, then done
const FACES = ["desk", "bed", "kitchen", "train", "sofa", "rooftop"];
const INK = "#26215C";

function Pip({ phase }: { phase: number }) {
  return (
    <svg className="pip-svg" viewBox="0 0 240 250" aria-hidden="true">
      <path className="pip-antenna" d="M120 66q-4-24 8-36" />
      <ellipse className="pip-bulb" cx="131" cy="28" rx="11" ry="7" transform="rotate(-25 131 28)" />
      {/* arms sit behind the body: the left one waves hello */}
      <g className="pip-wave-arm"><path d="M52 150q-26-20-24-52" /><circle cx="28" cy="94" r="11" /></g>
      <g><path d="M188 165q18 10 18 30" /><circle cx="206" cy="198" r="11" /></g>
      <ellipse cx="120" cy="150" rx="80" ry="72" fill="#5DCAA5" />
      <ellipse cx="96" cy="112" rx="22" ry="12" fill="#9FE1CB" opacity=".7" transform="rotate(-20 96 112)" />
      <circle cx="74" cy="164" r="10" fill="#F0997B" opacity=".6" />
      <circle cx="166" cy="164" r="10" fill="#F0997B" opacity=".6" />
      <ellipse className="pip-eye" cx="94" cy="142" rx="10" ry="13" fill={INK} />
      {phase === 2 ? (
        <path className="pip-wink" d="M134 144q12-10 24 0" />
      ) : (
        <ellipse className="pip-eye" cx="146" cy="142" rx="10" ry="13" fill={INK} />
      )}
      <ellipse className="pip-mouth" cx="120" cy="178" rx="13" ry="9" fill={INK} />
      {phase === 2 && (
        <g className="pip-shh">
          <circle cx="120" cy="204" r="17" />
          <rect x="111" y="150" width="18" height="46" rx="9" />
        </g>
      )}
      {phase === 2 && <path className="pip-spark" d="M184 96l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" />}
    </svg>
  );
}

export default function Intro({ onDone }: { onDone: () => void }) {
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    const timers = AT.slice(1).map((ms, i) => setTimeout(() => (i < 2 ? setPhase(i + 1) : onDone()), ms));
    const key = (e: KeyboardEvent) => e.key === "Escape" && onDone();
    addEventListener("keydown", key);
    return () => { timers.forEach(clearTimeout); removeEventListener("keydown", key); };
  }, [onDone]);

  return (
    <main className="intro" data-phase={phase} onClick={onDone}>
      <div className="intro-stage">
        <span className="intro-halo" />
        <span className="intro-ring" />
        <span className="intro-ring r2" />
        <div className="intro-faces">
          {FACES.map((f, i) => <img key={f} src={`/home/${f}.webp`} alt="" style={{ "--a": `${i * 60}deg`, animationDelay: `${i * 0.12}s` } as CSSProperties} />)}
        </div>
        <Pip phase={phase} />
      </div>
      <p className="intro-line" key={phase} aria-live="polite">{LINES[phase]}</p>
      <button className="intro-skip" onClick={onDone}>Skip intro</button>
    </main>
  );
}
