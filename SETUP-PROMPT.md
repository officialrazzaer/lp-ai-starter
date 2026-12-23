# Setup prompt

New here? Open Claude Code in your Documents folder and paste everything below the line. You don't type
any commands: Claude runs them. You type your keys yourself, in a text file Claude opens but can't read.

Already have an `lp-ai` folder from the earlier episodes? Use `BOT-PROMPT.md` instead.

---

Set up https://github.com/officialrazzaer/lp-ai-starter for me. Run the commands yourself, one step at a
time: tell me what happened in plain English, then wait for me before the next step.

1. Check I have Node.js 20 or newer. If not, tell me how to get it and stop.
2. Clone the repo into my Documents folder and work inside `lp-ai-starter`. Run `npm install`, then
   `npm test`, and tell me how many tests passed.
3. Run `npm run keys -- --open`. It opens the file my keys go in. Tell me which ones to fill in and where to
   get each (they are in README.md under "What you need"). For `MY_WALLET` I paste the public address of the
   wallet I trade from. I can leave the Telegram one empty for now. Never read or print `.env`, and never
   ask me for a private key, a seed phrase or a password.
4. Run `npm run check -- 5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6`. It should say "Setup works".
5. Tell me to open a new chat in the `lp-ai-starter` folder, so its rules load, and to paste the "First run"
   prompt from `PROMPTS.md`. If I want the Telegram bot too, steps 3 to 7 of `BOT-PROMPT.md` are next.
