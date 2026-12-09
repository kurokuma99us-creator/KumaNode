/**
 * @file `kn demo publish <dir>` (rejecting root-absolute HTML paths and uploading only missing SHA-256 blobs)
 * and `kn demo list`.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import type { DemoManifestFile, DemoPublish } from '../../shared/domain/demo.ts';
import { getFlag, hasFlag, type ParsedArgs } from '../args.ts';
import type { KnClient } from '../client.ts';
import { CliError, EXIT_ERROR } from '../config.ts';
import { shareHost } from '../share-host.ts';
import { findBuildProjectRoot, isWorkingTreeDirty, type LocalGitInspection, toClientGitContext } from '../git-env.ts';

const ROOT_ABSOLUTE_ATTR_RE = /\b(?:src|href)\s*=\s*["'](\/(?!\/)[^"']*)["']/gi;

/** Scans entry HTML and returns any root-absolute `src="/..."` or `href="/..."` paths. */
export function findRootAbsoluteHtmlRefs(html: string): string[] {
  const found: string[] = [];
  let match: RegExpExecArray | null = ROOT_ABSOLUTE_ATTR_RE.exec(html);
  while (match !== null) {
    if (match[1]) found.push(match[1]);
    match = ROOT_ABSOLUTE_ATTR_RE.exec(html);
  }
  ROOT_ABSOLUTE_ATTR_RE.lastIndex = 0;
  return found;
}

type ScannedFile = DemoManifestFile & { absPath: string };

function walkPublishDir(rootDir: string, relPrefix = ''): ScannedFile[] {
  const results: ScannedFile[] = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const absPath = join(rootDir, entry.name);
    const relPath = relPrefix ? posix.join(relPrefix, entry.name) : entry.name;
    if (entry.isDirectory()) {
      results.push(...walkPublishDir(absPath, relPath));
    } else if (entry.isFile()) {
      const buf = readFileSync(absPath);
      const sha256 = createHash('sha256').update(buf).digest('hex');
      results.push({ path: relPath, sha256, size: buf.length, absPath });
    }
  }
  return results;
}

