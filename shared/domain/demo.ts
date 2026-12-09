/**
 * @file Content-addressed H5 game Demo publish, manifest and per-project Demo server status types.
 */

/** One file in a published Demo snapshot manifest. */
export type DemoManifestFile = {
  path: string;
  sha256: string;
  size: number;
};

/** One published H5 game snapshot stored in the KN server data directory. */
export type DemoPublish = {
  id: string;
  projectId: string;
  nodeId?: string;
  label?: string;
  commit: string;
  branch: string;
  dirty: boolean;
  entry: string;
  fileCount: number;
  bytes: number;
  memberId: string;
  createdAt: string;
};

/** Runtime listening state of a project's dedicated Demo HTTP port. */
export type DemoPortRuntime = {
  projectId: string;
  port: number;
  running: boolean;
  /** True when a member manually stopped this listener (kept stopped until manually started or server restart). */
  stopped?: boolean;
  error?: string;
};

/** Per-project Demo summary for the global Demo Gallery and project Demo view. */
export type ProjectDemoSummary = {
  projectId: string;
  projectTitle: string;
  demoPort: number;
  portRunning: boolean;
  portStopped?: boolean;
  portError?: string;
  latestPublish?: DemoPublish;
  latestIntegrationCommit?: string;
  stale: boolean;
  publishCount: number;
};
