---
name: kn-rules-maintenance
description: 維護或評審 KumaNode 的 AGENTS.md、rules/common/、rules/project/、.agents/skills/ 規範目錄、相對連結與 kn rules 同步狀態時使用。
---

# 維護專案規範與技能

## 1. 目錄分工與根入口原則

- **根入口 [AGENTS.md](../../../AGENTS.md)**：保留協作原則、H5 發佈鐵律與觸發條件索引表，並必須直接連結至 [專案專屬規範](../../../rules/project/README.md)。
- **通用規範（`rules/common/`）**：由 KumaNode 依專案範本類型統一維護；單一專案的技術細節、畫幅規格、資源入口與例外約定一律記於 `rules/project/`。
- **技能檔案（`.agents/skills/<name>/SKILL.md`）**：資料夾名僅用小寫英數字與連字號，開頭須含與資料夾同名的 YAML `name` 及非空 `description`。
- **禁止自訂 `agents/` 目錄**：不得於 `.agents/agents/`、`.claude/agents/` 或 `.codex/agents/` 建立自訂代理設定檔。

## 2. 連結檢查與本機套用

- 規範內統一使用相對路徑與正確的標題錨點（不使用絕對路徑或 `\`），儲存後確認 KumaNode 網頁連結檢查為 0 錯誤。
- 同步流程：在網頁編輯並儲存 → 透過唯讀「工作區差異預覽」或本機 `kn rules diff` 檢視差異 → 執行 `kn rules apply` 同步至本檢出與 `rules/.kn-manifest.json`（不自動執行 Git 提交）。
- 驗收依 [授權、驗證與交付](../../../rules/common/delivery.md) 核對連結、檔案同步狀態與實際讀取結果。
