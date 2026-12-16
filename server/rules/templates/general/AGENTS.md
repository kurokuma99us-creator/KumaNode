# 專案規範（KumaNode · 一般專案）

- 本專案使用 **KumaNode（KN）** 作為專案控制面，透過全域指令 `kn` 與無限深度統一節點樹（`N-0`、`N-1`、…）協作。所有節點規劃、附件、提案（計畫／審閱／交付）、關鍵進展與 H5 Demo 快照均保存在 KN 伺服器單一資料目錄；專案倉庫內**不產生 `.kumanode/`，KN 伺服器亦絕不寫入或自動提交倉庫**。完整指令見 [KumaNode CLI 協作手冊](.agents/skills/kumanode-workflow/SKILL.md)。
- 開始處理任何節點前，先執行 `kn node start <ref> --client <你的客戶端>`（只查詢、不接手時改用 `kn node show <ref>`，不會改節點狀態）拉取節點詳情、祖先脈絡、附件本機路徑與近期進展；再從 [專案專屬規範](rules/project/README.md) 確認本專案技術棧、目錄結構、建置／測試入口與例外約定，依本次實際工作查下表。
- 任何 Agent（Codex、Claude Code、Antigravity 等）首次處理本次任務時，先讀完 [Agent 溝通與程式修改規範](rules/common/codex-work.md)，再依任務範圍讀取下表命中的規範與技能；規範版本或任務範圍變更時補讀受影響章節。
- 確認派發範圍、執行身分與驗收條件；有需要使用者決定的事才以 `kn plan submit --wait` 送計畫，沒有就直接開工；完成後以 `kn deliver --wait` 送驗。**所有核准、退回與驗收僅由人類在瀏覽器完成**，切勿嘗試呼叫審批 API。
- 寫入前核對目前工作目錄、Git 分支、暫存區與未提交改動，將無關改動視為現有基線保全；按實際發生的驗證、交付與觀察回報。

## 協作與工程規範

| 觸發條件 | 正文 |
| --- | --- |
| 查詢狀態、開工拉取脈絡、建立／移動節點、送審計畫／審閱／交付、`--wait` 等待或記錄進展／阻塞 | [KumaNode CLI 協作手冊](.agents/skills/kumanode-workflow/SKILL.md) |
| 判定授權、驗證證據、人工審批邊界、交付或正式結案 | [授權、驗證與交付](rules/common/delivery.md) |
| 工作目錄、Git 分支與 Worktree 命名、提交推送、產物存放與清理 | [工作區與產物](rules/common/workspace.md) |
| 記錄關鍵決定、使用者偏好、已知問題、專案地圖，計畫核准後寫決議，驗收通過後任務收尾 | [專案記憶與收尾](rules/common/project-memory.md) |
| 確定需求輸入、撰寫技術計畫／審閱方案或處理需求變更 | [設計輸入與變更](rules/common/design-input.md) |
| 實作或評審工程改動、錯誤處理、模組邊界與既有能力重用 | [工程紀律與資源重用](rules/common/engineering.md) |
| 拆解里程碑、建立或改寫節點、寫任務書、決定計畫要不要送審、提派工建議 | [拆解任務與寫任務書](.agents/skills/kn-node-planning/SKILL.md) |
| 有兩種以上做法都可能可行、要先試驗再定路線（畫風方向、動畫管線、技術選型等） | [路線試驗](.agents/skills/route-trial/SKILL.md) |
| 維護規範正文、技能、目錄連結或執行 `kn rules status / diff / apply` | [維護專案規範與技能](.agents/skills/kn-rules-maintenance/SKILL.md) |
