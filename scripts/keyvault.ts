// The bot's key, encrypted under a password you type. Stored in .env as BOT_KEY_ENCRYPTED; the key
// itself is never written to disk. scrypt makes each password guess slow (about half a second and
// 128 MB on a laptop), and AES-256-GCM refuses a wrong password or a changed file instead of
// returning a wrong key. Node's own crypto only, no packages.
import crypto from 'node:crypto';

const DEFAULT_N = 2 ** 17;
const R = 8;
const P = 1;
const MIN_PASSWORD = 12;

type Blob = { v: 1; N: number; r: number; p: number; salt: string; iv: string; tag: string; ct: string };

function derive(password: string, salt: Buffer, N: number, r: number, p: number): Buffer {
  return crypto.scryptSync(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });
}

export function passwordProblem(password: string): string | null {
  return password.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters. A few random words is easiest.` : null;
}

export function encryptKey(secret: Uint8Array, password: string, o: { N?: number } = {}): string {
  const N = o.N ?? DEFAULT_N;
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derive(password, salt, N, R, P), iv);
  const ct = Buffer.concat([cipher.update(secret), cipher.final()]);
  const blob: Blob = { v: 1, N, r: R, p: P, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') };
  return Buffer.from(JSON.stringify(blob)).toString('base64');
}

export function decryptKey(stored: string, password: string): Uint8Array {
  let b: Blob;
  try {
    b = JSON.parse(Buffer.from(stored, 'base64').toString('utf8'));
    if (b.v !== 1) throw new Error('version');
  } catch {
    throw new Error('BOT_KEY_ENCRYPTED in .env is not readable: it was changed or cut short');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', derive(password, Buffer.from(b.salt, 'base64'), b.N, b.r, b.p), Buffer.from(b.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(b.tag, 'base64'));
  try {
    return new Uint8Array(Buffer.concat([decipher.update(Buffer.from(b.ct, 'base64')), decipher.final()]));
  } catch {
    throw new Error('wrong password (or BOT_KEY_ENCRYPTED was changed)');
  }
}
