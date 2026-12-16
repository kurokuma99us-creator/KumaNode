# 專案規範（KumaNode · H5 遊戲專案）

- 本專案使用 **KumaNode（KN）** 作為專案控制面，透過全域指令 `kn` 與無限深度統一節點樹（`N-0`、`N-1`、…）及專用 H5 Demo 埠協作。所有規劃、附件、提案（計畫／審閱／交付）、進展與內容尋址 Demo 快照皆保存於 KN 伺服器單一資料目錄；專案倉庫內**不產生 `.kumanode/`，伺服器絕不寫入或自動提交倉庫**。完整指令見 [KumaNode CLI 協作手冊](.agents/skills/kumanode-workflow/SKILL.md)。
- 開工前先執行 `kn node start <ref> --client <你的客戶端>`（只查詢、不接手時改用 `kn node show <ref>`，不會改節點狀態）拉取節點詳情、祖先脈絡、參考附圖與歷史決議；再從 [專案專屬規範](rules/project/README.md) 確認本專案引擎／框架（Canvas／WebGL／PixiJS／Phaser／Three.js 等）、建置入口、目標畫幅與例外約定，依本次工作查下表。
- 任何 Agent（Codex、Claude Code、Antigravity 等）首次處理任務時先讀完 [Agent 溝通與程式修改規範](rules/common/codex-work.md)，再讀取下表命中的條款與技能；規範或任務範圍變更時補讀受影響章節。
- **H5 Demo 發佈鐵律**：建置靜態產物時必須使用**相對資源路徑**（例如 Vite 設定 `base: './'`），不可在入口 HTML 產生以 `/` 開頭的 `src` 或 `href`；完成可玩版本後執行 `kn demo publish <產物目錄> --node <ref>` 並將 `publishId` 帶入 `kn deliver --demo <publishId> --wait`；只有遊戲本身有可玩或可看的變化才附 Demo，編輯器、開發工具與文件類交付不附。詳見 [H5 Demo 建置與發佈驗收](.agents/skills/h5-demo-publish/SKILL.md)。
- **瀏覽器唯一人工審批**：核准、退回與驗收僅能在瀏覽器由人類完成；寫入前核對工作樹、分支與未提交基線，按實際執行的測試、試玩與觀察如實回報。

## 協作與交付

| 觸發條件 | 正文 |
| --- | --- |
| 查詢節點、開工拉取脈絡、送審計畫／審閱／交付、`--wait` 等待或記錄進展／阻塞 | [KumaNode CLI 協作手冊](.agents/skills/kumanode-workflow/SKILL.md) |
| 判定授權、主流程試玩驗收、驗證證據、人工審批邊界或正式結案 | [授權、驗證與交付](rules/common/delivery.md) |
| 工作區、Git 分支／Worktree、多平台發佈標籤與熱修、提交推送、建置產物隔離與暫存檔存放 | [工作區與產物](rules/common/workspace.md) |
| 記錄關鍵決定、使用者偏好、已知問題、專案地圖，計畫核准後寫決議，驗收通過後任務收尾 | [專案記憶與收尾](rules/common/project-memory.md) |
| 確定玩法設計、審閱方案、試玩回饋或需求變更 | [設計輸入與變更](rules/common/design-input.md) |
| 使用付費生成工具、第三方字型／音效／圖像素材與預算控制 | [素材使用與製作預算](rules/common/material-use.md) |
| 拆解里程碑、建立或改寫節點、寫任務書、決定計畫要不要送審、提派工建議 | [拆解任務與寫任務書](.agents/skills/kn-node-planning/SKILL.md) |
| 有兩種以上做法都可能可行、要先試驗再定路線（畫風方向、動畫管線、技術選型等） | [路線試驗](.agents/skills/route-trial/SKILL.md) |
| 維護規範正文、技能、連結或執行 `kn rules status / diff / apply` | [維護專案規範與技能](.agents/skills/kn-rules-maintenance/SKILL.md) |

## H5 遊戲工程與發佈

| 觸發條件 | 正文 |
| --- | --- |
| 建置 H5 靜態包、排查子路徑 404、`kn demo publish` 發佈、多畫幅試玩驗收、外部發行平台建置門禁與自動化瀏覽器測試的繪圖設定 | [H5 Demo 建置與發佈驗收](.agents/skills/h5-demo-publish/SKILL.md) |
| 實作或評審工程改動、打包體積、模組邊界、外部平台抽象層與既有能力重用 | [工程紀律與資源重用](rules/common/engineering.md) |
| 定位功能擁有者、配置來源、資源清單與現有驗證入口 | [專案事實表](rules/common/project-facts.md) |
| 決定靜態配置、關卡、每局狀態、存檔、平台覆寫層或生成物的唯一寫入者 | [資料與資源歸屬](rules/common/data-ownership.md) |
| 固定步長模擬、輸入（觸控／滑鼠／鍵盤）、渲染循環、DPR／Resize、切頁暫停與物件池 | [H5 遊戲執行時與架構](.agents/skills/h5-game-runtime/SKILL.md) |
| HUD 版面、安全區與宿主膠囊避讓、直橫屏適配、中文字型、音效解鎖、預載與本地／雲端存檔 | [H5 UI、畫幅與資源管線](.agents/skills/h5-ui-and-assets/SKILL.md) |

## 美術與動畫製作

| 觸發條件 | 正文 |
| --- | --- |
| 採用骨骼分件動畫路線：角色拆零件、骨架、資料關鍵幀動作、動作資源清單與掛點 | [骨骼分件動畫](.agents/skills/skeleton-animation/SKILL.md) |
| 採用 AI 影片轉序列幀路線：角色影片、序列幀、局部修幀、圖集與逐幀掛點製作 | [影片轉序列幀動畫](.agents/skills/video-to-frames-animation/SKILL.md) |
| 比對動畫漂移、循環接縫、去背邊緣或影片局部編輯品質 | [動畫逐幀診斷](rules/common/media-verification.md) |
| 本次獲准使用 rjoy、ComfyUI 或對應遠端主機生成素材 | [美術工具調用](.agents/skills/art-tools/SKILL.md) |
