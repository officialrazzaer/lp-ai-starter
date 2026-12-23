# Prompts

Paste one at a time into Claude Code, opened in this folder. Swap in your own wallet or pool.
To change how the Telegram bot works, use `CHANGE-PROMPTS.md`.

## First run (do this once)

> Read CLAUDE.md. Then pull every closed position for the wallet in MY_WALLET from
> LP Agent, cache the pages, and save them to output/positions.csv with: pool, pair,
> open time, close time, hold minutes, deposit USD, PnL USD, PnL %, strategy, bin
> count. Tell me how many positions you got, the date range, and total PnL. Then
> show me 3 rows I can check by hand on Meteora.

## Your own wallet

> Is my profit coming from my normal trades or from the ones where I sized up?
> Call a trade "sized up" when its deposit was more than double the average of my
> previous 20. Compare PnL and return per dollar for both groups.

> Group my closed positions by hold time (under 10 min, 10-60 min, 1-6 h, over 6 h).
> For each group: count, win rate, total PnL, return per dollar. Which group earns
> me the most per dollar, and which costs me the most?

> Take my 10 worst trades. For each one, what did the pool and token look like at the
> moment I entered: pool age, bin step, my range width, my size compared with my
> normal. What do they have in common? Only use data from that time, not today.

> After a loss bigger than 20%, what do I do in the next hour? Do I trade bigger,
> faster, or in the same pool? How did those follow-up trades do?

## Someone else's wallet

> Pull this wallet's closed positions: <wallet>. What is its typical hold time,
> size and range? Is its profit spread across many trades, or does most of it come
> from a few? Without its best 5% of trades, is it still profitable?

> Could I realistically do what this wallet does? Check whether its profit comes
> from trades shorter than I could react to.

## A pool, before you LP it

> For pool <pool>: how old is it, what are the bin step and fee, has it traded in
> the last hour, and who are the top 10 holders of the token? Does any non-pool
> wallet hold more than 3%, and is it linked to the token's creator? Give me a plain
> yes or no on anything that looks like a trap, with the evidence.
