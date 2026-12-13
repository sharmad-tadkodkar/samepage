import { useEffect, useState } from "react";
import { motion } from "motion/react";

type Mood = "off" | "idle" | "listening" | "thinking" | "speaking";
export type AiState = { state: string; hearing: string[]; asker?: string | null };
const INK = "#26215C";

function tipFor(mood: Mood, host: boolean, pipOn: boolean, consent: boolean, present: boolean) {
  if (!pipOn)
    return host
      ? "Pip is asleep. Tap to turn Pip on for this room: it transcribes people who opt in and joins the conversation when people talk to it."
      : "Pip is asleep. Only the host can turn Pip on for this room.";
  if (mood === "thinking") return "Pip is working on an answer.";
  if (mood === "speaking") return "Pip is answering the room.";
  if (!present) return "Pip is on and joins when people are in voice.";
  const you = consent ? "Pip hears you" : "Pip does not hear you";
  return host
    ? `${you}. Talk to Pip by name. Tap to turn Pip off for everyone.`
    : `${you}. Talk to Pip by name. Tap to ${consent ? "stop Pip hearing you" : "let Pip hear you"}.`;
}

function Face({ mood }: { mood: Mood }) {
  const asleep = mood === "off";
  const eye = mood === "listening" ? { rx: 3.8, ry: 5 } : { rx: 3, ry: 4 };
  const tip = mood === "listening" ? "#FAC775" : asleep ? "#888780" : "#9FE1CB";
  return (
    <svg viewBox="0 0 64 64" className={asleep ? "" : "bob"} aria-hidden="true">
      {asleep && (
        <g fill="#AFA9EC" className="zz">
          <text x="47" y="17" fontSize="11">z</text>
          <text x="54" y="9" fontSize="8">z</text>
        </g>
      )}
      {mood === "listening" && (
        <path
          d="M6 32q-3 6 0 12M58 32q3 6 0 12"
          stroke="#FAC775"
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {mood === "thinking" &&
        [24, 32, 40].map((x, i) => (
          <circle
            key={x}
            className="think"
            style={{ animationDelay: `${i * 0.2}s` }}
            cx={x}
            cy={i === 1 ? 5 : 7}
            r="2.5"
            fill="#FAC775"
          />
        ))}
      <path
        d="M32 20q-1-6 2-9"
        stroke={tip}
        strokeWidth="2.5"
        fill="none"
        strokeLinecap="round"
      />
      <ellipse cx="37" cy="11" rx="4" ry="2.5" fill={tip} transform="rotate(-25 37 11)" />
      <ellipse cx="32" cy="38" rx="21" ry="18" fill={asleep ? "#B4B2A9" : "#5DCAA5"} />
      {asleep ? (
        <path
          d="M19 36q4 3 8 0M37 36q4 3 8 0"
          stroke={INK}
          strokeWidth="2"
          fill="none"
          strokeLinecap="round"
        />
      ) : mood === "thinking" ? (
        <>
          <circle cx="24" cy="32" r="3.4" fill={INK} />
          <circle cx="40" cy="32" r="3.4" fill={INK} />
        </>
      ) : (
        <>
          <ellipse className="eye" cx="24" cy="35" {...eye} fill={INK} />
          <ellipse className="eye" cx="40" cy="35" {...eye} fill={INK} />
        </>
      )}
      <circle cx="18" cy="42" r="3" fill="#F0997B" opacity=".7" />
      <circle cx="46" cy="42" r="3" fill="#F0997B" opacity=".7" />
      {mood === "speaking" ? (
        <ellipse className="mouth" cx="32" cy="45" rx="3.5" ry="3" fill={INK} />
      ) : (
        !asleep && (
          <path d="M28 44q4 3 8 0" stroke={INK} strokeWidth="2" fill="none" strokeLinecap="round" />
        )
      )}
    </svg>
  );
}

/** Pip as a real checkbox over a face. For the host it is the room's Pip switch;
 * for everyone else it is "let Pip hear me". The face mirrors what Pip is doing. */
export default function Pet({
  uid,
  host,
  pipOn,
  consent,
  saving,
  ai,
  nudge,
  onChange,
}: {
  uid: string;
  host: boolean;
  pipOn: boolean;
  consent: boolean;
  saving: boolean;
  ai: AiState | null;
  nudge: number;
  onChange: (on: boolean) => void;
}) {
  const present = Boolean(ai && ai.state !== "off");
  const mood: Mood = !pipOn
    ? "off"
    : ai?.state === "thinking"
      ? "thinking"
      : ai?.state === "speaking"
        ? "speaking"
        : ai?.hearing.includes(uid) || ai?.state === "listening"
          ? "listening"
          : "idle";
  const [tip, setTip] = useState(false);
  useEffect(() => {
    if (!nudge) return;
    setTip(true);
    const timer = setTimeout(() => setTip(false), 4000);
    return () => clearTimeout(timer);
  }, [nudge]);
  return (
    <label className="pet glass" data-mood={mood} data-tip={tip}>
      <input
        type="checkbox"
        aria-label={host ? "Pip on for this room" : "Let Pip hear me"}
        aria-describedby="pet-tip"
        checked={host ? pipOn : consent}
        disabled={saving}
        onChange={(e) => onChange(e.target.checked)}
      />
      <motion.span
        key={nudge}
        className="pet-face"
        animate={nudge ? { rotate: [0, -16, 14, -8, 0] } : undefined}
        transition={{ duration: 0.5 }}
      >
        <Face mood={mood} />
      </motion.span>
      <span id="pet-tip" role="tooltip" className="pet-tip">
        {tipFor(mood, host, pipOn, consent, present)}
      </span>
    </label>
  );
}

