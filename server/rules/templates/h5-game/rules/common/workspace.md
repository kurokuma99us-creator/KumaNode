# 工作區與產物

## 分支、Worktree 與 Git 紀律

- 開發分支建議包含節點短碼（例如 `feat/N-12-boss-wave`、`fix/N-19-mobile-audio`），方便 KumaNode 唯讀 Git 面板與 `kn` 自動關聯節點；專案已有分支策略時沿用。
- **多平台採單主幹、不開長期平台分支**：不同發行平台（小遊戲、容器宿主、應用商店殼等）的差異透過平台適配層、建置目標（Profile）與覆寫配置維持在整合分支，不為各平台長期維護分岔分支；對外送審時於整合分支打版本標籤（Tag）留痕，僅於審核退件急修且不想帶入整合分支未測新功能時從標籤切出短命 `hotfix/*` 分支，修完立即回併整合分支並刪除。
- 寫入前核對目前工作目錄、分支、暫存與未提交變更，將無關改動視為現有基線保全；同一資源檔或配置表避免多人併發覆寫。
- 按任務範圍分批暫存與提交，提交前檢查 `git status --short` 與 `git diff --staged`；推送前核對目標遠端與分支，保留已發佈歷史。
- **套件管理一律用 pnpm**：用到 Node.js 套件的專案以 pnpm 安裝（`pnpm install`），`package.json` 寫 `packageManager` 固定版本，提交 `pnpm-lock.yaml`，不用 `npm install`／`npm ci`、不提交 `package-lock.json`。套件實體放在使用者目錄的 pnpm 共用倉庫，各 worktree 的 `node_modules` 只是連結，多開 worktree 不重複佔空間。新開的 worktree 或合併到切換 pnpm 的提交後，先刪掉舊的 `node_modules` 再 `pnpm install`。
- 套件安裝時要求寫入 Agent 技能或其他專案外檔案（pnpm 列為 awaiting approval），一律拒絕（`pnpm approve '!<套件>'`，記在 `pnpm-workspace.yaml`）；協作規範與技能只由 KN 同步。套件自帶的參考文件有用時，在專案專屬規範寫明 `node_modules/<套件>/` 內的路徑供查閱。
- **KN 零侵入原則**：專案倉庫內不產生 `.kumanode/`；KN 伺服器絕不寫入專案倉庫；`kn rules apply` 僅更新本檢出內的規範與技能檔案，不會自動執行 `git add`、`git commit` 或 `git push`。

## 檔案存放

| 產物 | 位置與約束 |
| --- | --- |
| 遊戲原始碼、配置與執行時資源 | 依 [專案專屬規範](../project/README.md) 定義的目錄結構維護；公開靜態資源路徑一律採相對路徑引用。 |
| Agent 協作規範與技能 | `AGENTS.md`、`CLAUDE.md`、`rules/common/`、`rules/project/`、`.agents/skills/` 與 `rules/.kn-manifest.json`（由 KN 集中維護，經 `kn rules apply` 同步至本檢出）。 |
| 靜態建置輸出（`dist/` 等） | 建置產物依 `.gitignore` 排除出 Git，純 Web 預覽透過 `kn demo publish <dir>` 發佈至 KN 內容尋址 Demo 庫並掛載到專用 Demo 埠供隨時試玩。多平台封包輸出應與純 Web Demo 目錄隔離（例如 `dist-platforms/<target>/`），避免交替建置互相覆蓋或誤發錯包。 |
| 編輯器與開發工具 | 放在專案根目錄 `tools/<工具名>/`，附 `kn-tool.json` 讓 KN 專案首頁「工具」頁簽啟動與開啟；不放進遊戲工程，也不打包進遊戲建置或 Demo。工具直接用遊戲工程已安裝的套件（同一份 Vite 與引擎，版本跟遊戲一致），不另外安裝一份；需要遊戲工程沒有的套件時，加進遊戲工程的開發依賴。 |
| 節點規劃、附件、提案與進展 | 保存於 KN 伺服器單一資料目錄；審閱用的錄影、截圖、設計稿與對照圖透過 `kn review submit --attach` 上傳。 |
| 美術原始檔與大型暫存 | 大型 PSD／原片／原始序列幀勿直接塞入靜態發佈目錄，避免拖垮 H5 首屏載入與包體預算。 |

## 保留與清理

- 結案前確認所有阻塞已解除（`kn progress resolve`）、遊戲有可玩變化時，最終可玩版本已發佈並附於交付提案（`--demo <publishId>`），且無未清理的臨時除錯入口或測試用外掛參數。
