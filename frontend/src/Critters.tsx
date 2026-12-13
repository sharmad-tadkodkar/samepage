import type { ReactNode } from "react";

// Original SVG animal characters for the character-select lobby. viewBox is 120 x 150;
// the bottom of the body is meant to sit behind the table.
export const CRITTERS = [
  { id: "panda", label: "Panda" },
  { id: "fox", label: "Fox" },
  { id: "otter", label: "Otter" },
  { id: "bunny", label: "Bunny" },
  { id: "turtle", label: "Turtle" },
  { id: "cat", label: "Cat" },
] as const;
export type CritterId = (typeof CRITTERS)[number]["id"];

const INK = "#2a1d2e";
const happy = (
  <g stroke={INK} strokeWidth="3.5" strokeLinecap="round" fill="none">
    <path d="M40 64 q6 -7 12 0" />
    <path d="M68 64 q6 -7 12 0" />
  </g>
);
const dots = (
  <g>
    <circle cx="46" cy="63" r="5" fill={INK} />
    <circle cx="74" cy="63" r="5" fill={INK} />
    <circle cx="47.6" cy="61.2" r="1.6" fill="#fff" />
    <circle cx="75.6" cy="61.2" r="1.6" fill="#fff" />
  </g>
);
const glasses = (
  <g stroke={INK} strokeWidth="2.5" fill="rgba(255,255,255,.18)">
    <circle cx="46" cy="63" r="11" />
    <circle cx="74" cy="63" r="11" />
    <path d="M57 63 h6" fill="none" />
  </g>
);
const whiskers = (
  <g stroke={INK} strokeWidth="1.4" strokeLinecap="round" opacity=".55">
    <path d="M38 78 l-14 -3 M38 82 l-14 2 M82 78 l14 -3 M82 82 l14 2" />
  </g>
);
const headphones = (
  <g>
    <path d="M24 64 Q60 6 96 64" stroke="#3b3346" strokeWidth="6" fill="none" strokeLinecap="round" />
    <rect x="15" y="54" width="14" height="24" rx="7" fill="#3b3346" />
    <rect x="91" y="54" width="14" height="24" rx="7" fill="#3b3346" />
    <rect x="17" y="58" width="5" height="12" rx="2.5" fill="#b89cff" />
    <rect x="98" y="58" width="5" height="12" rx="2.5" fill="#b89cff" />
  </g>
);
const pointy = (outer: string, inner: string) => (
  <g>
    <path d="M24 54 L30 12 L58 38 Z" fill={outer} strokeLinejoin="round" stroke={outer} strokeWidth="6" />
    <path d="M96 54 L90 12 L62 38 Z" fill={outer} strokeLinejoin="round" stroke={outer} strokeWidth="6" />
    <path d="M31 44 L33 22 L48 37 Z" fill={inner} />
    <path d="M89 44 L87 22 L72 37 Z" fill={inner} />
  </g>
);

