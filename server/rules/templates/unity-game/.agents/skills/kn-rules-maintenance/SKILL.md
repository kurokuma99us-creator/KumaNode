---
name: kn-rules-maintenance
description: 維護或評審 KumaNode 的 AGENTS.md、rules/common/、rules/project/、.agents/skills/ 規範目錄、相對連結與 kn rules 同步狀態時使用。
---

# 維護專案規範與技能

## 1. 根入口與目錄分工

- 從 [AGENTS.md](../../../AGENTS.md) 核對規範入口與觸發條件索引；根檔案只保留協作原則、工作樹紀律與條目索引，並必須保留 [專案專屬規範入口](../../../rules/project/README.md)。
- 穩定通用規範置於 `rules/common/`，專案事實、已採用技術與例外置於 `rules/project/`，技能置於 `.agents/skills/<name>/SKILL.md`（須具備與資料夾同名的 YAML `name` 及非空 `description`）。每條連結須為有效的相對路徑與標題錨點。
- 禁止在 `.agents/agents/`、`.claude/agents/` 或 `.codex/agents/` 建立自訂代理設定檔。

## 2. 修訂與本機同步

- 在 KumaNode 網頁「專案規範」儲存「Unity 遊戲範本」或「專案專屬規範」修訂後，透過網頁唯讀「工作區差異預覽」或於本機工作樹執行 `kn rules diff` 核對新增、更新、納管與刪除差異。
- 於工作樹執行 `kn rules apply` 同步全部受管檔案與 `rules/.kn-manifest.json`（不自動執行 Git 提交；若本機有衝突請先核對再視需要使用 `--force` 或從本機匯入 `rules/project/`）。
- 規範驗收依 [授權、驗證與交付](../../../rules/common/delivery.md) 核對連結完整性、檔案落盤狀態與實際讀取行為。
