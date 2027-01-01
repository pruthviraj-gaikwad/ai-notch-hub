# AI Notch for Windows

A Dynamic Island / Notch-style overlay at the top-center of your Windows screen that tracks running AIs and surfaces permission & input prompts from **Claude Code**, **Cursor**, **Antigravity**, and **Chrome** (ChatGPT, Gemini, Claude.ai).

## Setup guide

You need Windows 10 or 11 and [Node.js](https://nodejs.org) 22 or newer. Do steps 1–3, then only the parts of step 4 for the AIs you use.

### Step 1: Get the project
Download it (on GitHub: **Code → Download ZIP**, then extract it) or clone it with git. Put the folder somewhere permanent: the integrations point to it, so moving it later means setting them up again.

### Step 2: Install and start it
Open PowerShell in the project folder and run:

```powershell
npm install
```

```powershell
npm start
```

Leave that window open while you use the Notch. Nothing appears on the screen yet except a colorful **A** near the clock. If you don't see it, click the **^** arrow and drag the **A** onto the taskbar.

### Step 3: Check that it works
Right-click the **A** and choose **Simulate Git Permission Prompt**. A card should open at the top middle of the screen. Click **Approve** or **Deny** to close it; this test runs no command.

### Step 4: Connect your AIs

| AI | What to do |
| --- | --- |
| Claude Code (terminal or desktop app) | [Add the hooks](#1-claude-code-approve--deny-git--shell-commands) to your Claude settings |
| ChatGPT, Gemini, Claude in Chrome | [Load the Chrome extension](#2-chrome-browser-chatgpt-gemini-claudeai) |
| Claude desktop chat | Nothing, it works by itself |
| Antigravity | [Run the installer](#3-antigravity) |
| Cursor and other tools | [Use the bridge script](#4-cursor-and-other-tools) |

Then give the AI something to do and hover over the **A**: it should be in the list as **Working**.

### Step 5: Start it with Windows (optional)
Right-click the **A** and tick **Start with Windows**, so you don't need `npm start` any more. Details are [below](#start-with-windows).

## Using it every day

| You want to | Do this |
| --- | --- |
| See what your AIs are doing | Hover over the **A** |
| Go to an AI | Click its row in the list |
| Allow or refuse a command | Click **Approve** or **Deny** on the card |
| Answer a question | Click **Focus Window** or **Open Tab** and answer in the AI itself |
| Put a card away for now | Click the **^** on the card; an orange dot stays until you answer |
| Have no cards for a while | Right-click the **A** → **Stop AI Notch** |
| Close it completely | Right-click the **A** → **Quit AI Notch** |

## If something doesn't work

| Problem | Try this |
| --- | --- |
| No **A** near the clock | Look behind the **^** arrow, and check that `npm start` is still running |
| "Port 47821 is already in use" | Another copy or program uses it. Quit the older copy and start again |
| ChatGPT, Gemini or Claude in Chrome is missing | Reload the extension in `chrome://extensions`, then refresh the AI's tab |
| The extension shows `ERR_CONNECTION_REFUSED` | The Notch wasn't running at that moment. Start it; the extension reconnects by itself |
| Claude Code is missing | Check the folder path in your hooks, then start a new Claude Code session |
| No card for a Claude Code command | Claude Code only asks when your permission rules don't already allow the command |
| Only an orange dot, no card | You are already looking at the session that asks, or you collapsed the card. Hover over the dot |
| Antigravity is missing | Run its installer again and restart Antigravity |

## Details

The Notch shows only its tray icon until an AI needs you; then a card opens at the top-center of your primary display. It listens on `http://127.0.0.1:47821` (HTTP + WebSocket).

### Stop and quit
In the tray menu, **Stop AI Notch** hides the list and all cards until you click **Start AI Notch**; meanwhile your AIs ask you in their own windows. **Quit AI Notch** closes it completely.

### Start with Windows
Right-click the Notch's tray icon and tick **Start with Windows**. It adds one startup entry for your user only; untick it to remove the entry. If you move the project folder, untick and tick it again.

Turn it on from a Notch you started yourself in a normal terminal: an entry made by a Notch running inside the Claude app may not be seen by Windows.

### Cards
![A card at the top middle of the screen: Claude Code asks to run git push, with Approve, Deny and Focus buttons](docs/card.png)

A card opens by itself when an AI needs your answer. If you collapse it, an orange dot stays until you answer; hover over the dot to see the card. The same dot is shown while you are looking at the Claude Code session that asks, in the Claude desktop app. Switch away without answering and the card opens.

### List of AIs
![The list of AIs above the tray icon: ChatGPT and Claude Code are working, Antigravity has finished](docs/tray-list.png)

Hover over the tray icon to see every connected AI and whether it needs you, is working or has finished. Click a row to open its window or tab, or **×** to remove it from the list. AIs that need an answer come first. If the icon is hidden in the **^** menu, drag it onto the taskbar to keep it in reach. Finished AIs leave the list 5 minutes after they finish, and silent ones after an hour.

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
1. Make a copy of your settings file `%USERPROFILE%\.claude\settings.json`, if you have one, so you can go back.
2. Open `integrations/claude-code/settings.example.json` and copy its `hooks` part into your settings file. If you already have hooks, keep them and add these next to them.
3. In what you copied, replace every `c:/personal projects/notch for ai` with the path of your own project folder, written with `/` instead of `\`.
4. Start a new Claude Code session.

Good to know:
- `PermissionRequest` shows **Approve / Deny / Focus** in the Notch only when Claude Code would ask you anyway (shell commands, file edits, web fetches). Anything your permission rules already allow runs without a card.
- If you copied an older version of this config, replace its `PreToolUse` entry with the new one.
- If AI Notch isn't running, the hook fails open and falls back to Claude Code's normal terminal prompt.

Claude's questions and plans, and the desktop app's next-step box when it asks for a decision, appear on the Notch too, with a button that takes you to Claude to answer them there.

### 2. Chrome Browser (ChatGPT, Gemini, Claude.ai)
1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `integrations/chrome-extension`.
   If you loaded an older copy, remove it and load it again so it gets the new fixed ID.
4. Refresh any AI tabs that were already open.
5. Open ChatGPT or Gemini — when it generates in a background tab or asks for confirmation, the Notch updates and lets you click **Open Tab** to jump straight to that tab.

### Claude desktop chat
Works without setup. While a chat is open in the Claude desktop app, the Notch shows **Claude Chat** as working or finished. It looks for the app's "Stop response" button through Windows accessibility and never reads messages. Limits: English app only, status only, and if you leave the chat before the answer ends its row is removed.

### 3. Antigravity
```powershell
node integrations/antigravity/install.js
```
This adds the hooks to `~/.gemini/config/hooks.json` for all projects (an existing file is backed up and its hooks are kept). Restart Antigravity afterwards.
- The Notch shows when Antigravity is working and when it has finished.
- Risky commands (`git push`, `git reset --hard`, `git clean`, deleting files, publishing packages) show **Approve / Deny / Focus**. The list is in `integrations/antigravity/risky.js`; it matches command text, so it cannot catch a script that deletes files itself.
- All other commands, and risky ones you don't answer, go through Antigravity's normal permission check.
- To remove it, delete the `ai-notch` entry from `hooks.json`. Run the installer again if you move this folder.

### 4. Cursor and other tools
Use `integrations/ide-bridge/notify-notch.js` from hooks or tasks:
```powershell
node "c:/personal projects/notch for ai/integrations/ide-bridge/notify-notch.js" --source cursor --state needs_input --title my-project --summary "Needs your approval"
```
With `--state needs_permission` it waits for your click and exits with `0` (approved), `1` (denied) or `2` (no decision, e.g. the Notch is not running). Only treat `0` as approval.

