import http from 'node:http';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { TOKEN_HEADER } from './token.js';

export const DEFAULT_PORT = 47821;
// Fixed by the "key" field in integrations/chrome-extension/manifest.json.
export const EXTENSION_ORIGIN = 'chrome-extension://ooighlajpbbomfjnhmfdhffpdehlaopm';
const DECISIONS = new Set(['allow', 'deny', 'ask']);
const PERMISSION_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

const FINISHED_MAX_AGE_MS = 5 * 60 * 1000;
// Long tasks can be silent for a while, so unfinished sessions are kept longer.
const SILENT_MAX_AGE_MS = 60 * 60 * 1000;
const EXPIRY_CHECK_MS = 10 * 1000;

export class EventHub extends EventEmitter {
  constructor(port, token) {
    super();
    if (!token) throw new Error('EventHub requires a token');
    this.token = token;
    this.port = port;
    this.sessions = new Map(); // sessionId -> session object
    this.pendingPermissions = new Map(); // requestId -> { item, resolve, timer }
    this.wsClients = new Set();
    this.paused = false;
    this.viewing = null; // Claude desktop session the user is looking at
    this.server = null;
    this.wss = null;
  }

  start() {
    // Without this, a finished session would stay visible until the next event.
    this.expiryTimer = setInterval(() => {
      if (this.removeExpired()) this.emitSnapshot();
    }, EXPIRY_CHECK_MS);
    this.expiryTimer.unref();

    this.server = http.createServer((req, res) => this._handleHttp(req, res));
    this.wss = new WebSocketServer({
      server: this.server,
      maxPayload: 1024 * 1024,
      verifyClient: ({ req }) => this._isAllowedSocket(req)
    });

    this.wss.on('connection', (ws) => {
      ws.on('error', () => {}); // 'close' always follows and does the cleanup
      this.wsClients.add(ws);
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'event') {
            this.ingestEvent(msg.payload || msg);
          } else if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong' }));
          }
        } catch (err) {
          // Ignore malformed ws messages
        }
      });
      ws.on('close', () => {
        this.wsClients.delete(ws);
      });
    });

    return new Promise((resolve, reject) => {
      this.server.on('error', reject);
      this.wss.on('error', reject); // ws re-emits server errors; unhandled they would crash
      this.server.listen(this.port, '127.0.0.1', () => {
        resolve(this.port);
      });
    });
  }

  stop() {
    clearInterval(this.expiryTimer);
    for (const [, pending] of this.pendingPermissions) {
      clearTimeout(pending.timer);
      pending.resolve({ decision: 'ask', reason: 'Notch hub shutting down' });
    }
    this.pendingPermissions.clear();
    if (this.wss) this.wss.close();
    if (this.server) this.server.close();
  }

  /** Forgets old sessions; returns whether any were removed. */
  removeExpired() {
    const before = this.sessions.size;
    for (const [id, sess] of this.sessions) {
      if (sess.state === 'needs_permission') continue;
      const maxAge = sess.state === 'completed' ? FINISHED_MAX_AGE_MS : SILENT_MAX_AGE_MS;
      if (Date.now() - sess.updatedAt > maxAge) this.sessions.delete(id);
    }
    return this.sessions.size < before;
  }

  getSnapshot() {
    const now = Date.now();
    this.removeExpired();

    const pending = Array.from(this.pendingPermissions.values()).map((p) => p.item);
    const sessions = Array.from(this.sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);

    return {
      pending,
      sessions,
      viewing: this.viewing,
      updatedAt: now
    };
  }

  emitSnapshot() {
    this.emit('state', this.getSnapshot());
  }

  ingestEvent(evt) {
    const source = evt.source || 'unknown';
    const sessionId = evt.sessionId || `${source}:${evt.title || 'default'}`;
    const state = evt.state || 'working';
    const now = Date.now();

    if (state === 'idle' || state === 'session_end') {
      this.sessions.delete(sessionId);
      this.emitSnapshot();
      return { ok: true };
    }

    const pending = Array.from(this.pendingPermissions).filter(([, p]) => p.item.sessionId === sessionId);
    if (pending.length && state === 'needs_input') {
      // Claude Code repeats an unanswered permission prompt as a notification; the card already shows it.
      return { ok: true };
    }
    if (pending.length && (state === 'completed' || state === 'working')) {
      // The session moved on, so its prompts were answered elsewhere (e.g. in the terminal).
      for (const [requestId] of pending) this.resolvePermission(requestId, 'ask', 'Answered outside AI Notch');
    }

    const existing = this.sessions.get(sessionId) || {};
    if (existing.awaitingReply && (state === 'completed' || (state === 'needs_input' && !evt.command && !evt.awaitingReply))) {
      // The turn ended with a question, so "finished" or a generic reminder must not replace it.
      return { ok: true };
    }
    const record = {
      id: sessionId,
      source,
      title: evt.title || existing.title || source,
      state,
      summary: evt.prompt?.summary || evt.summary || existing.summary || '',
      command: evt.prompt?.command || evt.command || '',
      meta: { ...(existing.meta || {}), ...(evt.meta || {}) },
      awaitingReply: state === 'needs_input' && evt.awaitingReply === true,
      updatedAt: now
    };

    this.sessions.set(sessionId, record);
    this.emitSnapshot();
    return { ok: true, session: record };
  }

  setViewing(hostSession) {
    if (hostSession === this.viewing) return;
    this.viewing = hostSession;
    this.emitSnapshot();
  }

  /** While paused nobody sees a card, so requests go straight back to the AI's own prompt. */
  setPaused(paused) {
    this.paused = paused;
    if (!paused) return;
    for (const requestId of [...this.pendingPermissions.keys()]) {
      this.resolvePermission(requestId, 'ask', 'AI Notch was stopped');
    }
  }

  /** `res` is the waiting HTTP response, if any; its closing means the caller gave up. */
  requestPermission(evt, res) {
    if (this.paused) return Promise.resolve({ decision: 'ask', reason: 'AI Notch is stopped' });

    const requestId = evt.prompt?.requestId || crypto.randomUUID();
    const source = evt.source || 'claude';
    const sessionId = evt.sessionId || `${source}:${evt.title || 'default'}`;

    const item = {
      id: requestId,
      requestId,
      sessionId,
      source,
      title: evt.title || source,
      state: 'needs_permission',
      summary: evt.prompt?.summary || evt.summary || 'Permission requested',
      command: evt.prompt?.command || evt.command || '',
      meta: evt.meta || {},
      createdAt: Date.now()
    };

    // Also update session state
    this.sessions.set(sessionId, {
      id: sessionId,
      source,
      title: item.title,
      state: 'needs_permission',
      summary: item.summary,
      command: item.command,
      meta: item.meta,
      updatedAt: Date.now()
    });

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingPermissions.has(requestId)) {
          this.pendingPermissions.delete(requestId);
          this._clearSessionPermission(sessionId);
          this.emitSnapshot();
          resolve({ decision: 'ask', reason: 'Notch prompt timed out' });
        }
      }, PERMISSION_TIMEOUT_MS);

      this.pendingPermissions.set(requestId, { item, resolve, timer });

      if (res) {
        res.on('close', () => {
          if (this.pendingPermissions.has(requestId)) {
            clearTimeout(timer);
            this.pendingPermissions.delete(requestId);
            this._clearSessionPermission(sessionId);
            this.emitSnapshot();
          }
        });
      }

      this.emitSnapshot();
    });
  }

  resolvePermission(requestId, decision, reason = '') {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending) return false;

    clearTimeout(pending.timer);
    this.pendingPermissions.delete(requestId);
    this._clearSessionPermission(pending.item.sessionId);
    pending.resolve({ decision, reason });
    this.emitSnapshot();
    return true;
  }

  dismissSession(sessionId) {
    this.sessions.delete(sessionId);
    this.emitSnapshot();
  }

  clearAll() {
    for (const [requestId, pending] of this.pendingPermissions) {
      clearTimeout(pending.timer);
      pending.resolve({ decision: 'ask', reason: 'Cleared from Notch' });
      this.pendingPermissions.delete(requestId);
    }
    this.sessions.clear();
    this.emitSnapshot();
  }

  sendToChromeExtension(payload) {
    const msg = JSON.stringify(payload);
    for (const ws of this.wsClients) {
      if (ws.readyState === 1) {
        ws.send(msg);
      }
    }
  }

  _clearSessionPermission(sessionId) {
    const sess = this.sessions.get(sessionId);
    if (sess && sess.state === 'needs_permission') {
      sess.state = 'working';
      sess.summary = '';
      sess.command = '';
      sess.updatedAt = Date.now();
    }
  }

  _hasValidToken(req) {
    const given = Buffer.from(String(req.headers[TOKEN_HEADER] || ''));
    const expected = Buffer.from(this.token);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }

  /** Rejects DNS-rebinding requests, which arrive with the attacker's hostname. */
  _isLocalHost(req) {
    const { port } = this.server.address();
    return req.headers.host === `127.0.0.1:${port}` || req.headers.host === `localhost:${port}`;
  }

  /** Sockets can only report events, never approve, so the pinned extension needs no token. */
  _isAllowedSocket(req) {
    if (!this._isLocalHost(req)) return false;
    if (req.headers.origin) return req.headers.origin === EXTENSION_ORIGIN;
    return this._hasValidToken(req);
  }

  _handleHttp(req, res) {
    // Browsers attach Origin to cross-site requests; no HTTP client of ours is a web page.
    if (req.headers.origin || !this._isLocalHost(req)) {
      this._json(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }
    if (!this._hasValidToken(req)) {
      this._json(res, 401, { ok: false, error: 'Missing or invalid token' });
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      const snap = this.getSnapshot();
      this._json(res, 200, {
        ok: true,
        pendingCount: snap.pending.length,
        sessionCount: snap.sessions.length
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/state') {
      this._json(res, 200, this.getSnapshot());
      return;
    }

    if (req.method === 'POST' && (req.url === '/event' || req.url === '/permission' || req.url === '/resolve')) {
      this._readBody(req)
        .then(async (body) => {
          if (req.url === '/event') {
            const result = this.ingestEvent(body);
            this._json(res, 200, result);
          } else if (req.url === '/permission') {
            const result = await this.requestPermission(body, res);
            if (!res.writableEnded) {
              this._json(res, 200, result);
            }
          } else if (req.url === '/resolve') {
            if (!DECISIONS.has(body.decision)) throw new Error('decision must be allow, deny or ask');
            const ok = this.resolvePermission(body.requestId, body.decision, body.reason || '');
            this._json(res, ok ? 200 : 404, { ok });
          }
        })
        .catch((err) => {
          this._json(res, 400, { ok: false, error: err.message });
        });
      return;
    }

    this._json(res, 404, { ok: false, error: 'Not found' });
  }

  _readBody(req) {
    return new Promise((resolve, reject) => {
      let data = '';
      req.on('data', (chunk) => {
        data += chunk;
        if (data.length > 1024 * 1024) {
          reject(new Error('Payload too large'));
          req.destroy();
        }
      });
      req.on('end', () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch (err) {
          reject(new Error('Invalid JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  _json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }
}
