/** @file Loopback links in proposals open from other devices, and the waiting-item badge counts what the inbox lists. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { badgeTitle, countWaitingItems } from '../src/state/attention-badge.ts';
import { reachableUrl } from '../src/shared-ui/reachable-url.ts';
import type { WorkspaceSnapshot } from '../shared/domain/platform.ts';

describe('reachableUrl', () => {
  it('points loopback links at the host the page was opened from', () => {
    assert.equal(reachableUrl('http://127.0.0.1:4900/abc/', '192.168.1.20'), 'http://192.168.1.20:4900/abc/');
    assert.equal(reachableUrl('http://localhost:4900/latest/', 'kn.test'), 'http://kn.test:4900/latest/');
  });
  it('leaves links alone on the host itself and for other hosts', () => {
    assert.equal(reachableUrl('http://127.0.0.1:4900/abc/', '127.0.0.1'), 'http://127.0.0.1:4900/abc/');
    assert.equal(reachableUrl('http://192.168.1.20:4900/abc/', '10.0.0.2'), 'http://192.168.1.20:4900/abc/');
    assert.equal(reachableUrl('#heading', '10.0.0.2'), '#heading');
  });
});

describe('countWaitingItems', () => {
  const ws = {
    projects: [
      { id: 'p1', lifecycle: 'active' },
      { id: 'p2', lifecycle: 'archived' },
    ],
    nodes: [
      { id: 'n1', projectId: 'p1', lifecycle: 'active' },
      { id: 'n2', projectId: 'p1', lifecycle: 'archived' },
      { id: 'n3', projectId: 'p2', lifecycle: 'active' },
    ],
    proposals: [
      { nodeId: 'n1', versions: [{ state: 'changes' }, { state: 'pending' }] },
      { nodeId: 'n1', versions: [{ state: 'pending' }, { state: 'approved' }] },
      { nodeId: 'n2', versions: [{ state: 'pending' }] },
      { nodeId: 'n3', versions: [{ state: 'pending' }] },
    ],
    progressLogs: [
      { nodeId: 'n1', kind: 'blocker', resolvedAt: null },
      { nodeId: 'n1', kind: 'blocker', resolvedAt: '2026-12-04T00:00:00Z' },
      { nodeId: 'n1', kind: 'status', resolvedAt: null },
    ],
  } as unknown as WorkspaceSnapshot;

  it('counts pending latest versions and open blockers on active nodes of active projects', () => {
    assert.equal(countWaitingItems(ws), 2);
    assert.equal(countWaitingItems(null), 0);
  });
  it('puts the count in the title', () => {
    assert.equal(badgeTitle(0), 'KumaNode');
    assert.equal(badgeTitle(3), '(3) KumaNode');
    assert.equal(badgeTitle(120), '(99+) KumaNode');
  });
});
