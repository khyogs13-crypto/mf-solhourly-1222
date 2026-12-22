// TIDEGATE entrypoint: wires the breadth-gated momentum strategy in
// strategy.ts to the agent-fun/bars-replay/v1 wire via the vendored shim.
// Deterministic: no clock, no environment, no randomness -- decisions are
// a pure function of the bars and account state the harness sends.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';
import {
  MAX_SLIPPAGE_BPS,
  MAX_WEIGHT,
  REBALANCE_EVERY,
  momentumScore,
  pickWanted,
  stopTriggered,
  targetExposure,
  type SymbolSignal,
} from './strategy.ts';

/** Close history per symbol (scaled integers as numbers; only ratios matter). */
const closes = new Map<string, number[]>();
/** Entry and peak close per held symbol, for the stop rules. */
const marks = new Map<string, { entry: number; peak: number }>();
/** Buys chosen on a bar that also sold; sent next bar once proceeds land. */
let pendingBuys: { symbol: string; notional: bigint }[] | null = null;
let peakEquity = 0n;
let ordersSent = 0;

function latestClose(state: BarsState, symbol: string): number | null {
  const c = state.close(symbol);
  return c === null ? null : Number(c);
}

/** Size buys toward per-name targets, scaled to the cash actually free. */
function sizeBuys(
  state: BarsState,
  wanted: readonly string[],
  exposure: number,
): { symbol: string; notional: bigint }[] {
  if (wanted.length === 0 || exposure <= 0) return [];
  const equity = Number(state.equity);
  const perName = Math.min(MAX_WEIGHT, exposure / wanted.length) * equity;
  const minNotional = Number(state.hello.fees.min_notional_quote_units);
  const drafts: { symbol: string; notional: number }[] = [];
  for (const symbol of wanted) {
    const held = state.positions.get(symbol);
    const current = held === undefined ? 0 : Number(state.value(symbol, held.qty));
    const room = Number(state.weightRoom(symbol));
    const want = Math.min(perName - current, room);
    // Only top up on a meaningful gap; dust orders just pay fees.
    if (want > 0.04 * equity && want >= minNotional) drafts.push({ symbol, notional: want });
  }
  const total = drafts.reduce((sum, d) => sum + d.notional, 0);
  const cash = Number(state.cash) * 0.98;
  const scale = total > cash && total > 0 ? cash / total : 1;
  return drafts
    .map((d) => ({ symbol: d.symbol, notional: BigInt(Math.floor(d.notional * scale)) }))
    .filter((d) => d.notional >= BigInt(state.hello.fees.min_notional_quote_units));
}

await runBars({
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const close = latestClose(state, symbol);
      if (close === null) continue;
      const series = closes.get(symbol) ?? [];
      series.push(close);
      closes.set(symbol, series);
      const mark = marks.get(symbol);
      if (mark !== undefined && close > mark.peak) mark.peak = close;
    }
    if (state.equity > peakEquity) peakEquity = state.equity;
    if (state.warmingUp) return [];

    // Deferred buys go out first, with yesterday's sell proceeds in cash.
    if (pendingBuys !== null) {
      const buys = pendingBuys.filter((b) => state.close(b.symbol) !== null);
      pendingBuys = null;
      const cashCap = (state.cash * 98n) / 100n;
      let spent = 0n;
      const orders: OrderInput[] = [];
      for (const buy of buys) {
        const notional = buy.notional < cashCap - spent ? buy.notional : cashCap - spent;
        if (notional < BigInt(state.hello.fees.min_notional_quote_units)) continue;
        spent += notional;
        orders.push({ side: 'buy', symbol: buy.symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
        const close = latestClose(state, buy.symbol);
        if (close !== null && !marks.has(buy.symbol)) marks.set(buy.symbol, { entry: close, peak: close });
      }
      ordersSent += orders.length;
      return orders;
    }

    const tradableBar = batch.seq - state.warmupBars;
    const isRebalance = tradableBar % REBALANCE_EVERY === 0;

    const signals: SymbolSignal[] = [];
    for (const { symbol } of state.hello.symbols) {
      const score = momentumScore(closes.get(symbol) ?? []);
      if (score !== null) signals.push({ symbol, score });
    }
    if (signals.length === 0) return [];
    const breadth = signals.filter((s) => s.score > 0).length / signals.length;
    const drawdown = peakEquity > 0n ? 1 - Number(state.equity) / Number(peakEquity) : 0;
    const exposure = targetExposure(breadth, drawdown);
    const wanted = pickWanted(signals);

    // Stops run every bar; rotation sells only on rebalance bars.
    const sells: OrderInput[] = [];
    for (const [symbol, position] of state.positions) {
      const close = latestClose(state, symbol);
      const mark = marks.get(symbol);
      const stopped = close !== null && mark !== undefined && stopTriggered(close, mark.entry, mark.peak);
      if (stopped || (isRebalance && !wanted.includes(symbol))) {
        sells.push({ side: 'sell', symbol, qty: position.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        marks.delete(symbol);
      }
    }
    if (!isRebalance && sells.length === 0) {
      // Min-trades insurance: late in a short window with too few orders
      // sent, take a small probe in the strongest name rather than risk
      // falling under the 8-trade guardrail in a flat, breadth-less tape.
      if (tradableBar >= 60 && ordersSent < 8 && wanted.length > 0 && !state.positions.has(wanted[0]!)) {
        const probe = sizeBuys(state, [wanted[0]!], 0.1);
        if (probe.length > 0) {
          ordersSent += 1;
          const close = latestClose(state, probe[0]!.symbol);
          if (close !== null) marks.set(probe[0]!.symbol, { entry: close, peak: close });
          return [{ side: 'buy', symbol: probe[0]!.symbol, notional_quote_units: probe[0]!.notional, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
      }
      return [];
    }

    const buys = isRebalance ? sizeBuys(state, wanted, exposure) : [];
    if (sells.length > 0) {
      // Proceeds land at the next open; queue the buys for that bar.
      if (buys.length > 0) pendingBuys = buys;
      ordersSent += sells.length;
      return sells;
    }
    const orders: OrderInput[] = buys.map((buy) => {
      const close = latestClose(state, buy.symbol);
      if (close !== null && !marks.has(buy.symbol)) marks.set(buy.symbol, { entry: close, peak: close });
      return { side: 'buy' as const, symbol: buy.symbol, notional_quote_units: buy.notional, max_slippage_bps: MAX_SLIPPAGE_BPS };
    });
    ordersSent += orders.length;
    return orders;
  },
});
