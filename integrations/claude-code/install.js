#!/usr/bin/env node
/**
 * Adds the AI Notch hooks from settings.example.json to Claude Code's settings for this user.
 * Everything else in the settings is kept, and the file is backed up first. Safe to run again,
 * also after moving this folder: earlier AI Notch hooks are replaced.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const settingsFile = path.join(configDir, 'settings.json');
const script = fileURLToPath(new URL('./notch-hook.js', import.meta.url)).replaceAll('\\', '/');
const example = new URL('./settings.example.json', import.meta.url);

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isOurs = (hook) => /claude-code[\\/]+notch-hook\.js/.test(hook?.command);

function readSettings() {
  if (!fs.existsSync(settingsFile)) return {};
  const text = fs.readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, '');
  const settings = text.trim() ? JSON.parse(text) : {};
  const hooks = settings?.hooks ?? {};
  if (!isObject(settings) || !isObject(hooks) || !Object.values(hooks).every(Array.isArray)) {
    throw new Error('its "hooks" part does not look as expected');
  }
  return settings;
}

/** The user's own hooks for one event, without the ones of an earlier AI Notch install. */
function withoutOurs(groups) {
  return groups.flatMap((group) => {
    if (!Array.isArray(group?.hooks) || !group.hooks.some(isOurs)) return [group];
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    return hooks.length ? [{ ...group, hooks }] : [];
  });
}

function install() {
  const settings = readSettings();
  const before = JSON.stringify(settings);
  const hooks = { ...settings.hooks };
  for (const [event, groups] of Object.entries(hooks)) {
    hooks[event] = withoutOurs(groups);
    if (groups.length && !hooks[event].length) hooks[event] = undefined; // keeps its place, is not saved
  }
  for (const [event, groups] of Object.entries(JSON.parse(fs.readFileSync(example, 'utf8')).hooks)) {
    const ours = groups.map((group) => ({
      ...group,
      hooks: group.hooks.map((hook) => ({ ...hook, command: `node "${script}"` }))
    }));
    hooks[event] = [...(hooks[event] ?? []), ...ours];
  }

  const updated = { ...settings, hooks };
  if (JSON.stringify(updated) === before) {
    console.log(`The AI Notch hooks are already in ${settingsFile}. Nothing was changed.`);
    return;
  }
  fs.mkdirSync(configDir, { recursive: true });
  if (fs.existsSync(settingsFile)) {
    const backup = `${settingsFile}.${Date.now()}.bak`;
    fs.copyFileSync(settingsFile, backup);
    console.log(`Backed up your settings to ${backup}`);
  }
  fs.writeFileSync(settingsFile, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(`Installed the AI Notch hooks in ${settingsFile}`);
  console.log('Start a new Claude Code session to use them.');
}

try {
  install();
} catch (err) {
  console.error(`Could not install the AI Notch hooks in ${settingsFile}: ${err.message}`);
  process.exitCode = 1;
}
