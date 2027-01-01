# AI Notch for Windows

A Dynamic Island / Notch-style overlay at the top-center of your Windows screen that tracks running AIs and surfaces permission & input prompts from **Claude Code**, **Cursor**, **Antigravity**, and **Chrome** (ChatGPT, Gemini, Claude.ai).

## Quick Start

```powershell
npm install
npm start
```

The Notch starts as a subtle dot at the top-center of your primary display (click-through when idle) and listens on `http://127.0.0.1:47821` (HTTP + WebSocket).

### Security
On first start the app creates a secret token in `~/.ai-notch/token`. The bundled scripts read it automatically; any other HTTP client must send it as the `X-Notch-Token` header. Requests from web pages are refused, and only the bundled Chrome extension (fixed ID) may connect from a browser.

### Test with Simulator
In another terminal while `npm start` is running:
```powershell
npm run test:sim
```

---

## Integrations

### 1. Claude Code (Approve / Deny `git` & Shell Commands)
Copy the hook config from `integrations/claude-code/settings.example.json` into your `~/.claude/settings.json` (merging with any existing hooks).
- `PermissionRequest` shows **Approve / Deny / Focus** in the Notch only when Claude Code would ask you anyway (shell commands, file edits, web fetches). Anything your permission rules already allow runs without a card.
- If you copied an older version of this config, remove its `PreToolUse` entry.
- If AI Notch isn't running, the hook fails open and falls back to Claude Code's normal terminal prompt.

### 2. Chrome Browser (ChatGPT, Gemini, Claude.ai)
1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `integrations/chrome-extension`.
   If you loaded an older copy, remove it and load it again so it gets the new fixed ID.
4. Open ChatGPT or Gemini — when it generates in a background tab or asks for confirmation, the Notch updates and lets you click **Open Tab** to jump straight to that tab.

### 3. Cursor & Antigravity
Use `integrations/ide-bridge/notify-notch.js` from IDE hooks or tasks:
```powershell
node "c:/personal projects/notch for ai/integrations/ide-bridge/notify-notch.js" --source antigravity --state needs_input --title my-project --summary "Needs your approval"
```
With `--state needs_permission` it waits for your click and exits with `0` (approved), `1` (denied) or `2` (no decision, e.g. the Notch is not running). Only treat `0` as approval.

