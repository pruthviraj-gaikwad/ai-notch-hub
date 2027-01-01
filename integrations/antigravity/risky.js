// Commands that get an Approve / Deny card. Matching too much only costs an extra card,
// so quoting is not parsed. Everything else is left to Antigravity's own permission check.
const SAME_COMMAND = '[^\\n;&|]*';
const RISKY = [
  new RegExp(`\\bgit\\b${SAME_COMMAND}\\s(push|clean)\\b`, 'i'),
  new RegExp(`\\bgit\\b${SAME_COMMAND}\\sreset\\b${SAME_COMMAND}\\s--hard\\b`, 'i'),
  new RegExp(`\\b(npm|pnpm|yarn|bun|cargo)\\b${SAME_COMMAND}\\spublish\\b`, 'i'),
  /(^|[\s;&|("'`/\\])(rm|rmdir|rd|del|erase|unlink|ri|remove-item)(\.exe)?(?=[\s"']|$)/i,
  /\bfind\b.*\s-delete\b/i
];

export function isRisky(command) {
  return RISKY.some((pattern) => pattern.test(command));
}
