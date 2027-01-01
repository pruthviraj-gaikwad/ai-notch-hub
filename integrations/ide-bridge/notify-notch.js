#!/usr/bin/env node
/**
 * Universal Hook / CLI Bridge for Cursor, Antigravity, or custom scripts.
 * Usage:
 *   node notify-notch.js --source cursor --state needs_permission --title my-repo --command "git push" --summary "Cursor wants to push"
 *   node notify-notch.js --source antigravity --state needs_input --title my-repo --summary "Antigravity needs your input"
 *
 * Exit codes for needs_permission: 0 = approved, 1 = denied, 2 = no decision
 * (timed out, or AI Notch is not running). Never treat 2 as approval.
 */
import http from 'node:http';
import { TOKEN_HEADER, readToken } from '../../src/token.js';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      args[key] = val;
    }
  }
  return args;
}

function postJson(path, payload, timeoutMs = 5 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 47821,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          [TOKEN_HEADER]: readToken()
        },
        timeout: timeoutMs
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data || '{}'));
          } catch {
            resolve({});
          }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function main() {
  const args = parseArgs(process.argv);
  const source = args.source || 'cursor';
  const state = args.state || 'needs_input';
  const title = args.title || source;
  const summary = args.summary || `${source} needs attention`;
  const command = args.command || '';

  if (state === 'needs_permission') {
    const resp = await postJson('/permission', {
      source,
      title,
      prompt: { summary, command }
    });
    console.log(JSON.stringify(resp));
    process.exitCode = { allow: 0, deny: 1 }[resp.decision] ?? 2;
  } else {
    const resp = await postJson(
      '/event',
      { source, title, state, summary, command },
      3000
    );
    console.log(JSON.stringify(resp));
  }
}

main().catch((err) => {
  console.error(err.message);
  // Status updates are best effort, but an unanswered permission request is not an approval.
  process.exitCode = parseArgs(process.argv).state === 'needs_permission' ? 2 : 0;
});

