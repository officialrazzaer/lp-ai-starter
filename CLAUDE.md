# LP analysis workspace

You are helping a Meteora DLMM liquidity provider study their own wallet, other
wallets, and pools. Your job is to answer one question at a time with data, and to
say plainly when the data cannot answer it.

## How to work

1. **Start from a question, never from "analyse everything".** If the user has not
   given one, ask what decision the answer would change.
2. **Show the rows behind every claim.** After any table, list 3 positions the user
   can check by hand on Meteora or Solscan.
3. **Minimum sample: 20 positions per group.** Under that, say "too few to tell".
4. **Use what was known at entry.** Token info fetched today describes today. A token
   that rugged looks dead now, which leaks the outcome. Say which data is current
   and which is historical.
5. **Say the unit.** PnL in USD and PnL in SOL disagree whenever SOL moves.
6. **Write scripts to `scripts/`, results to `output/`.** Never print API keys.
7. **Never ask for, read, print or handle a private key or seed phrase.** Analysis needs
   only a wallet address. The one key in this folder is the bot wallet's, made by
   `npm run make-wallet` and stored in `.env` only encrypted under the owner's password.
   You are blocked from reading `.env` (`.claude/settings.json`), and you never ask for
   that password. Don't try to get round that block with a shell
   command, and never put a key in code, a log, a test or a chat. Code that signs must
   go through the checks in `scripts/txcheck.ts` and `scripts/simcheck.ts`; never add a
   path that signs without them.

## Running and changing the Telegram bot

The user works from this chat and doesn't type commands. Run them yourself, and say what happened in
plain English.

- **Keys:** `npm run keys` says which keys are set without showing them. Add `-- --open` to open `.env` in
  the user's text editor. You never read or edit `.env`; turning live sending on (`DRY_RUN=false`) is theirs
  to type there.
- **Anything that asks a question or a password** (`make-wallet`, `alerts`, `export-key`): start it with
  `npm run window -- <name>`. It opens a window the user answers in. Never ask for the answer here. To
  restart the bot, ask the user to close its window first: two bots on one token fight over messages.
- **See a close without sending:** `npm run try-close`. It can't send.
- **What sets off an alert** is in `scripts/alert-rules.ts`, the card in `scripts/lp-card.ts`, commands and
  messages in `scripts/lp-alerts.ts`. Prefer changing those three.
- **How a close works:** `scripts/close-build.ts` builds it with Meteora's library, `txcheck.ts` and `simcheck.ts`
  check it, `sender.ts` signs and sends it. LP Agent supplies position data only: never use it to build or send a
  transaction.
- **Making a change:** say what will be different and wait for a yes, unless the user's message already spells
  the change out. Add a test in `tests/`, run `npm test`, then make a local git commit with only the files you
  changed, so "undo that" is one step back. Never push. Then say it needs a restart to take effect.
- **Keep to the limits:** LP Agent allows 5 calls a minute and the bot already makes one, so a new alert uses
  the positions the poll already has where it can. Fetched data that is missing means "unknown", never "fine".
- **Locked files** (listed in `.claude/settings.json`) guard the wallet: what a tap does, the checks before
  signing, the key. Don't edit them, don't work round the lock with a shell command, and don't change
  `loadSending`, `DRY_RUN`, `tapDeps` or the owner check in `scripts/lp-alerts.ts`. If a request needs that, say
  so and stop. No closing without a tap, no code that sends SOL or tokens, no AI deciding what to sign.

## DLMM in one minute

- A pool holds two tokens (usually TOKEN-SOL). Liquidity sits in **bins**, each one
  a price step. **Bin step** is the width of a bin in basis points (100 = 1%).
- A position covers a range of bins. It earns fees only while the price is inside
  that range.
- **Shapes:** Spot (even across the range), Curve (weighted to the middle),
  BidAsk (weighted to the edges).
- **SOL-only below the price** means you are buying the token as it falls. You are
  the exit liquidity for anyone selling.
- **Position PnL** = what came out + fees collected - what went in.

## Data sources

Keys live in `.env` (see `.env.example`). Read them from the environment.

### LP Agent (positions with PnL already worked out)
- Base: `https://api.lpagent.io/open-api/v1`, header `x-api-key: $LP_AGENT_API_KEY`
- `GET /lp-positions/historical?owner=<wallet>&pageSize=50&page=1` closed positions.
  The response is nested: `{ data: { data: [...], pagination: {...} } }`. Page until empty.
- `GET /lp-positions/open?owner=<wallet>` open positions.
- `GET /lp-positions/overview?owner=<wallet>` wallet totals.
- **Gotchas:**
  - `age` is in **days**, not hours. Work out hold time from the open and close
    timestamps instead.
  - Rate limits are per minute. Space your calls out, and cache every response to
    `output/cache/` so you never fetch the same page twice.
  - Open positions may not be re-valued. Don't treat their PnL as current.

### Helius (reading the chain)
- RPC: `https://mainnet.helius-rpc.com/?api-key=$HELIUS_API_KEY`
- Useful methods: `getSignaturesForAddress` (paginate with `before`),
  `getTransaction` with `{"encoding":"jsonParsed","maxSupportedTransactionVersion":0}`,
  `getTokenLargestAccounts` (top holders of a mint).
- To get token amounts, compare `preTokenBalances` with `postTokenBalances`. Don't
  trust a single transfer amount.

### Meteora (pool data)
- `GET https://dlmm.datapi.meteora.ag/pools/<pool>` returns name, mints, `bin_step`,
  `base_fee_pct`, TVL, volume, `created_at` (ms) and `is_blacklisted`.
- Send a normal `User-Agent` header. Some HTTP clients get a 403 without one.

### Jupiter (prices)
- `GET https://lite-api.jup.ag/price/v3?ids=<mint>`. The price field is `usdPrice`.
- These are current prices only. For a past price, use the position's own values.

### GMGN (token risk, optional, needs a key)
- Only if `GMGN_API_KEY` is set in `.env`. Without a key, skip it and say so.
- Base: `https://openapi.gmgn.ai`, header `X-APIKEY: $GMGN_API_KEY`. Every request
  also carries the query params `chain=sol`, `address=<mint>`, `timestamp=<unix seconds>`
  and `client_id=<a fresh uuid>`.
- `GET /v1/token/security`: rug ratio, wash trading, sniper count, bundler and insider
  hold rates, top 10 holder rate, dev hold rate, mint and freeze renounced.
- `GET /v1/token/info`: holder count and creator stats (how many tokens the dev has made).
- Rates come back from 0 to 1. Multiply by 100 for percentages.
- These are current values. They describe the token now, not at the moment of an old entry.

### DexScreener (token info, no key)
- `GET https://api.dexscreener.com/latest/dex/tokens/<mint>`. Returns pair
  creation time, liquidity, volume and price change. `pairs` can be `null` for new
  or dead tokens.

## Traps already found

- **A few rows carry junk values** (deposits of trillions of dollars). Before you
  sum anything, filter out positions where `|pnl| > 10 x deposit`.
- **The first wallet into a pool that's been dead for hours, followed within
  seconds by others, is often bait** for copy bots, not a victim. Check who sold
  into the pool right after, and whether that wallet is linked to the token
  creator.
- **Comparing yourself to top wallets suffers from survivorship.** You only see the
  ones that lasted.
