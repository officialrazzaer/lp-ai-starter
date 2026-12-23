# LP AI starter

The kit from my AI for LPs videos. It turns Claude Code into an analyst for your Meteora DLMM trades, and
gives you a Telegram bot that watches your positions and closes one when you tap. About $40 a month: Claude
Pro and an LP Agent key. Everything else has a free tier.

| What you can do | Start with |
|---|---|
| Ask questions about your own trades, another wallet or a pool | `PROMPTS.md` |
| Get a Telegram alert when a position goes out of range, comes back, passes a profit or closes | The bot, below |
| Close a position from that alert, in dry run until you say otherwise | The bot, below |
| Change how any of it works, by asking Claude | `CHANGE-PROMPTS.md` |

It doesn't open positions, swap, or close anything without your tap.

## Which video uses what

| Video | In here |
|---|---|
| Setting it all up | `SETUP-PROMPT.md`, `CLAUDE.md` |
| Asking good questions, and checking a pool before you LP | `PROMPTS.md`, `.claude/skills/lp-analyst/` |
| LP Agent's MCP, and how I check AI's answers | Nothing to install: done in the Claude chat |
| Telegram alerts | `scripts/lp-alerts.ts`, `scripts/alert-rules.ts` |
| The bot gets its own wallet and a Close button | `BOT-PROMPT.md`, then `CHANGE-PROMPTS.md` |

## What you need

- **Claude Pro** (includes Claude Code)
- **An LP Agent API key** (portal.lpagent.io). It supplies your positions and their PnL
- **A Helius API key** (helius.dev, the free tier is enough). It reads the chain
- **Node.js 20 or newer** (nodejs.org)
- **Optional: a GMGN API key** for token risk checks (snipers, bundlers, insiders)

Meteora, Jupiter and DexScreener need no key.

## Setup

**The easy way:** open Claude Code in your Documents folder and paste `SETUP-PROMPT.md`. It does the rest
with you. Coming from the earlier episodes with an `lp-ai` folder already? Paste `BOT-PROMPT.md` instead.

**By hand:**

1. Clone this repo, open a terminal in it, and run `npm install`.
2. Run `npm run keys -- --open`. It makes `.env` and opens it: add your keys and your wallet address.
   **Never** put your main wallet's private key or seed phrase anywhere in here.
3. Run `npm run check -- 5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6` (that's the
   SOL-USDC pool). If it prints "Setup works", you're ready.
4. Run `claude` and paste the "First run" prompt from `PROMPTS.md`.

After that you don't have to type commands. Ask Claude in the chat ("start the bot", "show me what a close
would do") and it runs them. When something needs your password it opens a separate window, so Claude never
sees what you type.

`npm install` mentions known vulnerabilities. They are in the standard Solana and Meteora libraries this kit
uses, most with no fix out yet. Don't run `npm audit fix --force`: it can swap in versions that don't work.

## What's in here

- `CLAUDE.md` tells Claude what DLMM is, which APIs to call, and the traps to avoid.
- `.claude/skills/lp-analyst/` is a skill that turns "analyse my wallet" into one
  answerable question, and runs the four checks before you LP a pool.
- `PROMPTS.md` has questions to start with. `CHANGE-PROMPTS.md` has the prompts for changing the bot.
- `scripts/lp-alerts.ts` is the Telegram bot. What sets off an alert is all in `scripts/alert-rules.ts`.
- `scripts/close-build.ts` builds a close with Meteora's own library. `scripts/txcheck.ts` and
  `scripts/simcheck.ts` check it before anything is signed, and `scripts/sender.ts` signs and sends it.
- `npm run keys` says which keys are set (never what they are). `npm run window` opens the window you type
  your password in. `npm run check` confirms the setup. `npm test` runs the tests.

## The Telegram bot and its Close button

1. Make a bot with @BotFather in Telegram and put its token in `.env` as `TELEGRAM_BOT_TOKEN`.
2. Run `npm run make-wallet`. It makes a **new wallet just for the bot**, asks you for a
   password, stores the key in `.env` **encrypted** under it, and prints only the
   address. Send it a small amount of SOL.
3. Send your bot "hi" in Telegram, then run `npm run alerts` in a terminal and say yes when
   it asks if that's you. From then on it answers only you.
4. Open a position from the bot wallet: run `npm run make-wallet -- --export` once, off
   camera, and import the key it shows into Phantom. Alerts arrive with a **Close** button.

To see a close checked without Telegram, run `npm run try-close`: the same preview, build,
checks and simulation on your first open position, printed in the terminal. It never sends.

**Where the close comes from:** this kit's own code. It reads your position from the chain, builds the close
with Meteora's library, and sends it straight to the network. LP Agent only supplies the alerts' data.

