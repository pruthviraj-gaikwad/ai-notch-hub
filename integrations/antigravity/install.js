#!/usr/bin/env node
/**
 * Adds the AI Notch hooks to Antigravity's global config (~/.gemini/config).
 * Other hooks are kept, and an existing hooks.json is backed up first. Safe to run again.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const configDir = path.join(os.homedir(), '.gemini', 'config');
const hooksFile = path.join(configDir, 'hooks.json');
const script = fileURLToPath(new URL('./notch-hook.js', import.meta.url));

// Antigravity runs hooks from this folder through "cmd /c". The launcher keeps quotes and
// spaces out of hooks.json, and still answers "ask" if Node or the script is missing.
const launcher = `@echo off
node "${script.replaceAll('%', '%%')}" %1 2>nul
if not errorlevel 1 exit /b 0
if "%1"=="PreToolUse" (echo {"decision":"ask"}) else (echo {})
exit /b 0
`;
const handler = (event, timeout) => ({
  type: 'command',
  command: `.\\ai-notch-hook.cmd ${event}`,
  timeout
});

const config = fs.existsSync(hooksFile) ? JSON.parse(fs.readFileSync(hooksFile, 'utf8')) : {};
if (fs.existsSync(hooksFile)) {
  const backup = `${hooksFile}.${Date.now()}.bak`;
  fs.copyFileSync(hooksFile, backup);
  console.log(`Backed up existing hooks to ${backup}`);
}
config['ai-notch'] = {
  PreInvocation: [handler('PreInvocation', 10)],
  PreToolUse: [{ matcher: 'run_command', hooks: [handler('PreToolUse', 330)] }],
  Stop: [handler('Stop', 10)]
};

fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(path.join(configDir, 'ai-notch-hook.cmd'), launcher.replaceAll('\n', '\r\n'));
fs.writeFileSync(hooksFile, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Installed AI Notch hooks in ${hooksFile}`);
