/**
 * @file `kn rules status`, `kn rules diff`, and `kn rules apply [--dry-run] [--force]`.
 * Synchronizes the full multi-file merged rule tree (`AGENTS.md`, `CLAUDE.md`, `rules/common/**`,
 * `rules/project/**`, `.agents/skills/**`, `rules/.kn-manifest.json`) in the caller's local checkout
 * and NEVER executes any Git write commands.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createTwoFilesPatch } from 'diff';
import { projectKindNames } from '../../shared/domain/node.ts';
import type { MergedRulesPayload, RuleFileChange } from '../../shared/domain/rules.ts';
import { localRulesStateNames, ruleChangeActionNames } from '../../shared/domain/rules.ts';
import { computeLocalRulesPlan, type LocalRulesPlan, normalizeLineEndings } from '../../shared/rules-utils.ts';
import { getFlag, hasFlag, type ParsedArgs } from '../args.ts';
import type { KnClient } from '../client.ts';
import { CliError, EXIT_ERROR } from '../config.ts';
import type { LocalGitInspection } from '../git-env.ts';

function sha256Text(content: string): string {
  return createHash('sha256').update(normalizeLineEndings(content), 'utf8').digest('hex');
}

function assertSafeTargetPath(checkoutRoot: string, relPath: string): string {
  const parts = relPath.split('/');
  if (!parts.length || !parts.every(part => part && part !== '.' && part !== '..' && !/[\\:\0]/.test(part))) {
    throw new CliError(EXIT_ERROR, `不安全的規範目標路徑：${relPath}`);
  }
  let cursor = resolve(checkoutRoot);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) throw new CliError(EXIT_ERROR, `不安全的規範目標路徑：${relPath}`);
    cursor = join(cursor, part);
    const stat = lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat) return join(resolve(checkoutRoot), ...parts);
    if (stat.isSymbolicLink()) {
      throw new CliError(EXIT_ERROR, `規範目標路徑不可包含符號連結：${relPath}`);
    }
    const isLast = i === parts.length - 1;
    if (isLast ? !stat.isFile() : !stat.isDirectory()) {
      throw new CliError(EXIT_ERROR, `規範目標路徑不是一般檔案或資料夾：${relPath}`);
    }
  }
  return cursor;
}

function safeReadLocalText(checkoutRoot: string, relPath: string): string | null {
  const parts = relPath.split('/');
  if (!parts.length || !parts.every(part => part && part !== '.' && part !== '..' && !/[\\:\0]/.test(part))) {
    return null;
  }
  let cursor = resolve(checkoutRoot);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) return null;
    cursor = join(cursor, part);
    const stat = lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return null;
    const isLast = i === parts.length - 1;
    if (isLast ? !stat.isFile() : !stat.isDirectory()) return null;
  }
  return normalizeLineEndings(readFileSync(cursor, 'utf8'));
}

function pruneEmptyParentDirs(checkoutRoot: string, absFile: string): void {
  const rootResolved = resolve(checkoutRoot);
  let dir = dirname(absFile);
  while (dir !== rootResolved && dir.startsWith(rootResolved)) {
    try {
      if (readdirSync(dir).length > 0) break;
      rmdirSync(dir);
      dir = dirname(dir);
    } catch {
      break;
    }
  }
}

export type LocalRulesCheck = LocalRulesPlan & {
  checkoutRoot: string;
};

/** Inspects current checkout rule files & manifest against a server `MergedRulesPayload`. */
export function inspectLocalRules(checkoutRoot: string, merged: MergedRulesPayload): LocalRulesCheck {
  const absRoot = resolve(checkoutRoot);
  const plan = computeLocalRulesPlan({
    merged,
    readText: relPath => safeReadLocalText(absRoot, relPath),
    sha256: sha256Text,
  });
  return { checkoutRoot: absRoot, ...plan };
}

function summarizeChange(change: RuleFileChange) {
  return {
    path: change.path,
    owner: change.owner,
    action: change.action,
    conflict: change.conflict,
    ...(change.reason ? { reason: change.reason } : {}),
  };
}

