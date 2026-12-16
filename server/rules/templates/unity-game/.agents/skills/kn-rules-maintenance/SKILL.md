---
name: kn-rules-maintenance
description: 維護或評審 KumaNode 的 AGENTS.md、rules/common/、rules/project/、.agents/skills/ 規範目錄、相對連結與 kn rules 同步狀態時使用。
---

# 維護專案規範與技能

## 1. 根入口與目錄分工

- 從 [AGENTS.md](../../../AGENTS.md) 核對規範入口與觸發條件索引；根檔案只保留協作原則、工作樹紀律與條目索引，並必須保留 [專案專屬規範入口](../../../rules/project/README.md)。
- 穩定通用規範置於 `rules/common/`，專案事實、已採用技術與例外置於 `rules/project/`（以 `README.md` 為入口，可拆成多個 `.md` 檔或放子目錄，入口檔要連到每個拆出去的檔），技能置於 `.agents/skills/<name>/SKILL.md`（須具備與資料夾同名的 YAML `name` 及非空 `description`）。技能的長篇參考資料（提示詞、案例、歷次數據）可以放在 `.agents/skills/<name>/references/<檔名>.md`，由 `SKILL.md` 連過去；參考檔跟著它的技能走，通用技能的參考檔在通用範本維護。每條連結須為有效的相對路徑與標題錨點。
- 禁止在 `.agents/agents/`、`.claude/agents/` 或 `.codex/agents/` 建立自訂代理設定檔。

## 2. 修訂與本機同步

- **專案規範自動匯入**：在主整合分支（如 `main`）提交 `rules/project/` 或 manifest 裡 `owner: project` 的技能後，KumaNode 伺服器會自動唯讀匯入已提交的內容（未提交的工作樹與任務分支不觸發，亦不寫入倉庫），不須手動匯入。
- **通用規範與衝突處理**：在 KumaNode 網頁「專案規範」儲存「Unity 遊戲範本」或網頁端專案規範修訂後，透過網頁唯讀「工作區差異預覽」或本機 `kn rules diff` 核對差異，再執行 `kn rules apply` 同步全部受管檔案與 `rules/.kn-manifest.json`（不自動執行 Git 提交）。僅倉庫改動專案規範時不報衝突且不覆蓋；若網頁與倉庫兩邊都改了同一個專案規範檔，KN 不自動匯入並說明兩邊改動，`kn rules apply --force` 亦不會覆蓋倉庫較新的專案規範檔（請先合併後提交至整合分支，或於網頁手動從本機匯入）。
- 規範驗收依 [授權、驗證與交付](../../../rules/common/delivery.md) 核對連結完整性、檔案落盤狀態與實際讀取行為。