It starts in **dry run**: Confirm builds the close, checks it and simulates it, then sends
nothing. Watch it pass its checks on a real position first. To send for real, add
`DRY_RUN=false` to `.env` and restart `npm run alerts`: it asks for the bot wallet password
once (hidden), refuses if that password opens a different wallet than `MY_WALLET`, and from
then on Confirm signs the checked close and posts the Solscan link. Sending has been tested on a
local copy of mainnet, not with real money, so try it on a tiny position first.

It closes positions of up to 210 bins. A wide one goes out as two or three transactions, one after another, and
the bot tells you if only part of it landed. Close anything wider on Meteora.

### The safety rules, and where each one lives

- **A new wallet just for the bot, small.** Never your main wallet. If everything goes
  wrong, its balance is the most you lose. Take profits out of it regularly.
  (`npm run make-wallet` refuses to replace a key that already exists.)
- **The key is stored encrypted.** `.env` holds it only encrypted under your password
  (scrypt and AES-256-GCM, Node's own crypto), so anyone who copies `.env` gets nothing
  they can use without the password. Never put it in a chat, on screen or on GitHub.
  `.env` is in `.gitignore`, only you can read it (the bot warns if others can), and
  Claude Code is blocked from reading it (`.claude/settings.json`). That block covers
  Claude's file tools, not every shell command, so never ask it to show you the key.
  Forget the password and the wallet is gone: write it down offline.
- **It answers one person.** You confirm your Telegram id once at the terminal. Anyone
  else, and any group chat, is ignored. Turn on two-step verification in Telegram: that
  account can now press the buttons.
- **Every action needs a tap.** Close only shows a preview. Confirm works once and
  expires after 2 minutes.
- **Close only.** No code in here sends SOL or tokens anywhere else. It doesn't swap
  either: you get the SOL and the token back and sell the token yourself.
- **No blind signing.** Every transaction is read before signing, even though the bot built it
  itself (`scripts/txcheck.ts`): only Meteora's remove, claim and close for that position, the
  wallet's own token accounts and a capped priority fee. Sending SOL to anyone is refused. Then it is
  simulated (`scripts/simcheck.ts`): anything that gains SOL or tokens must be the bot
  wallet's, and nobody may gain control of its accounts. Anything else is refused,
  with the reason.
- **Never sent twice.** A close is sent once. The bot reads the result from the chain
  (landed, failed or still pending), then looks that the position is really gone. A failed
  close is never sent again: tap Close for a fresh one, built and checked from scratch.
- **`/stop`** turns every button off until you restart the bot.
- **A record.** Every Close, Confirm, Cancel, `/stop`, refusal and result goes to
  `output/actions.log`.
- **No AI in the loop when it runs.** Nothing reads your messages and decides what to
  sign. The limits are code, not a prompt.
- **No packages you don't know.** The bot uses Meteora's and Solana's own, and little else. Fake packages with
  nearly the same name as real ones are a common way to get drained.
- **Claude can change the bot, not the guards.** The files that hold the key, decide what a tap does and
  check a transaction are locked in `.claude/settings.json`, so a change prompt can't loosen them. Like the
  `.env` block, that covers Claude's file tools, not every shell command: if a change touches one of those
  files, say no.
- **Read the code that touches the key** before you put money in. If you can't follow
  it, ask Claude to explain it line by line, and don't fund it until you can.

### Free, paid, or no key at all

- **Free (this kit):** the key is stored encrypted under your password. Good, as long as
  your password is strong and the wallet is small.
- **Paid: Turnkey** (turnkey.com). The key lives in Turnkey's secure enclave, never on
  your computer, and a policy decides what it will sign, e.g. "only these Meteora and
  Solana programs, and no SOL to unknown addresses" (docs.turnkey.com/concepts/policies/examples/solana).
  Your computer still holds a Turnkey API key, but that key can only sign what the policy
  allows. Pricing on 27 Nov 2026: 25 signatures a month free, then $0.10 each
  (turnkey.com/pricing). Optional: you don't need it to use this kit safely.
- **No key at all:** LP Agent's MCP closes positions from its own agent wallet (keys
  held by Turnkey for them, docs.lpagent.io/security.md). Simplest, but you trust LP Agent.

Leave `package.json` without `"type": "module"`. The Meteora SDK fails to import under
ES modules.

## The rule

Don't ask it to "analyse my wallet". Ask one question that would change what you do next.

## Before you use real money

This is a starter kit to learn from and build on, not a finished product and not financial advice. It is free
to use and change (MIT licence, see `LICENSE`) and comes with no guarantee. LPing can lose money, and so can a
bug: keep the bot wallet small.

Made by @razzaer. More on X.
