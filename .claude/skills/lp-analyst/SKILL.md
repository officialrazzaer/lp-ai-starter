---
name: lp-analyst
description: Use when analysing a Meteora DLMM wallet (your own or someone else's), a pool before LPing it, or a set of past trades. Turns a vague "analyse this" into one answerable question, pulls the data, cleans it, and answers with numbers the user can check by hand.
---

# LP analyst

## 1. Pin the question

Before you pull any data, get one question that would change what the user does next.
If they asked something vague ("analyse my wallet"), offer three concrete ones and let
them pick:
- Is my profit coming from my normal trades, or from the ones where I sized up?
- Which hold time earns me the most per dollar, and which costs me the most?
- What did my worst 10 trades have in common at the moment I entered them?

## 2. Pull the data

- Wallet positions come from LP Agent (`/lp-positions/historical`, page until empty).
  Cache every page to `output/cache/` and never fetch a page twice.
- Pool and on-chain reads come from the Meteora API, Helius, or the DLMM SDK
  (`scripts/check-setup.ts` shows the SDK pattern).
- Save the clean table to `output/` as CSV before you analyse it.

## 3. Clean before you count

- Drop rows where |PnL| is more than 10 times the deposit. They are bad data.
- Work out hold time from the open and close timestamps. LP Agent's `age` is in days.
- Pick one unit, USD or SOL, and say which. They disagree whenever SOL moves.
- Only use what was known at entry. Today's token info leaks the outcome.

## 4. Answer

- Lead with the answer in one sentence, then a small table.
- Give the count for every group. Under 20, say "too few to tell".
- List 3 positions the user can open on Meteora to check the numbers by hand.
- End with what this data cannot tell them.

## Pool check (before LPing)

Answer each with yes, no or unknown, plus the evidence:
1. Has the pool traded in the last hour? (Hours of silence, then one wallet in first, is a common setup.)
2. Does any wallet other than the pool hold more than 3% of the token? (If GMGN is set up, also report its sniper, bundler and insider rates.)
3. Is that wallet linked to the token's creator? (Who funded it, or who paid its first transaction?)
4. Is the user about to deposit more than double their usual size?

Never ask for or use a private key or seed phrase. A wallet address is all this needs.
