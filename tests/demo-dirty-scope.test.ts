/**
 * @file `kn demo publish` judges "clean" only inside the game project folder, so uncommitted design or art files
 * elsewhere in the checkout don't keep a main build off /latest/.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { findBuildProjectRoot, isWorkingTreeDirty } from '../cli/git-env.ts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });

test('build dirty check is scoped to the game folder holding package.json', () => {
  const repo = mkdtempSync(join(tmpdir(), 'kn-dirty-'));
  try {
    const game = join(repo, 'Game');
    mkdirSync(join(game, 'dist'), { recursive: true });
    mkdirSync(join(repo, 'tasks'));
    writeFileSync(join(game, 'package.json'), '{}');
    writeFileSync(join(game, 'main.ts'), 'export {};\n');
    writeFileSync(join(repo, 'tasks', 'notes.md'), 'a\n');
    git(repo, 'init', '-q');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');

    const root = findBuildProjectRoot(join(game, 'dist'), repo);
    assert.equal(root, game);
    assert.equal(findBuildProjectRoot(join(repo, 'dist'), repo), undefined, 'build at repo root checks the whole repo');
    assert.equal(findBuildProjectRoot(`${repo}x`, repo), undefined, 'sibling folder with same prefix is outside');

    // Untracked and modified files outside the game folder: whole repo is dirty, the build is not.
    writeFileSync(join(repo, 'tasks', 'notes.md'), 'b\n');
    writeFileSync(join(repo, 'tasks', 'new.md'), 'c\n');
    assert.equal(isWorkingTreeDirty(repo), true);
    assert.equal(isWorkingTreeDirty(repo, root), false);
    assert.equal(isWorkingTreeDirty(game, root), false);

    // A change inside the game folder still marks the build dirty.
    writeFileSync(join(game, 'main.ts'), 'export const x = 1;\n');
    assert.equal(isWorkingTreeDirty(repo, root), true);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