/** Handles `kn demo publish <dir>` and `kn demo list`. */
export async function runDemoCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: KnClient,
  gitInfo: LocalGitInspection,
): Promise<void> {
  const jsonMode = hasFlag(parsed, 'json');
  const { project } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);

  if (sub === 'list') {
    const res = await client.requestJson<{ projectId: string; demoPort: number; publishes: DemoPublish[] }>(
      'GET',
      `/api/projects/${project.id}/demos`,
    );
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return;
    }
    const baseHost = shareHost(client.baseUrl);
    const lines = [`# Demo 發佈清單（埠號 ${res.demoPort}，共 ${res.publishes.length} 筆）`];
    for (const item of res.publishes) {
      const dirtyTag = item.dirty ? ' [dirty]' : '';
      const label = item.label ? ` · ${item.label}` : '';
      lines.push(
        `- \`${item.id}\`${label} | ${item.branch || '-'} @ ${item.commit ? item.commit.slice(0, 7) : '-'}${dirtyTag} | ${item.fileCount} 檔 | http://${baseHost}:${res.demoPort}/${item.id}/`,
      );
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }

  if (sub === 'publish') {
    const dirArg = parsed.positionals[2];
    if (!dirArg) throw new CliError(EXIT_ERROR, '請指定要發佈的建置目錄：kn demo publish <dir>');
    const absDir = resolve(dirArg);
    if (!existsSync(absDir) || !statSync(absDir).isDirectory()) {
      throw new CliError(EXIT_ERROR, `找不到目錄：${dirArg}`);
    }

    const entry = (getFlag(parsed, 'entry') ?? 'index.html').replace(/\\/g, '/').replace(/^\/+/, '');
    const scanned = walkPublishDir(absDir);
    if (scanned.length === 0) {
      throw new CliError(EXIT_ERROR, `目錄中沒有可發佈的檔案：${dirArg}`);
    }
    const entryFile = scanned.find(f => f.path === entry);
    if (!entryFile) {
      throw new CliError(EXIT_ERROR, `找不到入口檔 ${entry}（於 ${absDir}）`);
    }

    const entryHtml = readFileSync(entryFile.absPath, 'utf8');
    const badRefs = findRootAbsoluteHtmlRefs(entryHtml);
    if (badRefs.length > 0) {
      throw new CliError(
        EXIT_ERROR,
        `入口檔 ${entry} 包含根絕對路徑資源（例如 ${badRefs.slice(0, 3).join(', ')}），在子路徑試玩時會 404。請將建置工具的 base 設為相對路徑（例如 Vite 設定 base: './'）並重新建置後再發佈。`,
      );
    }

    // Only uncommitted changes inside the game project folder (the one holding package.json) make a build dirty;
    // design or art files elsewhere in the checkout don't change what was built.
    const buildRoot = gitInfo.inRepo ? findBuildProjectRoot(absDir, gitInfo.toplevel) : undefined;
    const dirty = hasFlag(parsed, 'dirty') || (gitInfo.inRepo ? isWorkingTreeDirty(gitInfo.cwd, buildRoot) : false);
    const prepare = await client.requestJson<{
      prepareId: string;
      missingHashes: string[];
      totalFiles: number;
      totalBytes: number;
    }>('POST', `/api/projects/${project.id}/demos/prepare`, {
      nodeRef: getFlag(parsed, 'node'),
      label: getFlag(parsed, 'label'),
      commit: getFlag(parsed, 'commit') ?? gitInfo.head ?? '',
      branch: getFlag(parsed, 'branch') ?? gitInfo.branch ?? '',
      dirty,
      entry,
      files: scanned.map(({ path, sha256, size }) => ({ path, sha256, size })),
      author: getFlag(parsed, 'author'),
      git: toClientGitContext(gitInfo),
    });

    const byHash = new Map<string, ScannedFile>();
    for (const file of scanned) {
      if (!byHash.has(file.sha256)) byHash.set(file.sha256, file);
    }

    for (const sha of prepare.missingHashes) {
      const file = byHash.get(sha);
      if (!file) continue;
      await client.uploadDemoBlob(sha, readFileSync(file.absPath));
    }

    const finalized = await client.requestJson<{ publish: DemoPublish; demoPort: number }>(
      'POST',
      `/api/projects/${project.id}/demos/finalize`,
      { prepareId: prepare.prepareId },
    );

    const baseHost = shareHost(client.baseUrl);
    const playUrl = `http://${baseHost}:${finalized.demoPort}/${finalized.publish.id}/`;
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ ...finalized, uploadedBlobs: prepare.missingHashes.length, playUrl }, null, 2)}\n`,
      );
      return;
    }
    const lines = [
      `# Demo 已發佈：\`${finalized.publish.id}\``,
      `- 試玩網址：${playUrl}`,
      `- 檔案數：${finalized.publish.fileCount}（本次新上傳 ${prepare.missingHashes.length} 個檔案，其餘已去重略過）`,
      `- 分支 / Commit：${finalized.publish.branch || '-'} @ ${finalized.publish.commit ? finalized.publish.commit.slice(0, 7) : '-'}${finalized.publish.dirty ? ' [dirty]' : ''}`,
      `- 交付時可附上：\`--demo ${finalized.publish.id}\``,
    ];
    if (buildRoot && gitInfo.toplevel) {
      const scope = relative(gitInfo.toplevel, buildRoot).replace(/\\/g, '/');
      lines.push(`- 是否乾淨只看 \`${scope}/\` 內的未提交改動（其他目錄不影響這份建置）`);
    }
    const integration = project.integrationBranch || 'main';
    if (finalized.publish.branch === integration && !finalized.publish.dirty) {
      lines.push(`- 主幹最新版固定網址（已指向這份）：http://${baseHost}:${finalized.demoPort}/latest/`);
    } else {
      lines.push(`- 這份不是 ${integration} 的乾淨建置，不會出現在固定網址 /latest/。`);
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }

  throw new CliError(EXIT_ERROR, '請指定子指令：kn demo publish <dir> 或 kn demo list');
}
