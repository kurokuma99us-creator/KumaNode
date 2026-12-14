/**
 * @file Persistent per-project three-way sync baseline and auto-import status stored in `settings`.
 * Enables conflict detection without false positives across consecutive commits on `main` even before
 * `kn rules apply` refreshes `rules/.kn-manifest.json`.
 */
import type {
  ProjectRuleBaseSnapshot,
  ProjectRuleSyncMeta,
  ProjectRulesSyncInfo,
  RulesAutoImportConflict,
  RulesAutoImportRecord,
} from '../../shared/domain/rules.ts';
import type { Repositories } from '../db/index.ts';

/** Persisted per-project rules auto-import & three-way comparison state in SQLite `settings`. */
export type PersistedProjectRulesSyncState = {
  lastCheckedCommit: string | null;
  lastCheckedProjectRevision: string | null;
  lastAutoImport: RulesAutoImportRecord | null;
  lastConflict: RulesAutoImportConflict | null;
  syncedFiles: Record<string, ProjectRuleSyncMeta>;
  webEditBases: Record<string, ProjectRuleBaseSnapshot>;
};

/** Settings key for a project's rules sync state (also cleaned up on project deletion). */
export const projectRulesSyncKey = (projectId: string) => `rules:sync:project:${projectId}`;

export function emptyProjectRulesSyncState(): PersistedProjectRulesSyncState {
  return {
    lastCheckedCommit: null,
    lastCheckedProjectRevision: null,
    lastAutoImport: null,
    lastConflict: null,
    syncedFiles: {},
    webEditBases: {},
  };
}

function isStringOrNull(val: unknown): val is string | null {
  return val === null || typeof val === 'string';
}

function sanitizeSyncMetaMap(raw: unknown): Record<string, ProjectRuleSyncMeta> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, ProjectRuleSyncMeta> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const item = value as { manifestHash?: unknown; syncedHash?: unknown };
    if (isStringOrNull(item.manifestHash) && isStringOrNull(item.syncedHash)) {
      out[key] = { manifestHash: item.manifestHash, syncedHash: item.syncedHash };
    }
  }
  return out;
}

function sanitizeBaseSnapshotMap(raw: unknown): Record<string, ProjectRuleBaseSnapshot> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, ProjectRuleBaseSnapshot> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const item = value as { baseHash?: unknown; baseContent?: unknown };
    if (isStringOrNull(item.baseHash) && isStringOrNull(item.baseContent)) {
      out[key] = { baseHash: item.baseHash, baseContent: item.baseContent };
    }
  }
  return out;
}

function sanitizeAutoImportRecord(raw: unknown): RulesAutoImportRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<RulesAutoImportRecord>;
  if (
    typeof item.commit !== 'string' ||
    typeof item.shortSha !== 'string' ||
    typeof item.subject !== 'string' ||
    typeof item.importedAt !== 'string' ||
    !Array.isArray(item.files)
  ) {
    return null;
  }
  return {
    commit: item.commit,
    shortSha: item.shortSha,
    subject: item.subject,
    importedAt: item.importedAt,
    files: item.files.filter((f): f is string => typeof f === 'string'),
  };
}

function sanitizeAutoImportConflict(raw: unknown): RulesAutoImportConflict | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<RulesAutoImportConflict>;
  if (
    typeof item.commit !== 'string' ||
    typeof item.shortSha !== 'string' ||
    typeof item.subject !== 'string' ||
    typeof item.detectedAt !== 'string' ||
    !Array.isArray(item.files)
  ) {
    return null;
  }
  const files = item.files.filter(
    f =>
      Boolean(f) &&
      typeof f.path === 'string' &&
      typeof f.reason === 'string' &&
      typeof f.knChange === 'string' &&
      typeof f.repoChange === 'string',
  );
  if (files.length === 0) return null;
  return {
    commit: item.commit,
    shortSha: item.shortSha,
    subject: item.subject,
    detectedAt: item.detectedAt,
    files,
  };
}

/** Loads persisted sync state for a project, returning a clean default when absent or malformed. */
export function loadProjectRulesSyncState(repos: Repositories, projectId: string): PersistedProjectRulesSyncState {
  const raw = repos.meta.getSetting(projectRulesSyncKey(projectId));
  if (!raw) return emptyProjectRulesSyncState();
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedProjectRulesSyncState>;
    return {
      lastCheckedCommit: typeof parsed.lastCheckedCommit === 'string' ? parsed.lastCheckedCommit : null,
      lastCheckedProjectRevision:
        typeof parsed.lastCheckedProjectRevision === 'string' ? parsed.lastCheckedProjectRevision : null,
      lastAutoImport: sanitizeAutoImportRecord(parsed.lastAutoImport),
      lastConflict: sanitizeAutoImportConflict(parsed.lastConflict),
      syncedFiles: sanitizeSyncMetaMap(parsed.syncedFiles),
      webEditBases: sanitizeBaseSnapshotMap(parsed.webEditBases),
    };
  } catch {
    return emptyProjectRulesSyncState();
  }
}

/** Saves a project's rules sync state to SQLite `settings`. */
export function saveProjectRulesSyncState(
  repos: Repositories,
  projectId: string,
  state: PersistedProjectRulesSyncState,
): void {
  repos.meta.setSetting(projectRulesSyncKey(projectId), JSON.stringify(state));
}

/** Converts persisted sync state into the public shape attached to `MergedRulesPayload`. */
export function toPublicProjectRulesSync(state: PersistedProjectRulesSyncState): ProjectRulesSyncInfo {
  return {
    syncedFiles: { ...state.syncedFiles },
    baseSnapshots: { ...state.webEditBases },
    lastAutoImport: state.lastAutoImport,
    lastConflict: state.lastConflict,
  };
}

/**
 * Records the pre-edit content snapshot when KN web UI modifies, creates, or deletes a project rule file.
 * Keeps the original baseline across consecutive web edits until the file returns to baseline or syncs with repo.
 */
export function trackWebEditBase(
  state: PersistedProjectRulesSyncState,
  path: string,
  oldContent: string | null,
  oldHash: string | null,
  newHash: string | null,
): void {
  if (oldHash === newHash) return;
  const existing = state.webEditBases[path];
  if (!existing) {
    state.webEditBases[path] = { baseHash: oldHash, baseContent: oldContent };
    return;
  }
  if (existing.baseHash === newHash) {
    delete state.webEditBases[path];
  }
}

/** Updates or prunes `syncedFiles` and clears `webEditBases` when repo and KN agree on a file's hash. */
export function recordFileSynced(
  state: PersistedProjectRulesSyncState,
  path: string,
  manifestHash: string | null,
  syncedHash: string | null,
): void {
  delete state.webEditBases[path];
  if (manifestHash === syncedHash) {
    delete state.syncedFiles[path];
  } else {
    state.syncedFiles[path] = { manifestHash, syncedHash };
  }
}
