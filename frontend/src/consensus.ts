/** Who put which place first. Board entries already exclude withdrawn ones. */
export function firstChoices(entries: { kind: string; destination?: string; rank?: number }[]) {
  const counts = new Map<string, { name: string; n: number }>();
  for (const e of entries) {
    if (e.kind !== "preference" || !e.destination || (e.rank ?? 1) !== 1) continue;
    const key = e.destination.toLowerCase();
    const found = counts.get(key) ?? { name: e.destination, n: 0 };
    counts.set(key, { ...found, n: found.n + 1 });
  }
  const all = [...counts.values()];
  const n = Math.max(0, ...all.map((c) => c.n));
  return { n, total: all.reduce((sum, c) => sum + c.n, 0), top: all.filter((c) => c.n === n).map((c) => c.name) };
}
