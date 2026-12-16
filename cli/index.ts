/**
 * @file Entrypoint for the zero-dependency bundled `kn` CLI (`dist-cli/kn.mjs`).
 */
import { errorMessage } from '../shared/error-message.ts';
import type { ProposalKind } from '../shared/domain/writeback.ts';
import { formatProposalCliGuide } from '../shared/proposal-format.ts';
import { hasFlag, parseArgv } from './args.ts';
import { KnClient } from './client.ts';
import { runCoreCommand } from './commands/node-cmd.ts';
import { runDemoCommand } from './commands/demo-cmd.ts';
import { runRulesCommand } from './commands/rules-cmd.ts';
import { runWritebackCommand } from './commands/writeback-cmd.ts';
import { CliError, EXIT_ERROR, EXIT_OK } from './config.ts';
import { inspectLocalGit } from './git-env.ts';

const HELP_TEXT = `KumaNode CLI (kn)

用法：
  kn projects                                   列出所有專案
  kn status                                     檢視目前專案狀態與規則版本
  kn tree [--all] [--root <ref>]                顯示無限深度統一節點樹
  kn inbox [--all-projects]                     顯示待審批提案與未解除阻塞

  kn node start <ref> [--client <name>]         開始處理節點並取得開工簡報（角色、任務書、上層目標、前置成果）
  kn node show <ref> [--history]                檢視開工簡報；--history 顯示全部進展與已核准計畫全文
  kn node template --kind project|group|task    輸出該類型的節點說明範本（必填段落）
  kn node create --title <t> --kind group|task [--parent <ref>] --details-file <f>
                 [--label <l>]... [--executor <名稱>] [--dep <ref>]... [--force]
  kn node update <ref> [--status <s>] [--kind <k>] [--label <l>]... [--executor <名稱>] [--details-file <f>]
                 [--dep <ref>]... [--force]     --dep 整批取代前置依賴；--dep - 清空
  kn node move <ref> --parent <ref>             移動節點
  kn node archive|restore <ref>                 封存或還原節點
  kn node link-git <ref> --branch|--commit|--worktree <val>

  kn plan submit <ref> --summary "<一句話>" --file <plan.md> [--wait] [--timeout 90]
  kn review submit <ref> --summary "<一句話>" --file <review.md> [--evidence-file <f>] [--demo <id>] [--wait]
  kn deliver <ref> --summary "<一句話>" --file <delivery.md> [--verification-file <f>] [--demo <id>] [--wait]
  kn plan|review|deliver template               輸出標準 Markdown 提案範本
  kn deliver template <ref>                     交付範本的「驗收對照」逐條帶出該節點任務書的驗收項目
  kn <plan|review|deliver> --help               檢視欄位分工與撰寫指南
  kn wait <proposalId> [--timeout 90]           等待瀏覽器審批決議（逾時退出碼 3）
  kn proposal withdraw <proposalId> [--reason <r>] 撤回尚未決議的提案
  kn progress add <ref> [<text> | --file <f>] [--kind progress|status|blocker|decision|handoff]
  kn progress resolve <progressId>              解除阻塞
  kn progress supersede <progressId> --reason <r> 將過時紀錄標為作廢（開工簡報不再顯示）

  kn demo publish <dir> [--node <ref>] [--entry index.html] [--label <text>]
  kn demo list                                  列出已發佈 H5 Demo
  kn rules status | diff | apply [--dry-run] [--force] 檢查差異或寫入本檢出規範（不執行 Git 提交）

  kn login <url> --token <t> | logout           遠端連線登入／登出
  kn link [<project>]                           寫入 .git/config 綁定目前專案
  kn backup now [--dir <path>]                  立即執行伺服器備份（僅擁有者）

通用選項：--project <id|name> · --author <name> · --json · 檔案參數支援 - 讀取 stdin
`;

function resolveProposalHelpKind(token: string | undefined): ProposalKind | null {
  if (token === 'plan' || token === 'review') return token;
  if (token === 'deliver' || token === 'delivery') return 'delivery';
  return null;
}

async function main(): Promise<void> {
  const parsed = parseArgv(process.argv.slice(2));
  const cmd = parsed.positionals[0];
  const wantsHelp = hasFlag(parsed, 'help') || hasFlag(parsed, 'h');

  if (cmd === 'help') {
    const subKind = resolveProposalHelpKind(parsed.positionals[1]);
    if (subKind) {
      process.stdout.write(formatProposalCliGuide(subKind));
      return;
    }
  }

  const cmdKind = resolveProposalHelpKind(cmd);
  if (cmdKind && wantsHelp) {
    process.stdout.write(formatProposalCliGuide(cmdKind));
    return;
  }

  if (!cmd || cmd === 'help' || wantsHelp) {
    process.stdout.write(HELP_TEXT);
    return;
  }

  const client = new KnClient();
  const gitInfo = inspectLocalGit(process.cwd());

  if (cmd === 'rules') {
    await runRulesCommand(parsed.positionals[1], parsed, client, gitInfo);
    return;
  }
  if (cmd === 'demo') {
    await runDemoCommand(parsed.positionals[1], parsed, client, gitInfo);
    return;
  }
  if (await runCoreCommand(cmd, parsed, client, gitInfo)) {
    return;
  }
  if (await runWritebackCommand(cmd, parsed, client, gitInfo)) {
    return;
  }

  throw new CliError(EXIT_ERROR, `未知指令：${cmd}（執行 kn --help 檢視用法）`);
}

main()
  .then(() => {
    process.exitCode = EXIT_OK;
  })
  .catch((error: unknown) => {
    if (error instanceof CliError) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = error.exitCode;
      return;
    }
    process.stderr.write(`${errorMessage(error, '執行失敗')}\n`);
    process.exitCode = EXIT_ERROR;
  });
