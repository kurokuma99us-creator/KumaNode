/**
 * @file Portable project `localPath`: same-drive paths are stored relative to the KN root, resolved back to absolute
 * on read, legacy absolute values migrate on open, and moving KN with its sibling projects keeps paths valid.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import type { Project } from '../shared/domain/node.ts';
import { openRepositories } from '../server/db/index.ts';
import { realPathOrResolved, resolveStoredLocalPath, toStoredLocalPath } from '../server/infra/local-path.ts';

function makeProject(localPath: string): Project {
  const now = new Date().toISOString();
  return {
    id: 'p1',
    kind: 'general',
    localPath,
    remoteUrl: '',
    integrationBranch: 'main',
    commitUrlTemplate: '',
    demoPort: 4900,
    nextNodeSeq: 1,
    lifecycle: 'active',
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function makeWorkspace() {
  const root = realPathOrResolved(mkdtempSync(join(tmpdir(), 'kn-local-path-')));
  const knData = join(root, 'KumaNode', 'data');
  const repo = join(root, 'Proj A');
  mkdirSync(knData, { recursive: true });
  mkdirSync(repo, { recursive: true });
  return { root, knData, repo };
}

function rawLocalPath(repos: ReturnType<typeof openRepositories>): string {
  const row = repos.db.db.prepare('SELECT local_path FROM projects WHERE id = ?').get('p1') as { local_path: string };
  return row.local_path;
}

test('local-path: same-drive paths are stored relative and read back absolute', () => {
  const base = join('C:', 'Work', 'KumaNode');
  assert.equal(toStoredLocalPath('', base), '');
  assert.equal(toStoredLocalPath('../Proj', base), join('..', 'Proj'));
  assert.equal(resolveStoredLocalPath(join('..', 'Proj'), base), join('C:', 'Work', 'Proj'));
  assert.equal(resolveStoredLocalPath('', base), '');
});

test('local-path: repo stores relative form and survives moving the whole workspace', () => {
  const ws = makeWorkspace();
  const moved = `${ws.root}-moved`;
  try {
    let repos = openRepositories({ dataDirectory: ws.knData });
    const saved = repos.nodes.saveProject(makeProject(ws.repo));
    assert.equal(saved.localPath, ws.repo);
    assert.equal(rawLocalPath(repos), join('..', 'Proj A'));
    repos.db.close();

    renameSync(ws.root, moved);
    repos = openRepositories({ dataDirectory: join(moved, 'KumaNode', 'data') });
    assert.equal(repos.nodes.getProject('p1').localPath, join(moved, 'Proj A'));
    repos.db.close();
  } finally {
    rmSync(ws.root, { recursive: true, force: true });
    rmSync(moved, { recursive: true, force: true });
  }
});

test('local-path: legacy absolute values (also via a junction) migrate to the relative form on open', () => {
  const ws = makeWorkspace();
  const link = `${ws.root}-link`;
  try {
    symlinkSync(ws.root, link, 'junction');
    let repos = openRepositories({ dataDirectory: ws.knData });
    repos.nodes.saveProject(makeProject(''));
    repos.db.db.prepare('UPDATE projects SET local_path = ? WHERE id = ?').run(join(link, 'Proj A'), 'p1');
    repos.db.close();

    repos = openRepositories({ dataDirectory: join(link, 'KumaNode', 'data') });
    assert.equal(rawLocalPath(repos), join('..', 'Proj A'));
    assert.equal(relative(ws.repo, repos.nodes.getProject('p1').localPath), '');
    repos.db.close();
  } finally {
    rmSync(link, { recursive: true, force: true });
    rmSync(ws.root, { recursive: true, force: true });
  }
});
