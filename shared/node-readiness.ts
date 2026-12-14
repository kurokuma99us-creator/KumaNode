/**
 * @file Pure dependency overview for a node: what it waits for, what waits for it, and whether a not-yet-started
 * node is ready to hand to an executor. Shared by the sidebar tree marks and the node page.
 */
import type { KumaNode } from './domain/node.ts';

/** `ready`: every prerequisite is done. `waiting`: some prerequisite (its own or an ancestor's) is still open. */
export type DispatchReadiness = 'ready' | 'waiting';

export const dispatchReadinessNames: Record<DispatchReadiness, string> = {
  ready: '可派發',
  waiting: '不建議派發',
};

export type NodeDependencyOverview = {
  /** Direct prerequisites that still exist, in declared order (recycled ones omitted). */
  dependencies: KumaNode[];
  /** Direct prerequisites not finished yet. */
  blocking: KumaNode[];
  /** Unfinished prerequisites declared on ancestors, nearest ancestor first. */
  inherited: { ancestor: KumaNode; blocking: KumaNode[] }[];
  /** Active nodes that list this node as a prerequisite. */
  dependents: KumaNode[];
  /** Only set for active, non-root nodes still in `todo`; started or finished nodes have nothing to decide. */
  readiness: DispatchReadiness | null;
};

/** An archived or recycled prerequisite will never be delivered, so it does not hold anything back. */
function holdsBack(dep: KumaNode): boolean {
  return dep.lifecycle === 'active' && dep.status !== 'done';
}

function blockingOf(node: KumaNode, byId: Map<string, KumaNode>): KumaNode[] {
  const list: KumaNode[] = [];
  for (const id of node.dependencies) {
    const dep = byId.get(id);
    if (dep && holdsBack(dep)) list.push(dep);
  }
  return list;
}

function awaitsDecision(node: KumaNode): boolean {
  return node.parentId !== null && node.lifecycle === 'active' && node.status === 'todo';
}

function byShortCode(a: KumaNode, b: KumaNode): number {
  return a.shortCode.localeCompare(b.shortCode, undefined, { numeric: true });
}

/** Readiness of every `todo` node in one pass; nodes that are started, finished, root or inactive are absent. */
export function buildDispatchReadiness(nodes: KumaNode[]): Map<string, DispatchReadiness> {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const heldMemo = new Map<string, boolean>();
  const isHeld = (node: KumaNode): boolean => {
    const known = heldMemo.get(node.id);
    if (known !== undefined) return known;
    heldMemo.set(node.id, false); // guards against a malformed parent loop
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    const held = blockingOf(node, byId).length > 0 || (parent ? isHeld(parent) : false);
    heldMemo.set(node.id, held);
    return held;
  };
  const result = new Map<string, DispatchReadiness>();
  for (const node of nodes) {
    if (awaitsDecision(node)) result.set(node.id, isHeld(node) ? 'waiting' : 'ready');
  }
  return result;
}

/** Everything the node page shows about one node's dependencies. `nodes` is the whole project. */
export function describeNodeDependencies(node: KumaNode, nodes: KumaNode[]): NodeDependencyOverview {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const dependencies = node.dependencies
    .map(id => byId.get(id))
    .filter((d): d is KumaNode => !!d && d.lifecycle !== 'recycled');
  const blocking = blockingOf(node, byId);

  const inherited: NodeDependencyOverview['inherited'] = [];
  const seen = new Set<string>([node.id]);
  let cursor = node.parentId ? byId.get(node.parentId) : undefined;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const ancestorBlocking = blockingOf(cursor, byId);
    if (ancestorBlocking.length > 0) inherited.push({ ancestor: cursor, blocking: ancestorBlocking });
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }

  const dependents = nodes.filter(n => n.lifecycle === 'active' && n.dependencies.includes(node.id)).sort(byShortCode);

  const readiness: DispatchReadiness | null = awaitsDecision(node)
    ? blocking.length > 0 || inherited.length > 0
      ? 'waiting'
      : 'ready'
    : null;

  return { dependencies, blocking, inherited, dependents, readiness };
}

/** One-line reason for a tree mark tooltip, e.g. 「不建議派發：等待 N-3、N-5 完成」. */
export function formatReadinessHint(overview: NodeDependencyOverview): string {
  if (overview.readiness === 'ready') {
    return overview.dependencies.length > 0 ? '可派發：前置依賴都已完成' : '可派發：沒有前置依賴';
  }
  if (overview.readiness === 'waiting') {
    const codes = [...overview.blocking, ...overview.inherited.flatMap(i => i.blocking)].map(d => d.shortCode);
    return `不建議派發：等待 ${[...new Set(codes)].join('、')} 完成`;
  }
  return '';
}
