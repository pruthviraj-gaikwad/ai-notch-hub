import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TOKEN_HEADER = 'x-notch-token';
export const TOKEN_PATH = path.join(os.homedir(), '.ai-notch', 'token');

/** Returns the shared secret, or '' if AI Notch has never been started. */
export function readToken(file = TOKEN_PATH) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

/** Used by the app on startup; the hook scripts only ever read the token. */
export function loadOrCreateToken(file = TOKEN_PATH) {
  const existing = readToken(file);
  if (existing) return existing;
  const token = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, token, { mode: 0o600 });
  return token;
}
