/**
 * Test simulator for AI Notch.
 * Run `npm run test:sim` while AI Notch (`npm start`) is running.
 */
import http from 'node:http';
import { TOKEN_HEADER, readToken } from '../src/token.js';

function post(path, payload) {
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
        }
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve(JSON.parse(data || '{}')));
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function run() {
  console.log('1. Sending Chrome (ChatGPT) working event...');
  await post('/event', {
    source: 'chrome',
    sessionId: 'chrome:sim-1',
    title: 'ChatGPT',
    state: 'working',
    summary: 'ChatGPT is generating...'
  });

  await new Promise((r) => setTimeout(r, 1500));

  console.log('2. Sending Claude Code git permission prompt (waiting for your click in the Notch)...');
  const decision = await post('/permission', {
    source: 'claude',
    sessionId: 'claude:sim-1',
    title: 'notch-for-ai',
    prompt: {
      summary: 'Allow Bash? (git branch checkout & push)',
      command: 'git checkout -b feat/ai-notch && git push -u origin feat/ai-notch'
    }
  });
  console.log('Notch decision received:', decision);

  console.log('3. Sending Antigravity needs_input event...');
  await post('/event', {
    source: 'antigravity',
    sessionId: 'antigravity:sim-1',
    title: 'notch-for-ai',
    state: 'needs_input',
    summary: 'Antigravity is waiting for your confirmation'
  });
}

run().catch((err) => {
  console.error('Could not reach AI Notch on 127.0.0.1:47821. Is `npm start` running?', err.message);
  process.exit(1);
});

