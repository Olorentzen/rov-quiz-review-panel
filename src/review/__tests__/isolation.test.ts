/**
 * The isolation between the shared contract code, the production page and
 * the local harness.
 *
 * The rule is simple and worth a test:
 *
 *   - a PRODUCTION module must never import the local harness;
 *   - the local harness must never import the production API client (it may
 *     import its TYPES, which are erased at build time).
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..');

function sourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist') continue;
      found.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      found.push(full);
    }
  }
  return found;
}

describe('the isolation', () => {
  it('no production module imports the local harness', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      if (file.includes(`${join('src', 'local-review')}`)) continue;
      const text = readFileSync(file, 'utf-8');
      if (/from\s+['"][^'"]*local-review\//.test(text)) {
        offenders.push(file.replace(SRC, 'src'));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the local harness never imports the production API client', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(join(SRC, 'local-review'))) {
      const text = readFileSync(file, 'utf-8');
      // A type-only import is erased at build time and is fine; a value
      // import would drag the production client (and its hosted fallback)
      // into the harness.
      if (/import\s+(?!type\b)[^;]*from\s+['"][^'"]*utils\/api['"]/.test(text)) {
        offenders.push(file.replace(SRC, 'src'));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the shared contract code does not import the harness either', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(join(SRC, 'review'))) {
      const text = readFileSync(file, 'utf-8');
      if (/from\s+['"][^'"]*local-review\//.test(text)) {
        offenders.push(file.replace(SRC, 'src'));
      }
    }
    expect(offenders).toEqual([]);
  });
});
