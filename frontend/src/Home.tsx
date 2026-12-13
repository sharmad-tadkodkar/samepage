import { useEffect } from "react";
import { motion, useReducedMotion } from "motion/react";

// Decisions scribbled on the table, placed around it by angle (degrees) and distance from centre.
const SCRIBBLES: [string, number, number][] = [
  ["Goa or Gokarna?", -90, 70],
  ["₹8k each max", -30, 88],
  ["Fri to Sun", 25, 62],
  ["veg only for Riya", 80, 86],
  ["train vs bus", 140, 70],
  ["beach stay ✓", 200, 82],
  ["not before the 20th", 270, 0],
];
const SEATS = 8;

export default function Home({ onNext }: { onNext: () => void }) {
  const still = useReducedMotion();
  useEffect(() => {
    const timer = setTimeout(onNext, 7000);
    return () => clearTimeout(timer);
  }, [onNext]);
  return (
    <main className="home" onClick={onNext}>
      <svg className="table-plan" viewBox="-200 -200 400 400" role="img" aria-label="People around a round table, deciding together">
        <motion.g
          animate={still ? undefined : { rotate: 360 }}
          transition={{ duration: 40, ease: "linear", repeat: Infinity }}
        >
          <circle r="124" className="table-top" />
          <circle r="124" className="table-rim" />
          {SCRIBBLES.map(([text, angle, distance], i) => {
            const a = (angle * Math.PI) / 180;
            const x = Math.cos(a) * distance,
              y = Math.sin(a) * distance;
            return (
              <g key={text} transform={`translate(${x} ${y}) rotate(${angle + 90 + (i % 2 ? 8 : -6)})`}>
                <text className="scribble" textAnchor="middle">{text}</text>
                <motion.path
                  className="scribble-line"
                  d={i % 3 === 0 ? "M-44 6 q22 6 44 0 t44 0" : "M-36 6 q36 4 72 -2"}
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ delay: 0.4 + i * 0.45, duration: 0.6 }}
                />
              </g>
            );
          })}
        </motion.g>
        {Array.from({ length: SEATS }, (_, i) => {
          const angle = (360 / SEATS) * i;
          return (
            <g key={i} transform={`rotate(${angle}) translate(0 -164)`} className={`seat seat-${i % 4}`}>
              {/* plan view: shoulders, then head, facing the table */}
              <ellipse rx="26" ry="13" />
              <circle cy="-2" r="11" className="head" />
            </g>
          );
        })}
      </svg>
      <div className="home-copy">
        <p className="eyebrow">SAMEPAGE</p>
        <h1 className="display">Everyone at the table. One decision.</h1>
        <button className="btn-teal btn-big" onClick={onNext}>
          Start deciding
        </button>
      </div>
    </main>
  );
}