/** Handles `kn rules status`, `kn rules diff`, and `kn rules apply`. */
export async function runRulesCommand(
  sub: string | undefined,
  parsed: ParsedArgs,
  client: KnClient,
  gitInfo: LocalGitInspection,
): Promise<void> {
  const jsonMode = hasFlag(parsed, 'json');
  const { project } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
  const merged = await client.requestJson<MergedRulesPayload>('GET', `/api/projects/${project.id}/rules/merged`);
  const checkoutRoot = resolve(gitInfo.toplevel ?? gitInfo.cwd);

  if (sub === 'status') {
    const check = inspectLocalRules(checkoutRoot, merged);
    const pending = check.changes.filter(c => c.action !== 'unchanged');
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify(
          {
            serverVersion: merged.version,
            kind: merged.kind,
            checkoutRoot: check.checkoutRoot,
            state: check.state,
            localVersion: check.localVersion,
            agentsBlockVersion: check.agentsBlockVersion,
            claudeHasImport: check.claudeHasImport,
            upToDate: check.upToDate,
            pendingCount: check.pendingCount,
            conflictCount: check.conflictCount,
            linkIssues: merged.linkIssues,
            changes: pending.map(summarizeChange),
          },
          null,
          2,
        )}\n`,
      );
      return;
    }

    const lines = [
      `# 專案規範狀態 (${project.id})`,
      `- 規範範本：${projectKindNames[merged.kind]} (${merged.kind})`,
      `- 檢出目錄：${checkoutRoot}`,
      `- 伺服器版本：${merged.version}（共 ${merged.files.length} 個受管檔）`,
      `- 本機版本：${check.localVersion ?? '未套用'}`,
      `- AGENTS.md 受控區塊：${check.agentsBlockVersion ?? '未安裝'}`,
      `- CLAUDE.md 引用 @AGENTS.md：${check.claudeHasImport ? '是' : '否'}`,
      `- 同步狀態：${localRulesStateNames[check.state]}${check.pendingCount > 0 ? `（待變更 ${check.pendingCount} 檔，衝突 ${check.conflictCount} 檔）` : ''}`,
    ];
    if (pending.length > 0) {
      lines.push('', '## 待變更檔案');
      for (const item of pending) {
        const flag = item.conflict ? ` [衝突：${item.reason ?? '需確認'}]` : '';
        lines.push(`- [${ruleChangeActionNames[item.action]}] ${item.path}${flag}`);
      }
      lines.push(
        '',
        check.conflictCount > 0
          ? '提示：執行 `kn rules diff` 檢視差異；確認以伺服器版本覆蓋衝突請執行 `kn rules apply --force`。'
          : '提示：執行 `kn rules apply` 即可更新本檢出規範檔案（不會自動執行 Git 提交）。',
      );
    }
    if (merged.linkIssues.length > 0) {
      lines.push('', `## 規範連結警告（${merged.linkIssues.length} 筆）`);
      for (const issue of merged.linkIssues) {
        lines.push(`- ${issue.file} → ${issue.href}（${issue.reason}）`);
      }
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }

  if (sub === 'diff') {
    const check = inspectLocalRules(checkoutRoot, merged);
    const pending = check.changes.filter(c => c.action !== 'unchanged');
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify(
          {
            serverVersion: merged.version,
            kind: merged.kind,
            checkoutRoot,
            state: check.state,
            conflictCount: check.conflictCount,
            changes: pending,
          },
          null,
          2,
        )}\n`,
      );
      return;
    }
    if (pending.length === 0) {
      process.stdout.write(`本檢出規範已是最新（${merged.version}），無差異。\n`);
      return;
    }
    const blocks: string[] = [
      `# 專案規範差異預覽 (${project.id} · ${projectKindNames[merged.kind]} · v ${merged.version})`,
      '',
    ];
    for (const change of pending) {
      const conflictTag = change.conflict ? ` · 衝突：${change.reason ?? '需確認'}` : '';
      blocks.push(`## [${ruleChangeActionNames[change.action]}] ${change.path}${conflictTag}`);
      const patch = createTwoFilesPatch(
        change.before === null ? '/dev/null' : `a/${change.path}`,
        change.after === null ? '/dev/null' : `b/${change.path}`,
        change.before ?? '',
        change.after ?? '',
      );
      blocks.push('```diff', patch.trimEnd(), '```', '');
    }
    process.stdout.write(`${blocks.join('\n')}\n`);
    return;
  }

  if (sub === 'apply') {
    const dryRun = hasFlag(parsed, 'dry-run');
    const force = hasFlag(parsed, 'force');
    const kpDir = join(checkoutRoot, '.kumaplatform');
    if (existsSync(kpDir) && !force) {
      throw new CliError(
        EXIT_ERROR,
        `偵測到此倉庫存在 .kumaplatform/（仍由舊版 KP 管理規則）。為避免雙方覆寫 AGENTS.md 與 CLAUDE.md，已中止寫入；若確認要切換由 KN 管理，請加 --force。`,
      );
    }

    const check = inspectLocalRules(checkoutRoot, merged);
    const conflicts = check.changes.filter(c => c.conflict);
    if (conflicts.length > 0 && !force && !dryRun) {
      const details = conflicts.map(c => `  - ${c.path}（${c.reason ?? '本機與伺服器規範衝突'}）`).join('\n');
      throw new CliError(
        EXIT_ERROR,
        `偵測到 ${conflicts.length} 個本機規範衝突，已中止寫入以避免覆蓋本機編輯：\n${details}\n請先執行 kn rules diff 檢視差異；確認以伺服器規範覆蓋請加 --force。`,
      );
    }

    if (!dryRun) {
      for (const change of check.changes) {
        if (change.action === 'unchanged') continue;
        const abs = assertSafeTargetPath(checkoutRoot, change.path);
        if (change.action === 'delete' || change.after === null) {
          if (existsSync(abs)) {
            unlinkSync(abs);
            pruneEmptyParentDirs(checkoutRoot, abs);
          }
        } else {
          mkdirSync(dirname(abs), { recursive: true });
          writeFileSync(abs, change.after, 'utf8');
        }
      }
    }

    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify(
          {
            version: merged.version,
            kind: merged.kind,
            dryRun,
            checkoutRoot,
            conflictCount: conflicts.length,
            changes: check.changes.map(summarizeChange),
          },
          null,
          2,
        )}\n`,
      );
      return;
    }

    const changedList = check.changes.filter(c => c.action !== 'unchanged');
    const header = dryRun ? '# 專案規範套用預覽 (--dry-run)' : '# 專案規範已套用至工作區';
    const lines = [
      header,
      `- 規範範本：${projectKindNames[merged.kind]} (${merged.kind})`,
      `- 規則版本：${merged.version}`,
      `- 目標目錄：${checkoutRoot}`,
      `- 變更摘要：共 ${check.changes.length} 檔（本次變更 ${changedList.length} 檔，未變更 ${check.changes.length - changedList.length} 檔）`,
    ];
    for (const c of changedList) {
      const flag = c.conflict ? ` [衝突${force ? '·已覆蓋' : ''}]` : '';
      lines.push(`- [${c.action}] ${c.path}${flag}`);
    }
    if (dryRun && conflicts.length > 0 && !force) {
      lines.push(
        '',
        `注意：以上包含 ${conflicts.length} 個衝突檔案，實際套用時需先執行 kn rules diff 確認並加 --force。`,
      );
    }
    if (!dryRun && changedList.length > 0) {
      lines.push('', '提示：kn 不會自動執行 git add / commit，請依平常開發流程檢視差異並提交。');
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }

  throw new CliError(
    EXIT_ERROR,
    '請指定子指令：kn rules status、kn rules diff 或 kn rules apply [--dry-run] [--force]',
  );
}
