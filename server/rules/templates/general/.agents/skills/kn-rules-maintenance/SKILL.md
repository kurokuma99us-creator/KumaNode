---
name: kn-rules-maintenance
description: 維護或評審 KumaNode 的 AGENTS.md、rules/common/、rules/project/、.agents/skills/ 規範目錄、相對連結與 kn rules 同步狀態時使用。
---

# 維護專案規範與技能

## 1. 目錄分工與根入口原則

- **根入口 [AGENTS.md](../../../AGENTS.md)**：僅保留協作原則、工作區紀律與觸發條件索引表，並必須直接連結至 [專案專屬規範](../../../rules/project/README.md)。
- **通用規範（`rules/common/`）**：由 KumaNode 依專案範本類型（H5 遊戲／Unity 遊戲／一般專案）集中維護，供同類型專案共享。不在通用規範內登記單一專案的私密事實或臨時路徑。
- **專案專屬規範（`rules/project/`）**：以 `rules/project/README.md` 為固定入口，登記本專案技術棧、目錄結構、已採用技能與例外約定；可依需求拆分更多 `.md` 文件，也可以放子目錄（例如 `rules/project/architecture.md`、`rules/project/decisions/combat.md`）；入口檔要連到每個拆出去的檔。
- **Agent 技能（`.agents/skills/<name>/SKILL.md`）**：資料夾名稱須為小寫英數字與連字號（`[a-z0-9][a-z0-9-]*`），檔案開頭須包含 YAML frontmatter，且 `name` 與資料夾名稱完全一致並具備非空 `description`。技能的長篇參考資料（提示詞、案例、歷次數據）可以放在 `.agents/skills/<name>/references/<檔名>.md`，由 `SKILL.md` 連過去；參考檔跟著它的技能走，通用技能的參考檔在通用範本維護。
- **禁止自訂 `agents/` 目錄**：不要在 `.agents/agents/`、`.claude/agents/` 或 `.codex/agents/` 建立自訂代理設定檔；所有持續適用的流程與規範寫入 `AGENTS.md`、`rules/` 或 `.agents/skills/`。

## 2. 連結與修訂紀律

- 規範間一律使用相對路徑（例如 `rules/common/delivery.md` 或 `../../../rules/common/delivery.md#驗證與證據`），不可使用絕對路徑或 Windows 反斜線 `\`。
- 修改標題時同步檢查所有引用該標題錨點（`#...`）的連結，並在 KumaNode 網頁「專案規範」確認連結檢查為 0 錯誤。
- 同步流程區分「專案規範」與「通用規範」：
  1. **專案專屬規範（`rules/project/` 與 manifest 中 `owner: project` 的技能）**：於主整合分支（如 `main`）提交後，KumaNode 伺服器會自動唯讀匯入已提交的內容（未提交的工作樹與任務分支不觸發，亦不寫入倉庫），不須手動呼叫匯入。
  2. **通用規範（`rules/common/`、通用技能）與網頁端修訂**：在 KumaNode 網頁「專案規範」編輯並儲存後，透過網頁唯讀「工作區差異預覽」或本機執行 `kn rules diff` 檢視實際變更，再執行 `kn rules apply` 同步至本檢出與 `rules/.kn-manifest.json`。
  3. **三方比對與衝突保護**：僅倉庫較新時不報衝突且 `apply` 不會覆蓋；若網頁與倉庫兩邊都改了同一個專案規範檔，KN 不自動匯入並說明兩邊改動，`kn rules apply --force` 亦不會覆蓋倉庫的新內容（請先合併後提交至整合分支，或在網頁選擇「手動從本機匯入」）。
  4. `kn rules apply` 不會自動提交 Git；請依平常開發流程檢視 `git diff` 後自行決定是否提交。
- 規範改動驗收依 [授權、驗證與交付](../../../rules/common/delivery.md) 核對連結完整性、`kn rules status` 狀態與實際讀取行為。
