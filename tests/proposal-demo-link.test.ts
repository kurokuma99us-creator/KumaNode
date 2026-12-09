/**
 * @file A proposal that names a Demo only in its text still gets linked to it, so KN shows the in-page Demo
 * buttons even when the agent forgot `--demo`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startServer } from '../server/index.ts';

test('a Demo id mentioned in a review links the review to that Demo', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-demo-link-'));
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });
  try {
    const base = running.url;
    const post = async (path: string, body: unknown) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const { project } = (await (await post('/api/projects', { title: 'Demo 連結', demoPort: 4953 })).json()) as {
      project: { id: string };
    };

    const html = Buffer.from('<!doctype html><p>hi</p>');
    const sha256 = createHash('sha256').update(html).digest('hex');
    const prepared = (await (
      await post(`/api/projects/${project.id}/demos/prepare`, {
        files: [{ path: 'index.html', sha256, size: html.length }],
      })
    ).json()) as { prepareId: string; missingHashes: string[] };
    for (const hash of prepared.missingHashes) {
      await fetch(`${base}/api/demos/blobs/${hash}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: html,
      });
    }
    const finalized = await post(`/api/projects/${project.id}/demos/finalize`, { prepareId: prepared.prepareId });
    assert.equal(finalized.status, 201, await finalized.clone().text());
    const { publish } = (await finalized.json()) as { publish: { id: string } };

    const submit = async (summary: string) => {
      const res = await post(`/api/projects/${project.id}/nodes/N-0/proposals`, { kind: 'review', summary });
      assert.equal(res.status, 201, await res.clone().text());
      return ((await res.json()) as { version: { demoPublishId?: string } }).version;
    };

    const linked = await submit(`請在手機看 Demo ${publish.id} 後點選`);
    assert.equal(linked.demoPublishId, publish.id);

    // Ids of other things (or unknown Demos) are ignored; a full UUID never matches.
    const unrelated = await submit('提案 0499dd8d-9d52-4a5d-b252-b2a7ace64fb4 與 deadbeef-123 都不是 Demo');
    assert.equal(unrelated.demoPublishId, undefined);
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
