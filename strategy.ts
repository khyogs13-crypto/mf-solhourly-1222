// TIDEGATE: breadth-gated cross-sectional momentum for hourly Solana bars.
//
// Idea: in a 72-hour final window the enemy is not missing a pump, it is
// sitting fully invested through a broad slide (buy-and-hold lost about
// 8.6% on the published 136-bar dev window). So exposure is set by market
// breadth first and stock selection second:
//
//   breadth = share of the 7 symbols whose blended 6h/12h momentum is > 0
//   breadth >= 5/7 -> 90% invested    breadth >= 4/7 -> 60%
//   breadth >= 3/7 -> 30%             otherwise      -> 10% probe only
//
// The invested slice goes to the top 4 symbols by blended momentum
// (0.6 * 12h return + 0.4 * 6h return), but only names scoring above
// +0.5%; if none qualify, the single strongest name carries the probe so
// the bot keeps a live read on the tape (and keeps trading: the guardrail
// wants at least 8 trades). Rebalances run every 12 bars -- hourly
// rotation paid more in fees and whipsaw than it earned on dev data.
//
// Risk caps, all deterministic:
//   - per-name weight capped at 24% of equity (house cap is 25%)
//   - hard stop: exit a name 3% below its entry close
//   - trailing stop: exit 2.5% below the best close since entry
//   - cash brake: equity 6% below its peak halves target exposure,
//     10% below cuts it to the 10% probe
//   - buys are deferred one bar after sells, because a sell's proceeds
//     never fund a buy in the same reply

export interface SymbolSignal {
  symbol: string;
  /** Blended momentum score, e.g. 0.012 = +1.2%. */
  score: number;
}

export const LOOKBACK_LONG = 12;
export const LOOKBACK_SHORT = 6;
export const TOP_N = 4;
export const SCORE_FLOOR = 0.005;
export const REBALANCE_EVERY = 12;
export const MAX_WEIGHT = 0.24;
export const HARD_STOP = 0.03;
export const TRAIL_STOP = 0.025;
export const MAX_SLIPPAGE_BPS = 500;

/** Blended momentum from a close series (oldest first); null if too short. */
export function momentumScore(closes: readonly number[]): number | null {
  const n = closes.length;
  if (n < 4) return null;
  const now = closes[n - 1]!;
  const longAgo = closes[Math.max(0, n - 1 - LOOKBACK_LONG)]!;
  const shortAgo = closes[Math.max(0, n - 1 - LOOKBACK_SHORT)]!;
  if (longAgo <= 0 || shortAgo <= 0) return null;
  return 0.6 * (now / longAgo - 1) + 0.4 * (now / shortAgo - 1);
}

/** Target invested fraction from breadth and the equity drawdown brake. */
export function targetExposure(breadth: number, drawdown: number): number {
  let exposure: number;
  if (breadth >= 5 / 7) exposure = 0.9;
  else if (breadth >= 4 / 7) exposure = 0.6;
  else if (breadth >= 3 / 7) exposure = 0.3;
  else exposure = 0.1;
  if (drawdown >= 0.1) exposure = Math.min(exposure, 0.1);
  else if (drawdown >= 0.06) exposure *= 0.5;
  return exposure;
}

/**
 * Names to hold: top TOP_N scoring above SCORE_FLOOR, strongest first.
 * Falls back to the single strongest name as a probe when none qualify.
 * Ties break by symbol name so two runs agree byte for byte.
 */
export function pickWanted(signals: readonly SymbolSignal[]): string[] {
  const ranked = [...signals].sort((a, b) =>
    b.score !== a.score ? b.score - a.score : a.symbol < b.symbol ? -1 : 1,
  );
  const qualified = ranked.filter((s) => s.score > SCORE_FLOOR).slice(0, TOP_N);
  if (qualified.length > 0) return qualified.map((s) => s.symbol);
  return ranked.length > 0 ? [ranked[0]!.symbol] : [];
}

/** True when a held name must be exited on stops at the latest close. */
export function stopTriggered(close: number, entryClose: number, peakClose: number): boolean {
  return close < entryClose * (1 - HARD_STOP) || close < peakClose * (1 - TRAIL_STOP);
}
