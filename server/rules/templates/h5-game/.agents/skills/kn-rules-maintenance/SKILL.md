---
name: kn-rules-maintenance
description: 維護或評審 KumaNode 的 AGENTS.md、rules/common/、rules/project/、.agents/skills/ 規範目錄、相對連結與 kn rules 同步狀態時使用。
---

# 維護專案規範與技能

## 1. 目錄分工與根入口原則

- **根入口 [AGENTS.md](../../../AGENTS.md)**：保留協作原則、H5 發佈鐵律與觸發條件索引表，並必須直接連結至 [專案專屬規範](../../../rules/project/README.md)。
- **通用規範（`rules/common/`）**：由 KumaNode 依專案範本類型統一維護；單一專案的技術細節、畫幅規格、資源入口與例外約定一律記於 `rules/project/`。`rules/project/` 以 `README.md` 為固定入口，可以拆成多個 `.md` 檔，也可以放子目錄（例如 `rules/project/project-map.md`、`rules/project/decisions/combat.md`）；入口檔要連到每個拆出去的檔。
- **技能檔案（`.agents/skills/<name>/SKILL.md`）**：資料夾名僅用小寫英數字與連字號，開頭須含與資料夾同名的 YAML `name` 及非空 `description`。技能的長篇參考資料（提示詞、案例、歷次數據）可以放在 `.agents/skills/<name>/references/<檔名>.md`，由 `SKILL.md` 連過去；參考檔跟著它的技能走，通用技能的參考檔在通用範本維護。
- **禁止自訂 `agents/` 目錄**：不得於 `.agents/agents/`、`.claude/agents/` 或 `.codex/agents/` 建立自訂代理設定檔。

## 2. 連結檢查與本機套用

- 規範內統一使用相對路徑與正確的標題錨點（不使用絕對路徑或 `\`），儲存後確認 KumaNode 網頁連結檢查為 0 錯誤。
- **專案規範自動匯入**：在主整合分支（如 `main`）提交 `rules/project/` 或 manifest 裡 `owner: project` 的技能後，KumaNode 伺服器會自動唯讀匯入已提交的內容（未提交的工作樹與任務分支不觸發，亦不寫入倉庫），不須手動匯入。
- **三方比對與通用規範套用**：通用規範（`rules/common/`、通用技能）與網頁端修訂仍於 KumaNode 網頁儲存後，經 `kn rules diff` 檢視並執行 `kn rules apply` 同步至本檢出與 `rules/.kn-manifest.json`（不自動執行 Git 提交）。若僅倉庫改了專案規範，`kn rules status`／`apply` 不報衝突且不覆蓋；若網頁與倉庫兩邊都改了同一個專案規範檔，KN 不自動匯入並說明兩邊改動，`kn rules apply --force` 亦不會覆蓋倉庫較新的專案規範檔（請先合併後提交至整合分支，或於網頁手動從本機匯入）。
- 驗收依 [授權、驗證與交付](../../../rules/common/delivery.md) 核對連結、檔案同步狀態與實際讀取結果。