type Look = {
  body: string; belly: string; head: string; muzzle?: string; paws: string;
  back?: ReactNode; face: ReactNode; front?: ReactNode;
};
const LOOKS: Record<CritterId, Look> = {
  panda: {
    body: "#2e2838", belly: "#f4f1f7", head: "#f6f3f8", muzzle: "#fff", paws: "#2e2838",
    back: (
      <g fill="#2e2838">
        <circle cx="29" cy="36" r="13" />
        <circle cx="91" cy="36" r="13" />
      </g>
    ),
    face: (
      <g>
        <ellipse cx="45" cy="64" rx="11" ry="13" transform="rotate(-25 45 64)" fill="#2e2838" />
        <ellipse cx="75" cy="64" rx="11" ry="13" transform="rotate(25 75 64)" fill="#2e2838" />
        <circle cx="46" cy="63" r="4" fill="#fff" />
        <circle cx="74" cy="63" r="4" fill="#fff" />
        <circle cx="46.5" cy="63.5" r="2.2" fill={INK} />
        <circle cx="74.5" cy="63.5" r="2.2" fill={INK} />
      </g>
    ),
  },
  fox: {
    body: "#e9743a", belly: "#fff3ea", head: "#f2853f", paws: "#7a3a1e",
    back: pointy("#f2853f", "#ffd9c2"),
    face: (
      <g>
        <path d="M24 70 Q40 60 60 74 Q80 60 96 70 Q86 98 60 98 Q34 98 24 70Z" fill="#fff3ea" />
        {happy}
      </g>
    ),
  },
  otter: {
    body: "#97613f", belly: "#ecd0ae", head: "#a66d48", muzzle: "#ecd0ae", paws: "#7d4c30",
    back: (
      <g fill="#8a5a3c">
        <circle cx="27" cy="48" r="8" />
        <circle cx="93" cy="48" r="8" />
      </g>
    ),
    face: (
      <g>
        {happy}
        {glasses}
      </g>
    ),
    front: whiskers,
  },
  bunny: {
    body: "#efe8ef", belly: "#fff", head: "#f8f4f8", muzzle: "#fff", paws: "#e6dde6",
    back: (
      <g>
        <ellipse cx="44" cy="22" rx="10" ry="28" transform="rotate(-10 44 22)" fill="#f8f4f8" />
        <ellipse cx="76" cy="22" rx="10" ry="28" transform="rotate(10 76 22)" fill="#f8f4f8" />
        <ellipse cx="44" cy="24" rx="5" ry="20" transform="rotate(-10 44 24)" fill="#ffb8cf" />
        <ellipse cx="76" cy="24" rx="5" ry="20" transform="rotate(10 76 24)" fill="#ffb8cf" />
      </g>
    ),
    face: dots,
    front: headphones,
  },
  turtle: {
    body: "#6f913c", belly: "#e8db93", head: "#a2c85e", muzzle: "#bedb84", paws: "#8fb44f",
    face: (
      <g>
        {happy}
        {glasses}
      </g>
    ),
  },
  cat: {
    body: "#ef9c46", belly: "#fff1df", head: "#f4a653", muzzle: "#fff1df", paws: "#fff1df",
    back: pointy("#f4a653", "#ffd6b0"),
    face: (
      <g>
        <g stroke="#d47f2c" strokeWidth="3.5" strokeLinecap="round">
          <path d="M52 32 l2 10 M60 30 v11 M68 32 l-2 10" />
        </g>
        {dots}
      </g>
    ),
    front: whiskers,
  },
};

export function Critter({ id, className }: { id: CritterId; className?: string }) {
  const l = LOOKS[id];
  return (
    <svg className={className} viewBox="0 0 120 150" aria-hidden="true">
      <ellipse cx="60" cy="128" rx="38" ry="30" fill={l.body} />
      {id === "turtle" && (
        <g fill="none" stroke="#86ab4b" strokeWidth="3">
          <path d="M40 112 l10 -8 h20 l10 8 M40 112 l-6 14 M80 112 l6 14 M50 104 v-4 M70 104 v-4" />
        </g>
      )}
      <ellipse cx="60" cy="134" rx="22" ry="20" fill={l.belly} />
      {l.back}
      <ellipse cx="60" cy="64" rx="38" ry="34" fill={l.head} />
      <ellipse cx="47" cy="46" rx="16" ry="9" fill="#fff" opacity=".2" />
      {l.muzzle && <ellipse cx="60" cy="80" rx="17" ry="12" fill={l.muzzle} />}
      {l.face}
      <ellipse cx="36" cy="77" rx="6.5" ry="4" fill="#ff8fb1" opacity=".55" />
      <ellipse cx="84" cy="77" rx="6.5" ry="4" fill="#ff8fb1" opacity=".55" />
      <ellipse cx="60" cy="75" rx="5" ry="3.5" fill={INK} />
      <path d="M53 81 q3.5 4 7 0 q3.5 4 7 0" stroke={INK} strokeWidth="2" fill="none" strokeLinecap="round" />
      {l.front}
      <ellipse cx="42" cy="102" rx="11" ry="9" fill={l.paws} />
      <ellipse cx="78" cy="102" rx="11" ry="9" fill={l.paws} />
    </svg>
  );
}
