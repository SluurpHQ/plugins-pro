/**
 * Boxes laid out as a treemap is: the largest on one side, the rest beside it
 * or under it, the rest laid the same way within its part. Every such nesting
 * is tried and the one kept that shows the boxes largest in a view `vw` by `vh`
 * (never stretched, never past 100%). The gap and the label above each box are
 * given at a zoom, so they stay the same on screen whatever the zoom comes to.
 * Past 14 boxes, nestings of the first 14 only, the others in a row after them.
 */
export type TreemapBox = { id: string | number; w: number; h: number };

export function treemap(
  boxes: TreemapBox[],
  vw: number,
  vh: number,
  gapAt: (k: number) => number,
  labelAt: (k: number) => number = () => 0,
): { fits: number; at: Map<string | number, [number, number]> } {
  type Laid = { w: number; h: number; at: [string | number, number, number][] };
  const order = [...boxes].sort((a, b) => b.w * b.h - a.w * a.h);
  const layouts = (i: number, gap: number, label: number): Laid[] => {
    const g = order[i]!;
    const one: Laid = { w: g.w, h: g.h + label, at: [[g.id, 0, label]] };
    if (i === order.length - 1) return [one];
    // Past the 14th: the rest in a row, not every nesting (2^n of them).
    if (i >= 13) {
      const rest = layouts(i + 1, gap, label)[0]!;
      return [{ w: one.w + gap + rest.w, h: Math.max(one.h, rest.h), at: [...one.at, ...rest.at.map(([id, x, y]) => [id, x + one.w + gap, y] as [string | number, number, number])] }];
    }
    const out: Laid[] = [];
    for (const r of layouts(i + 1, gap, label)) {
      out.push({ w: one.w + gap + r.w, h: Math.max(one.h, r.h), at: [...one.at, ...r.at.map(([id, x, y]) => [id, x + one.w + gap, y] as [string | number, number, number])] });
      out.push({ w: Math.max(one.w, r.w), h: one.h + gap + r.h, at: [...one.at, ...r.at.map(([id, x, y]) => [id, x, y + one.h + gap] as [string | number, number, number])] });
    }
    return out;
  };
  const best = (k: number) => {
    let pick: Laid | null = null, fits = 0;
    for (const b of layouts(0, gapAt(k), labelAt(k))) {
      const z = Math.max(0.1, Math.min(1, vw / b.w, vh / b.h));
      if (z > fits) [fits, pick] = [z, b];
    }
    return { pick: pick!, fits };
  };
  if (!order.length) return { fits: 1, at: new Map() };
  // The gaps depend on the zoom and the zoom on the gaps: a few rounds settle it.
  let k = 0.5, p = best(k);
  for (let i = 0; i < 6; i++) [k, p] = [p.fits, best(p.fits)];
  return { fits: p.fits, at: new Map(p.pick.at.map(([id, x, y]) => [id, [x, y]])) };
}
