/**
 * @file Composition root wiring repositories and all KumaNode domain services.
 */
import type { WorkspaceSnapshot } from '../../shared/domain/platform.ts';
import type { Repositories } from '../db/index.ts';
import { openRepositories } from '../db/index.ts';
import { AssetService } from '../domain/asset-service.ts';
import { AuditService } from '../domain/audit-service.ts';
import { AuthService } from '../domain/auth-service.ts';
import { defaultCliBundlePath, defaultRemoteClientPath } from '../domain/cli-install.ts';
import { BackupService } from '../domain/backup-service.ts';
import { DemoService } from '../domain/demo-service.ts';
import { GitReaderService } from '../domain/git-reader.ts';
import { NetworkService } from '../domain/network-service.ts';
import { ProjectNodeService } from '../domain/project-node-service.ts';
import { ProposalService } from '../domain/proposal-service.ts';
import { ToolService } from '../domain/tool-service.ts';
import { log } from '../infra/log.ts';
import { RulesAutoImportService } from '../rules/rules-auto-import.ts';
import { RulesService } from '../rules/rules-service.ts';

/** All runtime services exposed to Express routers and server lifecycle hooks. */
export type Services = {
  repos: Repositories;
  auth: AuthService;
  audit: AuditService;
  network: NetworkService;
  backup: BackupService;
  nodes: ProjectNodeService;
  proposals: ProposalService;
  assets: AssetService;
  demos: DemoService;
  git: GitReaderService;
  rules: RulesService;
  rulesAutoImport: RulesAutoImportService;
  tools: ToolService;
  getPort: () => number;
  /** Absolute path of the bundled `kn` CLI served to other machines (`dist-cli/kn.mjs` by default). */
  cliBundlePath: string;
  /** Absolute path of the Windows remote workbench exe (`dist-remote/KumaNodeRemote.exe` by default). */
  remoteClientPath: string;
  buildWorkspaceSnapshot: (includeDataDirectory: boolean) => WorkspaceSnapshot;
  close: () => Promise<void>;
};

/** Constructs the complete KumaNode service graph for production or test execution. */
export function createServices(options: {
  dataDirectory: string;
  dbPath?: string;
  getPort: () => number;
  enableDemoListeners?: boolean;
  enableBackupScheduler?: boolean;
  enableRulesAutoImport?: boolean;
  rulesAutoImportIntervalMs?: number;
  cliBundlePath?: string;
  remoteClientPath?: string;
}): Services {
  const repos = openRepositories({ dataDirectory: options.dataDirectory, dbPath: options.dbPath });
  // Repair group statuses that predate automatic rollup (e.g. a 待辦 milestone whose task is already done).
  repos.db.transaction(() => repos.nodes.rollupAllGroupStatuses());
  const auth = new AuthService(repos);
  const prunedLoopbackTokens = auth.pruneIdleLoopbackTokens();
  if (prunedLoopbackTokens > 0) {
    log.info('services.auth', 'pruned idle loopback browser tokens', { count: prunedLoopbackTokens });
  }
  const audit = new AuditService(repos);
  const network = new NetworkService(repos);
  const backup = new BackupService(repos);
  const demos = new DemoService({
    repos,
    auth,
    network,
    audit,
    enableListeners: options.enableDemoListeners ?? true,
    getAppPort: options.getPort,
  });
  const git = new GitReaderService(repos);
  const rules = new RulesService(repos);
  const rulesAutoImport = new RulesAutoImportService({
    repos,
    rules,
    audit,
    intervalMs: options.rulesAutoImportIntervalMs,
  });
  const nodes = new ProjectNodeService({
    repos,
    audit,
    getDemoPortStart: () => network.getConfig().demoPortStart,
    onProjectChanged: project => {
      demos.syncProjectServer(project).catch(log.degraded('services.demoSync', { projectId: project.id }));
      if (options.enableRulesAutoImport ?? true) {
        rulesAutoImport
          .syncProject(project.id)
          .catch(log.degraded('services.rulesAutoImport', { projectId: project.id }));
      }
    },
    onProjectDeleted: projectId => {
      demos.stopProjectServer(projectId).catch(log.degraded('services.demoStop', { projectId }));
    },
  });
  const proposals = new ProposalService({ repos, nodes, audit });
  const assets = new AssetService({ repos, audit });
  const tools = new ToolService(repos);

  if (options.enableBackupScheduler ?? true) {
    backup.startScheduler();
  }
  if (options.enableRulesAutoImport ?? true) {
    rulesAutoImport.start();
  }

  const buildWorkspaceSnapshot = (includeDataDirectory: boolean): WorkspaceSnapshot => ({
    version: repos.bus.workspaceVersion,
    dataDirectory: includeDataDirectory ? repos.db.dataDirectory : '',
    projects: repos.nodes.listProjects(),
    nodes: repos.nodes.listAllNodes(),
    proposals: repos.writebacks.listAllProposals(),
    progressLogs: repos.writebacks.listAllProgress(),
    sessions: repos.writebacks.listAllSessions(),
    demoPublishes: repos.writebacks.listAllDemos(),
    demoPorts: demos.listPortRuntimes(),
    members: auth.listMembers(),
    backup: backup.getStatus(),
  });

  const close = async () => {
    backup.stopScheduler();
    await rulesAutoImport.stop();
    await demos.closeAll();
    await tools.closeAll();
    repos.db.close();
  };

  return {
    repos,
    auth,
    audit,
    network,
    backup,
    nodes,
    proposals,
    assets,
    demos,
    git,
    rules,
    rulesAutoImport,
    tools,
    getPort: options.getPort,
    cliBundlePath: options.cliBundlePath ?? defaultCliBundlePath(),
    remoteClientPath: options.remoteClientPath ?? defaultRemoteClientPath(),
    buildWorkspaceSnapshot,
    close,
  };
}
