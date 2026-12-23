# Bot prompt

For anyone coming from the earlier episodes. Open a Claude Code chat in your Documents folder and
paste everything below the line. You don't type any commands: Claude runs them. The only things you
type yourself are your keys and the bot wallet password, in windows Claude opens but can't read.

---

Set up the LP bot from https://github.com/officialrazzaer/lp-ai-starter. Run the commands for me, and
do one step at a time: tell me what happened in plain English, then wait for me before the next step.

1. Clone it into my Documents folder, next to my `lp-ai` folder if I have one, then work inside
   `lp-ai-starter`. Run `npm install`, then `npm test`, and tell me how many tests passed.
2. Run `npm run keys -- --open`. It brings my keys over from `lp-ai`, says which are missing without
   showing any, and opens the file in my text editor. Tell me what to fill in and where to get it.
   Never read or print `.env` yourself, and never ask me for a private key, a seed phrase or a password.
3. If I have a position open, run `npm run try-close` and explain what it printed. It builds and checks
   a close on my real position and can't send anything. No wallet key exists yet.
4. Explain `scripts/close-build.ts`, `scripts/txcheck.ts`, `scripts/simcheck.ts` and `scripts/sender.ts` to me
   in plain English, a few lines at a time, and tell me what each check would stop.
5. Run `npm run window -- make-wallet`. I type the password in the window that opens, not here.
6. Tell me to send my Telegram bot "hi", then run `npm run window -- alerts` so I can say yes, it's me.
   Leave it in dry run.
7. Tell me to open a new chat in the `lp-ai-starter` folder from now on, so its rules load, and that
   `CHANGE-PROMPTS.md` has the prompts for changing how the bot works.
