/**
 * @file Platform settings, backup state, network endpoints, SSE workspace patches and full client workspace snapshot.
 */
import type { Member, PublicAccessToken } from './auth.ts';
import type { DemoPortRuntime, DemoPublish } from './demo.ts';
import type { KumaNode, NodeSession, Project } from './node.ts';
import type { AuditLogEntry, NodeProposal, NodeProgress } from './writeback.ts';

/** Scheduled backup configuration persisted in server settings. */
export type BackupConfig = {
  directory: string;
  intervalHours: number;
  retentionCount: number;
  includeDemos: boolean;
};

/** Outcome record of the latest backup attempt. */
export type BackupStatus = {
  config: BackupConfig;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastBackupPath: string | null;
  warning: string | null;
};

/** Network listener and allowed-host configuration persisted in server settings. */
export type NetworkConfig = {
  remoteEnabled: boolean;
  allowedHosts: string[];
  demoPortStart: number;
};

/** One network URL through which other devices can reach KumaNode. */
export type ReachableEndpoint = {
  url: string;
  host: string;
  kind: 'local' | 'lan' | 'vpn' | 'custom';
};

/** Aggregated system settings snapshot shown on the Settings page. */
export type SystemSettingsSnapshot = {
  port: number;
  hostname: string;
  dataDirectory: string;
  network: NetworkConfig;
  endpoints: ReachableEndpoint[];
  backup: BackupStatus;
  members: Member[];
  tokens: PublicAccessToken[];
  /** Whether this server can hand out the `kn` CLI (`/api/cli/*`); false until `npm run build:cli` has run. */
  cliAvailable: boolean;
  /** Whether `/api/cli/KumaNodeRemote.exe` is available; false until `npm run build:remote` has run. */
  remoteClientAvailable: boolean;
};

/** A downloadable file the server can hand out, with its SHA-256 so clients can detect updates. */
export type CliManifestFile = { available: true; sha256: string; bytes: number } | { available: false };

/** `GET /api/cli/manifest`: public description of the `kn` bundle and the Windows remote workbench. */
export type CliManifest = {
  minNodeMajor: number;
  kn: CliManifestFile;
  remoteClient: CliManifestFile;
};

/** Incremental SSE workspace patch pushed to connected web clients. */
export type WorkspacePatch =
  | { version: number; kind: 'sync' }
  | { version: number; kind: 'project'; project: Project }
  | { version: number; kind: 'project-delete'; projectId: string }
  | { version: number; kind: 'node'; node: KumaNode }
  | { version: number; kind: 'node-delete'; projectId: string; nodeId: string }
  | { version: number; kind: 'proposal'; proposal: NodeProposal }
  | { version: number; kind: 'progress'; progress: NodeProgress }
  | { version: number; kind: 'session'; session: NodeSession }
  | { version: number; kind: 'demo'; publish: DemoPublish }
  | { version: number; kind: 'demo-delete'; projectId: string; publishId: string }
  | { version: number; kind: 'demo-port'; runtime: DemoPortRuntime }
  | { version: number; kind: 'audit'; entry: AuditLogEntry }
  | { version: number; kind: 'backup'; backup: BackupStatus }
  | { version: number; kind: 'rules'; projectId: string };

/** Full workspace snapshot fetched on web app startup or SSE `sync`. */
export type WorkspaceSnapshot = {
  version: number;
  dataDirectory: string;
  projects: Project[];
  nodes: KumaNode[];
  proposals: NodeProposal[];
  progressLogs: NodeProgress[];
  sessions: NodeSession[];
  demoPublishes: DemoPublish[];
  demoPorts: DemoPortRuntime[];
  members: Member[];
  backup: BackupStatus;
};
