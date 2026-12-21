import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { PipFace, type Mood } from "./Canvas";

// Pip says hello out loud between the homepage and the categories. ~13s, skippable.
// Must match LINES in intro_voice.py, which speaks them in Pip's room voice.
const LINES = [
  "Hi, I'm Pip.",
  "I'm here to listen to you all, and help everyone decide.",
  "And your secrets? Safe with me.",
];
const ARRIVE = 800; // ms before Pip first speaks
const PAUSE = [1500, 1800, 2400]; // ms of quiet after each line, to read it
const guess = (line: string) => 900 + line.split(" ").length * 330; // speaking time when there is no audio
const FACES = ["desk", "bed", "kitchen", "train", "sofa", "rooftop"];
// One expression per line: hello smile, hand to chin while explaining, "shh" for the secrets.
const MOODS: Mood[] = ["suggesting", "thinking", "secret"];

export default function Intro({ onDone }: { onDone: () => void }) {
  const [phase, setPhase] = useState(-1);
  const [talking, setTalking] = useState(false);
  const [muted, setMuted] = useState(false);
  const clip = useRef<HTMLAudioElement | null>(null);
  const mutedRef = useRef(false);

  useEffect(() => {
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms));
    const clips = LINES.map((_, i) => Object.assign(new Audio(`/api/v1/intro-voice/${i}`), { preload: "auto" }));
    const say = (i: number) => {
      if (i === LINES.length) return onDone();
      let said = false;
      const done = () => {
        if (said) return;
        said = true;
        setTalking(false);
        later(() => say(i + 1), PAUSE[i]);
      };
      const audio = (clip.current = clips[i]);
      audio.muted = mutedRef.current; // muted audio still plays, so it keeps the pace
      audio.onended = done;
      setPhase(i);
      setTalking(true);
      // No voice (blocked autoplay, no backend): fall back to the caption alone.
      audio.play().catch(() => later(done, guess(LINES[i])));
      later(done, guess(LINES[i]) + 5000); // a stalled clip must not hold the intro
    };
    later(() => say(0), ARRIVE);
    const key = (e: KeyboardEvent) => e.key === "Escape" && onDone();
    addEventListener("keydown", key);
    return () => {
      timers.forEach(clearTimeout);
      clips.forEach((a) => { a.onended = null; a.pause(); });
      removeEventListener("keydown", key);
    };
  }, [onDone]);

  const mute = (e: MouseEvent) => {
    e.stopPropagation();
    mutedRef.current = !muted;
    if (clip.current) clip.current.muted = !muted;
    setMuted(!muted);
  };

  return (
    <main className="intro" data-phase={Math.max(phase, 0)} data-talking={talking || undefined} onClick={onDone}>
      <div className="intro-stage">
        <span className="intro-halo" />
        <span className="intro-ring" />
        <span className="intro-ring r2" />
        <div className="intro-faces">
          {FACES.map((f, i) => <img key={f} src={`/home/${f}.webp`} alt="" style={{ "--a": `${i * 60}deg`, animationDelay: `${i * 0.12}s` } as CSSProperties} />)}
        </div>
        <span className="intro-wash" />
        <div className="intro-pip"><PipFace mood={MOODS[phase] ?? "listening"} /></div>
      </div>
      <p className="intro-line" key={phase} aria-live="polite">{LINES[phase] ?? ""}</p>
      <div className="intro-controls">
        <button className="intro-skip" onClick={mute} aria-pressed={muted}>{muted ? "Unmute Pip" : "Mute Pip"}</button>
        <button className="intro-skip" onClick={onDone}>Skip intro</button>
      </div>
    </main>
  );
}
