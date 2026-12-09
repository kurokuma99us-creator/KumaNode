/**
 * @file Architecture boundary and code hygiene guards for KumaNode.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');

function walkSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-cli') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkSourceFiles(full));
    else if (/\.(ts|tsx|css)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function collectImports(content: string): string[] {
  const matches: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?from\s+)?['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null = regex.exec(content);
  while (m !== null) {
    if (m[1]) matches.push(m[1]);
    m = regex.exec(content);
  }
  return matches;
}

test('architecture: module layer boundaries are strictly preserved', () => {
  const layers = ['shared', 'server', 'cli', 'src'];
  for (const layer of layers) {
    for (const file of walkSourceFiles(join(ROOT, layer))) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      const text = readFileSync(file, 'utf8');
      const imports = collectImports(text);

      for (const spec of imports) {
        if (!spec.startsWith('.')) continue;
        const resolved = relative(ROOT, resolve(file, '..', spec)).replace(/\\/g, '/');

        if (rel.startsWith('shared/')) {
          assert.ok(
            !resolved.startsWith('server/') && !resolved.startsWith('src/') && !resolved.startsWith('cli/'),
            `${rel} must not import ${resolved}`,
          );
        }
        if (rel.startsWith('cli/')) {
          assert.ok(
            !resolved.startsWith('server/') && !resolved.startsWith('src/'),
            `${rel} must not import ${resolved}`,
          );
        }
        if (rel.startsWith('src/')) {
          assert.ok(
            !resolved.startsWith('server/') && !resolved.startsWith('cli/'),
            `${rel} must not import ${resolved}`,
          );
        }
        if (rel.startsWith('server/db/')) {
          assert.ok(
            !resolved.startsWith('server/domain/') && !resolved.startsWith('server/routes/'),
            `${rel} must not import ${resolved}`,
          );
        }
        if (rel.startsWith('server/routes/')) {
          assert.ok(!resolved.startsWith('server/db/'), `${rel} must not import server/db directly (${resolved})`);
        }
      }
    }
  }
});

test('architecture: production files stay <= 900 lines with zero explicit any or @ts-ignore', () => {
  for (const dir of ['shared', 'server', 'cli', 'src']) {
    for (const file of walkSourceFiles(join(ROOT, dir))) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      const text = readFileSync(file, 'utf8');
      const lineCount = text.split(/\r?\n/).length;
      assert.ok(lineCount <= 900, `${rel} exceeds 900 lines (${lineCount})`);
      if (rel.endsWith('.ts') || rel.endsWith('.tsx')) {
        assert.ok(!/\b:\s*any\b|\bas\s+any\b/.test(text), `${rel} contains explicit any`);
        assert.ok(!/@ts-ignore/.test(text), `${rel} contains @ts-ignore`);
      }
    }
  }
});
