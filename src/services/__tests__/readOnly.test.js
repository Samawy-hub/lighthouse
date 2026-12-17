/**
 * Product rule: Lighthouse is read-only toward ClickUp.
 * These checks fail if code that writes to ClickUp is added back.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import ClickUpService from '../clickup';

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(js|jsx)$/.test(name) ? [path] : [];
  });
}

describe('read-only toward ClickUp', () => {
  it('the ClickUp service has no write methods', () => {
    const names = Object.getOwnPropertyNames(ClickUpService.prototype);
    const writes = names.filter((n) => /^(create|update|delete|remove|add|post|put|patch|start|stop|set|send|move)/i.test(n));
    expect(writes).toEqual([]);
  });

  it('no source file sends a write HTTP method', () => {
    const offenders = sourceFiles(join(process.cwd(), 'src')).filter((file) =>
      /method\s*:\s*['"`](POST|PUT|PATCH|DELETE)['"`]/i.test(readFileSync(file, 'utf8'))
    );
    expect(offenders).toEqual([]);
  });
});
