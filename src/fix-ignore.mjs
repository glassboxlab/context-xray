import fs from 'node:fs';
import path from 'node:path';

// Files agents read by accident that are large and machine-written.
export const IGNORE_PATTERNS = [
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'Cargo.lock',
  'poetry.lock',
  'dist/',
  'build/',
  '.next/',
  'coverage/',
  '*.min.js',
  '*.map',
];

/**
 * Claude Code does not read a .claudeignore file. It keeps files out of
 * context through Read deny rules in .claude/settings.json (gitignore-style
 * patterns), so that is where these go.
 */
export function claudeDenyRules(patterns = IGNORE_PATTERNS) {
  return patterns.map((p) => (p.endsWith('/') ? `Read(./${p}**)` : `Read(**/${p})`));
}

/**
 * Adds the rules to .claude/settings.json and .cursorignore under `dir`.
 * Existing content is kept; only missing rules are added. Returns a list of
 * { file, added: [...], created } describing what changed (or would change,
 * with dryRun).
 */
export function applyIgnoreRules(dir, { dryRun = false } = {}) {
  const changes = [];

  // .claude/settings.json: merge into permissions.deny
  const settingsPath = path.join(dir, '.claude', 'settings.json');
  let settings = {};
  const exists = fs.existsSync(settingsPath);
  if (exists) {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    try {
      settings = raw.trim() ? JSON.parse(raw) : {};
    } catch (err) {
      throw new Error(`${settingsPath} is not valid JSON (${err.message}); fix it first, nothing was changed`);
    }
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error(`${settingsPath} does not contain a JSON object; nothing was changed`);
  }
  const perms = settings.permissions && typeof settings.permissions === 'object' ? settings.permissions : {};
  const deny = Array.isArray(perms.deny) ? perms.deny : [];
  const toDeny = claudeDenyRules().filter((r) => !deny.includes(r));
  if (toDeny.length) {
    changes.push({ file: settingsPath, added: toDeny, created: !exists });
    if (!dryRun) {
      settings.permissions = { ...perms, deny: [...deny, ...toDeny] };
      fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
    }
  } else {
    changes.push({ file: settingsPath, added: [], created: false });
  }

  // .cursorignore: append missing lines
  const ignorePath = path.join(dir, '.cursorignore');
  const ignoreExists = fs.existsSync(ignorePath);
  const existing = ignoreExists ? fs.readFileSync(ignorePath, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
  const toAdd = IGNORE_PATTERNS.filter((p) => !lines.has(p));
  changes.push({ file: ignorePath, added: toAdd, created: !ignoreExists && toAdd.length > 0 });
  if (toAdd.length && !dryRun) {
    const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
    const header = existing.includes('# Added by context-xray') ? '' : '# Added by context-xray to keep generated files out of agent context\n';
    fs.writeFileSync(ignorePath, existing + prefix + header + toAdd.join('\n') + '\n');
  }
  return changes;
}
