/**
 * @file Dispatch readiness of todo nodes and the dependency overview shown on the node page.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { KumaNode } from '../shared/domain/node.ts';
import { buildDispatchReadiness, describeNodeDependencies, formatReadinessHint } from '../shared/node-readiness.ts';

function overviewOf(nodes: KumaNode[], seq: number) {
  const node = nodes.find(n => n.id === `n${seq}`);
  assert.ok(node);
  return describeNodeDependencies(node, nodes);
}

function makeNode(seq: number, patch: Partial<KumaNode> = {}): KumaNode {
  return {
    id: `n${seq}`,
    projectId: 'p',
    parentId: seq === 0 ? null : 'n0',
    shortCode: `N-${seq}`,
    title: `節點 ${seq}`,
    kind: seq === 0 ? 'project' : 'task',
    labels: [],
    executor: '',
    status: 'todo',
    details: '',
    references: [],
    dependencies: [],
    images: [],
    attachments: [],
    gitRefs: [],
    position: seq,
    lifecycle: 'active',
    revision: 1,
    createdAt: '',
    updatedAt: '',
    ...patch,
  };
}

test('todo nodes split into ready and waiting by their prerequisites', () => {
  const nodes = [
    makeNode(0),
    makeNode(1, { status: 'done' }),
    makeNode(2, { status: 'doing' }),
    makeNode(3, { dependencies: ['n1'] }),
    makeNode(4, { dependencies: ['n1', 'n2'] }),
    makeNode(5),
  ];
  const readiness = buildDispatchReadiness(nodes);
  assert.equal(readiness.get('n3'), 'ready');
  assert.equal(readiness.get('n4'), 'waiting');
  assert.equal(readiness.get('n5'), 'ready');
  // Root, started and finished nodes have nothing to decide.
  assert.equal(readiness.has('n0'), false);
  assert.equal(readiness.has('n1'), false);
  assert.equal(readiness.has('n2'), false);

  const overview = overviewOf(nodes, 4);
  assert.deepEqual(
    overview.blocking.map(d => d.shortCode),
    ['N-2'],
  );
  assert.equal(formatReadinessHint(overview), '不建議派發：等待 N-2 完成');
  assert.equal(formatReadinessHint(overviewOf(nodes, 3)), '可派發：前置依賴都已完成');
  assert.equal(formatReadinessHint(overviewOf(nodes, 5)), '可派發：沒有前置依賴');
});

test('children inherit the unfinished prerequisites of their ancestors', () => {
  const nodes = [
    makeNode(0),
    makeNode(1),
    makeNode(2, { kind: 'group', dependencies: ['n1'] }),
    makeNode(3, { parentId: 'n2' }),
    makeNode(4, { parentId: 'n3' }),
  ];
  const readiness = buildDispatchReadiness(nodes);
  assert.equal(readiness.get('n1'), 'ready');
  assert.equal(readiness.get('n2'), 'waiting');
  assert.equal(readiness.get('n3'), 'waiting');
  assert.equal(readiness.get('n4'), 'waiting');

  const overview = overviewOf(nodes, 4);
  assert.equal(overview.dependencies.length, 0);
  assert.deepEqual(
    overview.inherited.map(i => [i.ancestor.shortCode, i.blocking.map(d => d.shortCode)]),
    [['N-2', ['N-1']]],
  );
  assert.equal(overview.readiness, 'waiting');
});

test('archived, recycled and missing prerequisites do not hold a node back; dependents are listed', () => {
  const nodes = [
    makeNode(0),
    makeNode(1, { lifecycle: 'archived' }),
    makeNode(2, { lifecycle: 'recycled' }),
    makeNode(3, { dependencies: ['n1', 'n2', 'gone'] }),
    makeNode(4, { dependencies: ['n3'] }),
    makeNode(5, { dependencies: ['n3'], lifecycle: 'recycled' }),
  ];
  const overview = overviewOf(nodes, 3);
  assert.equal(overview.readiness, 'ready');
  assert.deepEqual(
    overview.dependencies.map(d => d.shortCode),
    ['N-1'],
  );
  assert.deepEqual(
    overview.dependents.map(d => d.shortCode),
    ['N-4'],
  );
  assert.equal(buildDispatchReadiness(nodes).get('n4'), 'waiting');
});
