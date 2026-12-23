// Opens a separate terminal window for the jobs that ask you something, so you type the wallet password
// there and Claude never sees it. Only the fixed jobs below, nothing else.
//
//   npm run window -- make-wallet   make the bot wallet (asks for a new password)
//   npm run window -- alerts        start the bot (asks if it's you the first time, and the password when live)
//   npm run window -- export-key    show the bot key once, to import into Phantom (off camera)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const JOBS = {
  'make-wallet': 'npm run make-wallet',
  alerts: 'npm run alerts',
  'export-key': 'npm run make-wallet -- --export',
} as const;
export type Job = keyof typeof JOBS;

export const macScript = (root: string, job: Job): string =>
  `#!/bin/bash\nrm -f "$0"\ncd '${root.replace(/'/g, "'\\''")}' || exit 1\nclear\n${JOBS[job]}\n`;
export const winCommand = (root: string, job: Job): string => `start "lp-ai" cmd /k "cd /d "${root}" && ${JOBS[job]}"`;

function main(): void {
  const root = path.resolve(__dirname, '..');
  const job = process.argv[2] as Job;
  if (!Object.hasOwn(JOBS, job ?? '')) {
    console.log(`Say which: ${Object.keys(JOBS).join(', ')}`);
    process.exit(1);
  }
  let ok = false;
  if (process.platform === 'darwin') {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lp-ai-')), `${job}.command`);
    fs.writeFileSync(file, macScript(root, job), { mode: 0o700 });
    ok = spawnSync('open', [file]).status === 0;
  } else if (process.platform === 'win32') {
    ok = spawnSync(winCommand(root, job), { shell: true }).status === 0;
  }
  console.log(ok ? `Opened a new window running "${JOBS[job]}". Answer it there, not in the chat.` : `Open a terminal in ${root} and run:  ${JOBS[job]}`);
}

if (require.main === module) main();
