# 工作區與產物

## 工作目錄與 Git 紀律

- 本專案可於主檢出或 Git Worktree 協作，是否啟用 Git 與遠端依專案實際設定。
- 若專案啟用 Git，建議以包含節點短碼的分支名稱開發（例如 `feat/N-12-auth-flow`、`fix/N-18-timeout`），方便 KumaNode 唯讀 Git 面板與 `kn` 自動關聯節點；專案已有既有分支策略時優先沿用。
- 寫入前先確認目前工作目錄、分支與既有未提交變更，將未知改動視為現有基線保全，不覆寫或回退與本任務無關的檔案。
- 按任務範圍選取檔案提交，提交前核對 `git status --short` 與實際差異；推送前確認目標遠端與分支，保留已發佈歷史。
- **套件管理一律用 pnpm**：用到 Node.js 套件的專案以 pnpm 安裝（`pnpm install`），`package.json` 寫 `packageManager` 固定版本，提交 `pnpm-lock.yaml`，不用 `npm install`／`npm ci`、不提交 `package-lock.json`。套件實體放在使用者目錄的 pnpm 共用倉庫，各 worktree 的 `node_modules` 只是連結，多開 worktree 不重複佔空間。新開的 worktree 或合併到切換 pnpm 的提交後，先刪掉舊的 `node_modules` 再 `pnpm install`。
- 套件安裝時要求寫入 Agent 技能或其他專案外檔案（pnpm 列為 awaiting approval），一律拒絕（`pnpm approve '!<套件>'`，記在 `pnpm-workspace.yaml`）；協作規範與技能只由 KN 同步。套件自帶的參考文件有用時，在專案專屬規範寫明 `node_modules/<套件>/` 內的路徑供查閱。
- **KN 零侵入原則**：專案倉庫內不建立 `.kumanode/` 目錄；KN 伺服器絕不寫入專案倉庫；`kn rules apply` 僅更新本檢出內的規範檔案，不會自動執行 `git add`、`git commit` 或 `git push`。

## 檔案存放

| 產物 | 位置與約束 |
| --- | --- |
| 專案原始碼與正式文件 | 依 [專案專屬規範](../project/README.md) 定義的目錄結構存放。 |
| Agent 協作規範與技能 | `AGENTS.md`、`CLAUDE.md`、`rules/common/`、`rules/project/`、`.agents/skills/` 與 `rules/.kn-manifest.json`（由 KN 統一維護，透過 `kn rules apply` 同步至本檢出）。 |
| 專案節點規劃、附件、提案與進展 | 保存在 KN 伺服器單一資料目錄，透過 `kn` 指令查詢與回寫；需要給人檢視的附件可透過 `--attach` 上傳。 |
| 離線驗證產物或暫存檔 | 避免將大型暫存檔、日誌與編譯快取混入版本控制，依 `.gitignore` 忽略。 |

## 保留與清理

- 結案前核對驗收證據、未完成待辦、未解除阻塞（`kn progress resolve`）與已關聯提交（`kn node link-git`）。
- 清理暫存檔前確認不影響仍在進行中的任務或已提交的審閱證據。
