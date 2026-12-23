# Change prompts

Want the bot to work differently? Open a Claude Code chat in this folder and paste one of these. Change
the numbers and the words to suit you. You don't run anything yourself: Claude makes the change, tests
it and tells you what to expect.

## What you can change

| Part of the flow | Yours to change? | Where it lives |
|---|---|---|
| What sets off an alert | Yes | `scripts/alert-rules.ts` |
| How the card looks | Yes | `scripts/lp-card.ts` |
| Telegram commands and wording | Yes | `scripts/lp-alerts.ts` |
| What happens when you tap Close, the wallet, the checks before signing | Locked. Claude is blocked from editing these | `.claude/settings.json` has the list |

## Change anything (start here)

> I want to change this: [say it in your own words]. First tell me in plain English what will be
> different and what could go wrong. Wait for my yes. Then make the change, add a test for it, run all
> the tests, and tell me how to see it working.

## Alerts

> Warn me before a position goes out of range, not after. Send an alert when the price is within 5 bins
> of either edge of my range. Once per position, and only again after it has moved back to 10 bins away.

> Add a loss alert: tell me when a position is down 15% in SOL. Once per position.

> Stop the "new position" and "back in range" alerts. I only want out of range, profit and closed.

> Don't message me between 23:00 and 07:00 my time, except when a position goes out of range. Send me
> one summary at 07:00 of what I missed.

## Built on the earlier episodes

> Use my own trades: `../lp-ai/output/positions.csv`. If it isn't there, ask me for the address of the wallet I
> trade from (MY_WALLET here may be the bot wallet), then pull its trades the way the "First run" prompt in
> PROMPTS.md does. Group them by hold time: under 10 min, 10-60 min, 1-6 h, 6-24 h, 1-2 days, over
> 2 days. Is there a hold time after which I stop earning, or can't the data tell? Answer with one table (count,
> win rate, return per dollar) and three short lines. Then wait. If I say yes, add an alert when a position has
> been open longer than that.

> When I open a new position, compare its size with my normal one (the average of my last 20 in
> `../lp-ai/output/positions.csv`). If it's more than double, say so in the new position alert.

> When I open a new position, run the pool check from the lp-analyst skill on it and put the answers
> under the card. Plain code only, no AI in the running bot. Say "unknown" when a check can't be read.

## The card and commands

> On the card, make PnL in SOL the biggest number and take the USD out. Show me an example picture
> before you change the real one.

> Add a /today command: every position I closed today, the PnL of each in SOL, and the total.

## Start it, look at it, undo it

> Start the bot for me. / Restart the bot so my change is live.

> Show me what a close would do on my open position, without sending anything.

> Explain what this bot does from alert to close, step by step, in plain English. No code.

> Undo the last change you made to the bot and run the tests.

> Get the newest version of this kit from GitHub and keep my own changes. Tell me what's new before you
> merge it, and run the tests after.

## What not to ask for

- **Closing without a tap.** The tap is what stops a bad price or a bug from trading for you.
- **"Skip the check, it's refusing my close."** A refusal means the bot found something it can't vouch
  for. Ask Claude to explain the refusal, then close that one on Meteora yourself.
- **Sending SOL anywhere.** There's no code for it here, so nobody can trick the bot into it.
