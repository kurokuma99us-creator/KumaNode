# 專案規範（KumaNode · Unity 遊戲專案）

- 本專案使用 **KumaNode（KN）** 作為專案控制面，透過全域指令 `kn` 與無限深度統一節點樹（`N-0`、`N-1`、…）協作。所有節點規劃、附圖／附件、提案（計畫／審閱／交付）與關鍵進展均保存在 KN 伺服器單一資料目錄；專案倉庫內**不產生 `.kumanode/`，KN 伺服器亦絕不寫入或自動提交倉庫**。完整指令與 `--wait` 審批回路見 [KumaNode CLI 協作手冊](.agents/skills/kumanode-workflow/SKILL.md)。
- 開始處理任何節點前，先執行 `kn node start <ref> --client <你的客戶端>`（只查詢、不接手時改用 `kn node show <ref>`，不會改節點狀態）拉取節點詳情、祖先脈絡、參考附圖／附件本機路徑與近期進展；再從 [專案專屬規範](rules/project/README.md) 確認正式工程目錄、入口、已採用技術與例外約定，依本次實際工作查下表。跨領域任務讀取全部命中條款；規範版本、任務或環境變化時補讀受影響章節。
- 任何 Agent（Codex、Claude Code、Antigravity 等）首次處理本次任務時，先讀完 [Agent 溝通與程式修改規範](rules/common/codex-work.md)，再依本次工作讀取下表適用條款與技能。
- 確認派發範圍、執行身分與交付目標；有需要使用者決定的事才以 `kn plan submit --wait` 送計畫，沒有就直接開工；完成後以 `kn deliver --wait` 送驗。**所有核准、退回與驗收僅由人類在瀏覽器完成**，切勿嘗試呼叫審批 API。
- 寫入前核對工作樹、分支、暫存及未提交成果。從正式啟動路徑在同一整合版驗證新增與已完成的遊戲內容，按實際發生的交付、合入、驗證與人工觀察如實回報。

## 協作與交付

| 觸發條件 | 正文 |
| --- | --- |
| 查詢節點狀態、開工拉取脈絡、維護節點樹、送審計畫／審閱／交付、`--wait` 等待或記錄進展／阻塞 | [KumaNode CLI 協作手冊](.agents/skills/kumanode-workflow/SKILL.md) |
| 判定授權、主線主場景整合驗收、驗證證據、人工審批或正式結案 | [授權、驗證與交付](rules/common/delivery.md) |
| 工作樹、分支與提交推送、產物保存、歸檔與清理 | [工作區與產物](rules/common/workspace.md) |
| 記錄關鍵決定、使用者偏好、已知問題、專案地圖，計畫核准後寫決議，驗收通過後任務收尾 | [專案記憶與收尾](rules/common/project-memory.md) |
| 確定設計、評審方案或需求變更 | [設計輸入與變更](rules/common/design-input.md) |
| 使用付費工具、第三方資源、素材流轉與預算控制 | [素材使用與製作預算](rules/common/material-use.md) |
| 拆解里程碑、建立或改寫節點、寫任務書、決定計畫要不要送審、提派工建議 | [拆解任務與寫任務書](.agents/skills/kn-node-planning/SKILL.md) |
| 有兩種以上做法都可能可行、要先試驗再定路線（畫風方向、動畫管線、技術選型等） | [路線試驗](.agents/skills/route-trial/SKILL.md) |
| 維護規範正文、技能、目錄連結或執行 `kn rules status / diff / apply` | [維護專案規範與技能](.agents/skills/kn-rules-maintenance/SKILL.md) |
| 已採用 DeepSeek Harness 且用其任務板協作 | [DeepSeek Harness 任務協作](.agents/skills/dsh-coordination/SKILL.md) |

## 工程規約與技術入口

| 觸發條件 | 正文 |
| --- | --- |
| 實作或評審工程改動、選用已有能力與第三方套件、技術試驗 | [工程紀律與資源重用](rules/common/engineering.md) |
| 定位功能擁有者、配置、資產維護源、現有驗證或已安裝版本 | [專案事實表](rules/common/project-facts.md) |
| 已選定能力的首個生產接入任務 | [首次接入的交付](rules/common/engineering-adoption.md) |
| 修改或評審手寫 C# | [C# 編碼規範](rules/common/csharp.md) |
| 決定配置、實例、狀態或資源的維護者 | [資料與資源歸屬](rules/common/data-ownership.md) |
| 程式、場景、資產或實機驗證，及已採用的 Unity MCP 操作 | [Unity 與團結驗證](.agents/skills/unity-verification/SKILL.md) |
| 編輯器外 Roslyn 編譯、編輯器 CLI、超時與恢復 | [獨立編譯與編輯器批處理](.agents/skills/roslyn-unity-cli/SKILL.md) |
| Unity Prefab、場景、貼圖、GUID 或動態載入 | [Unity 資源接入](.agents/skills/unity-assets/SKILL.md) |
| 已採用 YooAsset 且變更收集、分包、地址、材質或變體 | [YooAsset 分包](.agents/skills/yooasset-layout/SKILL.md) |
| 已採用 TDE 或 More Mountains 且選用、升級、擴充其組件 | [TDE 與 More Mountains](.agents/skills/tde-reuse/SKILL.md) |
| 既有配置資產、批次 Excel 數值、訊息生成或版本相容 | [配置與協議](.agents/skills/excel-protocol/SKILL.md) |
| 已選擇以團結匯出微信小遊戲、分析包體或驗證實機 | [微信小遊戲匯出](.agents/skills/wechat-export/SKILL.md) |

## 遊戲與美術製作

| 觸發條件 | 正文 |
| --- | --- |
| 戰鬥輸入、推進順序、姿態、表現事件、池化或退出重進 | [戰鬥執行時](.agents/skills/game-runtime/SKILL.md) |
| 採用 Arch 的獨立 ECS 模組 | [獨立 ECS 模組](.agents/skills/game-runtime/SKILL.md#獨立-ecs-模組) |
| 新專案評估 Arch 作為完整戰鬥主幹 | [Arch 戰鬥主幹](rules/common/options/arch-ecs.md) |
| 關卡場景、出生點、碰撞、Builder、YAML 或批次編輯 | [關卡維護](.agents/skills/level-pipeline/SKILL.md) |
| 背包、合成、裝備、成長、領獎、紅點及介面非同步刷新 | [局外與外圍功能](.agents/skills/meta-features/SKILL.md) |
| 當局狀態、結算、跨場景狀態、存檔與舊檔相容 | [玩家狀態與存檔](.agents/skills/player-state/SKILL.md) |
| UI Prefab、控制項、字型文案、Figma、FCU、畫幅或安全區 | [UI 製作與接入](.agents/skills/ui-production/SKILL.md) |
| 遮擋、材質、Shader、動態合圖、Mesh 或繪製成本 | [渲染與性能](.agents/skills/game-rendering/SKILL.md) |
| 角色影片、序列幀、局部修幀、動畫掛點、接入 Game View | [影片轉序列幀動畫](.agents/skills/video-to-frames-animation/SKILL.md) |
| 比對動畫漂移、循環接縫、去背邊緣或局部編輯品質 | [動畫逐幀診斷](rules/common/media-verification.md) |
| 本次獲准使用 rjoy、ComfyUI 或對應的遠端維護 | [美術工具調用](.agents/skills/art-tools/SKILL.md) |
