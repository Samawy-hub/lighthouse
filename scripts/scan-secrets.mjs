#!/usr/bin/env node
/**
 * Secret scan: fails (exit 1) if a file tracked or about to be committed holds
 * something that looks like a real key. Run before every push:
 *   npm run scan:secrets
 *
 * Checks git-tracked and untracked-but-not-ignored files, so a new file is
 * caught before `git add`. Skips node_modules, dist and binary files.
 * Placeholders such as pk_YOUR_KEY and test keys such as pk_test_... pass.
 */
import { execSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const PATTERNS = [
  { name: 'ClickUp personal API key', re: /pk_[0-9]+_[A-Z0-9]{20,}/g },
  { name: 'Google / Gemini API key', re: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'Google client secret', re: /GOCSPX-[0-9A-Za-z_-]{20,}/g },
  { name: 'Generic api key assignment', re: /api[_-]?key\s*[:=]\s*['"][^'"]{20,}['"]/gi },
];

const SKIP_DIRS = [/^node_modules\//, /\/node_modules\//, /^dist\//, /^\.git\//];
const SKIP_EXT = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|gz|zip|pdf)$/i;
const MAX_BYTES = 2 * 1024 * 1024;

// Values that are clearly placeholders or test fixtures.
const ALLOWED = [/pk_test_/i, /YOUR_/i, /placeholder/i, /example/i, /mock/i, /x{6,}/i, /\*\*\*/];

function listFiles() {
  const out = execSync('git ls-files -co --exclude-standard', { encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

const findings = [];
for (const file of listFiles()) {
  if (SKIP_DIRS.some((re) => re.test(file)) || SKIP_EXT.test(file)) continue;
  let size;
  try { size = statSync(file).size; } catch { continue; } // deleted in working tree
  if (size > MAX_BYTES) continue;
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const { name, re } of PATTERNS) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) {
        if (ALLOWED.some((a) => a.test(m[0]))) continue;
        // Never print the secret itself: show only its first 6 characters.
        findings.push(`${file}:${i + 1}  ${name}  (${m[0].slice(0, 6)}…)`);
      }
    }
  });
}

if (findings.length) {
  console.error(`Secret scan FAILED: ${findings.length} possible secret(s)`);
  for (const f of findings) console.error('  ' + f);
  process.exit(1);
}
console.log('Secret scan passed: no keys found.');
