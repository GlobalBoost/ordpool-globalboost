/**
 * Fee-rate colors for blocks and transactions: cool teal for cheap fees
 * through green, gold and orange to GlobalBoost red, then purple for very
 * high fees. Interpolated on a log scale.
 */
const STOPS: [number, [number, number, number]][] = [
  [1, [32, 166, 160]],
  [3, [56, 176, 104]],
  [8, [140, 192, 60]],
  [15, [232, 192, 48]],
  [30, [242, 134, 36]],
  [60, [224, 4, 28]],
  [150, [180, 24, 120]],
  [400, [112, 32, 168]],
];

export function feeColor(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return 'rgb(70,90,140)';
  const r = Math.max(rate, 0.5);
  if (r <= STOPS[0][0]) return rgb(STOPS[0][1]);
  for (let i = 1; i < STOPS.length; i++) {
    const [hi, cHi] = STOPS[i];
    const [lo, cLo] = STOPS[i - 1];
    if (r <= hi) {
      const t = (Math.log(r) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
      return rgb([0, 1, 2].map((k) => Math.round(cLo[k] + (cHi[k] - cLo[k]) * t)) as [number, number, number]);
    }
  }
  return rgb(STOPS[STOPS.length - 1][1]);
}

const rgb = (c: [number, number, number]) => `rgb(${c[0]},${c[1]},${c[2]})`;

/** Vertical gradient for a projected mempool block, from its lowest to its highest fee rates. */
export function blockGradient(range: number[]): string {
  if (!range.length) return feeColor(1);
  const lo = range[0];
  const mid = range[Math.floor(range.length / 2)];
  const hi = range[range.length - 1];
  return `linear-gradient(to top, ${feeColor(lo)} 0%, ${feeColor(mid)} 55%, ${feeColor(hi)} 100%)`;
}
