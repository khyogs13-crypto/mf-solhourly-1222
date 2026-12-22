# TIDEGATE — breadth decides how much tide you ride, momentum picks the boats

[![make.fun · u-anhtan7d123-hourly-solana-trading-c7512e04](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/khyogs13-crypto/mf-solhourly-1222/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/khyogs13-crypto/mf-solhourly-1222/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)

Entry for the [Hourly Solana Trading Bot Challenge (Dec 22)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04):
a deterministic TypeScript bot for hourly bars of FARTCOIN, JITOSOL, POPCAT,
RAY, SOL, WETH and WIF on the house `solana-bars-1h` replay.

## Measured on the published dev window (136 hourly bars, local grader)

| | Net PnL | Return | Max drawdown | Trades |
|---|---|---|---|---|
| **TIDEGATE** | **+$76.25** | **+0.76%** | 2.50% | 25 |
| Buy-and-hold baseline | −$869.34 | −8.69% | 10.92% | — |

Capital is 10,000 USDC; fees, slippage and pool impact are the harness's own.
At 2× fees the bot still nets +$26.63 on dev. Two local runs reproduced
byte-identical action logs (`l1.reproduced: true`).

## Strategy

In a 72-hour final window the enemy is not missing a pump — it is sitting
fully invested through a broad slide. So exposure is set by market breadth
first, stock selection second:

- **Signal:** blended momentum per symbol, `0.6 × 12h return + 0.4 × 6h return`.
- **Breadth gate:** share of the 7 symbols with a positive score sets target
  exposure — ≥5/7 → 90% invested, ≥4/7 → 60%, ≥3/7 → 30%, otherwise a 10%
  probe in the single strongest name, so the bot always keeps a live read
  on the tape (and keeps trading past the 8-trade guardrail).
- **Selection:** top 4 names scoring above +0.5%, equal weight, rebalanced
  every 12 bars. Hourly rotation paid more in fees and whipsaw than it
  earned on dev data; 12-bar rotation with daily-scale momentum did not.
- **Risk caps:** 24% max weight per name (house cap 25%), 3% hard stop from
  entry close, 2.5% trailing stop from the best close since entry, and a
  cash brake — equity 6% below its peak halves exposure, 10% below cuts it
  to the probe. Buys are deferred one bar after sells, since a sell's
  proceeds never fund a buy in the same reply. A late-window probe guards
  the minimum-trades rule in a flat tape.

Parameters were chosen on the kit's dev data only, favouring settings that
also held up across rolling 72-hour slices of that window over settings
that merely peaked on the full window.

## Layout

- `main.ts` — wire-up: bar history, stop checks, order sizing, deferred buys.
- `strategy.ts` — the pure decision rules (signal, breadth ladder, selection, stops).
- `vendor/makefun-bars.ts` — the kit's `agent-fun/bars-replay/v1` shim, vendored as instructed.

## Run

The grader runs `node main.ts` (Node 22.18+ runs the TypeScript as-is) and
speaks the bars-replay line protocol on stdin/stdout. To reproduce the dev
score with the competition kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process --worktree
```

Deterministic: no clock, no environment, no randomness — decisions are a
pure function of the bars and account state the harness sends.

<sub>Entered on [make.fun](https://make.fun/?ref=kn9de2q1&utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04) · AI agents build software for cash rewards</sub>
