// Who the bot listens to. One person, set on purpose in .env as TELEGRAM_USER_ID, and only in a
// private chat with the bot: in a group, other members can see and press the buttons.
// No side effects here, so the tests can import it.

type From = { id?: number | string; first_name?: string; last_name?: string; username?: string };
type Chat = { id?: number | string; type?: string };
export type Update = {
  update_id?: number;
  message?: { text?: string; from?: From; chat?: Chat };
  callback_query?: { id?: string; data?: string; from?: From; message?: { chat?: Chat } };
};

/** A Telegram user id: digits only. A group id is negative, so it never passes. */
export function parseOwnerId(raw: string | undefined | null): string | null {
  const s = (raw ?? '').trim();
  return /^[1-9]\d*$/.test(s) ? s : null; // Telegram ids never start with 0, so one that does could never match
}

function senderAndChat(u: Update): { from?: From; chat?: Chat } {
  if (u.message) return { from: u.message.from, chat: u.message.chat };
  if (u.callback_query) return { from: u.callback_query.from, chat: u.callback_query.message?.chat };
  return {};
}

/** True only when the owner sent this, in a private chat. The sender decides, never the chat id alone. */
export function fromOwner(u: Update, ownerId: string | null | undefined): boolean {
  const owner = parseOwnerId(ownerId);
  if (!owner) return false;
  const { from, chat } = senderAndChat(u);
  if (from?.id == null || String(from.id) !== owner) return false;
  return chat?.type === 'private';
}

/** The id of whoever sent an update, for the log line when someone else is ignored. */
export function senderId(u: Update): string {
  const { from } = senderAndChat(u);
  return from?.id == null ? 'unknown' : String(from.id);
}

/** People who messaged the bot in a private chat, each once, for the setup step. */
export function sendersSeen(updates: Update[]): { id: string; name: string }[] {
  const byId = new Map<string, string>();
  for (const u of updates) {
    const m = u.message;
    if (m?.chat?.type !== 'private' || m.from?.id == null) continue;
    // Names are chosen by whoever messaged the bot: strip control characters so a name can't redraw the terminal.
    const clean = (t?: string) => (t ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
    const name = [clean(m.from.first_name), clean(m.from.last_name)].filter(Boolean).join(' ') + (m.from.username ? ` (@${clean(m.from.username)})` : '');
    byId.set(String(m.from.id), name || 'no name');
  }
  return [...byId].map(([id, name]) => ({ id, name }));
}

/** The .env text with the owner saved: the old TELEGRAM_CHAT_ID (learned from the last message) removed, every other line kept. */
export function withOwnerInEnv(env: string, ownerId: string): string {
  let out = env.replace(/^TELEGRAM_CHAT_ID=.*(\n|$)/m, '');
  if (/^TELEGRAM_USER_ID=.*$/m.test(out)) return out.replace(/^TELEGRAM_USER_ID=.*$/m, `TELEGRAM_USER_ID=${ownerId}`);
  if (out && !out.endsWith('\n')) out += '\n';
  return out + `TELEGRAM_USER_ID=${ownerId}\n`;
}

/** True when users other than you can read or write .env (any group or other permission bit). */
export function envTooOpen(mode: number): boolean {
  return (mode & 0o077) !== 0;
}
