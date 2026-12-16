---
name: kumanode-workflow
description: 使用 kn CLI 與 KumaNode 專案控制面協作（開工拉取脈絡、管理節點樹、提交計畫／審閱／交付、--wait 審批回路、記錄進展／阻塞與同步規範）。
---

# KumaNode CLI 協作手冊

## 1. 開工與脈絡查詢

- `kn projects`：列出所有已註冊專案。
- `kn link [<project>]`：將目前 Git 倉庫寫入本機 `.git/config` 綁定對應 KN 專案（不會被提交）。
- `kn status`：檢視專案節點統計、待處理互動（Inbox）與本檢出規則同步狀態。
- `kn tree [--all] [--root <ref>]`：檢視無限深度統一節點樹。
- `kn inbox [--all-projects]`：檢視待審批提案與未解除阻塞。
- `kn node start <ref> [--client <name>] [--session <id>] [--resume <cmd>]`：開始處理節點（`todo → doing`、關聯分支／Worktree），輸出依節點類型整理的開工簡報與附件本機路徑。
- `kn node show <ref> [--history]`：唯讀檢視開工簡報；`--history` 顯示全部進展（含已作廢）與已核准計畫全文。

## 2. 維護節點樹與 Git 關聯

- `kn node template --kind project|group|task`：輸出該類型的節點說明範本。
- `kn node create [--parent <ref>] --title <t> --kind group|task --details-file <f> [--label <l>]... [--executor <名稱>] [--ref <r>] [--dep <ref>]... [--force]`：建立子節點（會檢查必填段落）。
- `kn node update <ref> [--title <t>] [--status todo|doing|blocked|review|done] [--kind group|task] [--label <l>]... [--executor <名稱>] [--details-file <f>] [--dep <ref>]... [--force]`：更新節點。`--dep` 會整批取代前置依賴，`--dep -` 清空。
- `kn node move <ref> --parent <ref> [--position <n>]`：調整節點父層或排序。
- `kn node archive <ref>` / `kn node restore <ref>`：封存或還原節點。
- `kn node link-git <ref> --branch <b> | --commit <sha> | --worktree <path> [--note <text>]`：手動關聯 Git 物件。

### 節點類型與開工簡報

- 節點按「行為」分三種，和樹的深度無關：
  - **專案**：只有根節點。你是整個專案的管理者，用 `kn review submit` 回報每一輪盤點；根節點不會因交付結案。
  - **管理類**（`group`）：例如里程碑、模組。負責拆解、追蹤、整合子節點；子節點全部完成後才能 `kn deliver`。
  - **任務**（`task`）：實際執行；交付通過即完成。
- 「里程碑」「模組」「長期」等用 `--label` 標示，只影響顯示，不影響行為。
- `kn node start` 輸出的是**開工簡報**，順序固定：你的角色 → 任務書 → 上層目標 → 前置依賴的交付成果 → 子節點 → 目前狀態 → 有效決議 → 待處理。
- 專案層的事實（技術棧、倉庫、測試機）不在簡報裡，請讀 `AGENTS.md` 與專案規範。
- 歷史進展、作廢紀錄、舊提案只列筆數；需要時執行 `kn node show <ref> --history`。

### 建立與更新節點

- 拆解里程碑、決定任務切多大與先後、哪些事要先問使用者之前，先讀 [拆解任務與寫任務書](../kn-node-planning/SKILL.md)。
- 建立前先執行 `kn node template --kind group|task` 取得範本，填好後用 `--details-file` 傳入。
- `kn node create/update` 會檢查必填段落；缺段落或段落是空的會報錯。確實要略過才加 `--force`，會留下紀錄。

| 類型 | 必填段落 |
| --- | --- |
| 專案 | 管理職責（每輪要做／可以自己做／要先問）、依據文件 |
| 管理類 | 目標（一句）、範圍與不做、完成條件、拆分方式 |
| 任務 | 目標（一句）、範圍與不做、依據（路徑加章節）、驗收（可勾選）、產出、權限 |

- **任務書要自足**：驗收寫成完整句子，不能只寫「見計劃書 §3.2 第 4 條」。依據可以附條號，但驗收內容要寫出來。
- **不重複**：專案規範已有的內容不寫進節點，只寫例外。
- **不寫會過時的內容**：「等使用者派工」這類現況用 `kn progress add <ref> --kind status` 記錄，開工簡報只顯示最新一筆。
- **改任務書要升版號**（例如「任務書 v3」），並記一筆 `--kind decision`；舊版本不要留在說明欄。
- **過時紀錄要作廢**：例如舊平台時代的指示，用 `kn progress supersede <id> --reason "<原因>"` 標成作廢，開工簡報就不會再顯示。
- **寫完自查**：建立或更新後執行 `kn node show <ref>`，對照原文。Windows 殼層可能吃掉反引號（例如 `npm test` 變成換行加 `pm test`），一律用 UTF-8 檔案傳入。

## 3. 四類回寫與瀏覽器審批回路

所有核准、退回與驗收皆須由人類在瀏覽器完成（Bearer Token 呼叫審批 API 會回傳 403）。

- **什麼時候送計畫**：有需要使用者決定的事才送，標準見下方「什麼事要使用者決定」。沒有就把做法記一筆狀態紀錄（`kn progress add <ref> --kind status`）直接開工，不送計畫。
- **計畫（Plan）**：需要送審時：
  `kn plan submit <ref> --title "<標題>" --summary "<一句話結論>" --file <plan.md> [--doc <repoPath>] [--attach <file>] [--proposal <id>] --wait`
- **審閱（Review）**：階段性設計、截圖或驗證材料送審：
  `kn review submit <ref> --title "<標題>" --summary "<一句話結論>" --file <review.md> [--evidence-file <f>] [--doc <repoPath>] [--attach <file>] [--option "A：…" --option "B：…" | --choices-file <f>] [--option-attach A=<file>] [--demo <publishId>] [--proposal <id>] --wait`
- **遊戲有可玩或可看的變化才附 Demo**：程式功能的審閱與交付，只有遊戲本身出現玩家玩得到或看得到的變化時，才先 `kn demo publish` 再把 `publishId` 用 `--demo` 帶上，使用者才能在 KN 提案裡直接點開試玩；只寫在內文裡不算。編輯器與開發工具、文件、純資料遷移、內部重構等沒有改變遊戲畫面的交付，不發佈也不附 Demo。給使用者或寫進審閱、交付內文的 Demo 網址一律用本機的**區域網 IP**（例如 `http://192.168.x.x:<demoPort>/<publishId>/`），不要寫 `127.0.0.1` 或 `localhost`，否則手機和其他設備點不開；`kn demo publish` 已自動換成區域網 IP。
- **證據優先順序：Demo → 影片 → 圖片**：送審閱與交付時，能附 Demo 就附 Demo（條件見上一條）；不能附 Demo 時附錄影（`--attach` 上傳 `.mp4` 或 `.webm`，KN 提案裡可以直接播放）；只有靜態內容才只用圖片。動作、動畫、特效、轉場、手感與操作流程這類會動的內容，至少要附 Demo 或錄影，不能只附截圖或逐幀拼圖；逐幀對照、關節特寫這類圖片只當輔助。靜態設定圖、角色設定、UI 版面、配色與圖示可以只附圖片。
- **編輯器與開發工具**：技能編輯器、數值編輯器這類專案工具放在專案根目錄 `tools/<工具名>/`，並附 `tools/<工具名>/kn-tool.json`（`name`、`description`、`command`、`port`、`path`；`command` 在專案根目錄執行，工具要監聽 `port` 並開放區網）。KN 專案首頁的「工具」頁簽會列出、啟動並開啟它，使用者從那裡驗收；交付內文寫明在「工具」頁簽開哪個工具、怎麼操作，不附 Demo。
  - **要使用者選方案**：所有方案放在同一份計畫或審閱裡，用 `--option "<代號>：<說明>"`（可重複）列出，多題時用 `--choices-file`（每題「## 題目」、多選題加「（可多選）」，選項「- A：說明」）；各方案的圖用 `--option-attach <代號>=<檔案>` 掛在選項底下。使用者在瀏覽器點選後才能通過，決議會列出「使用者點選的選項」。不要每個方案各送一份提案。
- **交付（Delivery）**：完成實作與自檢後送驗：
  `kn deliver <ref> --summary "<一句話交付結論>" --file <delivery.md> [--verification-file <f>] [--artifact "<標籤>:<路徑>"] [--demo <publishId>] [--attach <file>] [--proposal <id>] --wait`
- **範本與說明**：`kn plan template`、`kn review template`、`kn deliver template` 輸出標準 Markdown 範本；`kn deliver template <ref>` 另把該節點任務書的驗收項目逐條列進「驗收對照」，交付時每條寫上證據或沒驗到的原因；`kn <plan|review|deliver> --help` 檢視完整欄位說明。
- **等待決議**：`kn wait <proposalId> [--timeout 90]`
  - `--wait` 逾時會回傳退出碼 `3`，請依提示重跑 `kn wait <proposalId>`。
  - 連續重試約 10 次仍未收到人類決議時，禮貌結束本輪並告知使用者目前正在等待瀏覽器端審批。
- **關鍵進展與阻塞**：
  - `kn progress add <ref> --kind progress|status|blocker|decision|handoff --file <f>`（簡短記錄關鍵結論，不貼大段原始輸出；記錄 `blocker` 會自動將節點轉為 `blocked`）。
  - `kn progress resolve <progressId>`（解除阻塞；若無其他未解除阻塞會自動恢復為 `doing`）。
  - `kn progress supersede <progressId> --reason "<原因>"`（將過時紀錄標為作廢，開工簡報不再顯示）。
  - `kn proposal withdraw <proposalId> [--reason "<原因>"]`（撤回自己送出、尚未決議的提案；之後不帶 `--proposal` 重新提交）。

### 什麼事要使用者決定

一件事同時符合下面兩點，才列成問題：

1. 屬於這四類之一：
   - **看得到**：會改變使用者或玩家看到、聽到、操作到的結果，例如規則、手感方向、畫面與文字風格、操作流程。
   - **改約定**：會偏離任務書、設計文件、已定的關鍵決定或使用者偏好。
   - **花錢**：要用付費工具，或超出任務書寫的額度。
   - **難回頭**：刪資料、對外發佈、換技術或第三方套件、改存檔或多個任務共用的資料格式。
2. 任務書、設計文件、已定的關鍵決定、使用者偏好都查不到答案。查得到就照做，不再問。

還要過一關：寫得出至少兩個選項，而且每個選項能用一句話說出使用者會看到什麼不同。說不出差別的，自己決定。

下列事情一律不問，自己決定並記在狀態紀錄：

- 實作做法、檔案怎麼拆、命名、內部演算法、效能手段、測試怎麼寫。
- 數值初值：自己定，交付時列出可以調的數值與目前的值。
- 改回來不到一小時、使用者又看不出差別的事。

### 計畫怎麼寫

計畫是給使用者做決定用的，不是實作說明：

- `--summary` 一句話：有幾件事要決定、最重要的是哪一件。
- 每個問題用 `--option` 或 `--choices-file` 列成可點選的選項：問句用使用者看得到的結果寫；2～4 個選項；建議項排第一並標「（建議）」；每個選項一句話寫使用者會看到什麼不同。
- 一份計畫最多 5 題。超過時挑影響最大的 5 題，其餘照建議做，並在「做完你會看到什麼」各寫一條。
- 正文不超過 25 行，只有三節：`## 要你決定的事`（每題最多兩行，只補選項放不下的背景）、`## 做完你會看到什麼`（最多 5 條）、`## 這次不做`（最多 3 條，可省略）。
- 不放進計畫：檔案路徑、函式名、分支與工作樹狀態、執行步驟、測試做法、技術風險。這些記在狀態紀錄，需要追查時查得到。
## 4. 提案撰寫與格式規範

所有提案在 KumaNode 網頁端會依欄位分區排版渲染。請嚴格區分欄位用途，切勿將整份多行 Markdown 塞入 `--summary` 或 `--summary-file`：

| 參數 | 用途與長度限制 |
| --- | --- |
| `--title "<標題>"` | 簡短明確的提案標題（如 `模組拆分與實作計畫`，不放節點編號），無須再於內文重複 H1 |
| `--summary "<一句話>"` | 僅填 **1–2 句純文字結論**（建議 120 字內），供收件匣與列表卡片快速掃讀（多字避免殼層轉義才改用 `--summary-file`） |
| `--file <path\|->` | **結構化 Markdown 正文**，建議先執行 `kn plan\|review\|deliver template` 取得範本後填寫 |
| `--evidence-file` / `--verification-file` | 放實測命令、環境資訊、測試輸出摘要或驗證路徑，避免混入計畫／交付主文 |
| `--doc <repoPath>` / `--attach <file>` | 上傳倉庫內參考文件快照，或附圖／產出附件 |

- **標準章節結構**：
  - **計畫（Plan）**：`## 要你決定的事` → `## 做完你會看到什麼` → `## 這次不做`；寫法見上方「計畫怎麼寫」。
  - **審閱（Review）**：`## 審閱重點` → `## 方案比較／現況摘要`（GFM 表格）→ `## 待確認問題`。
  - **交付（Delivery）**：`## 完成項目` → `## 驗證結果` → `## 已知限制與後續待辦`。
- **可讀性規則**：`--file` 內文直接從 `##` 開始；單段不超過 3 行；多選項、步驟拆解或比較優先使用 GFM 表格；檔案路徑、命令、符號與 Commit SHA 一律以反引號 `` ` `` 標記。
- **節點稱呼**：寫給人看的文字一律用標題稱呼節點，包括提案標題、摘要、正文、進展、節點說明和對話回覆。需要編號時，只在第一次提到時用括號附一次，例如「戰鬥模擬（N-23）」。提案標題和 `--summary` 不放編號；節點標題不能含編號；指令和命令列參數照常使用編號，例如 `kn node start N-23`。

## 5. 多行中文、規範同步與退出碼

- **Windows UTF-8 傳參**：傳遞多行文字或中文內容時，務必使用 `--details-file`、`--summary-file`、`--file`、`--evidence-file`、`--verification-file` 或傳入 `-` 從標準輸入讀取（UTF-8）。
- **規範同步**：`kn rules status`、`kn rules diff`、`kn rules apply [--dry-run] [--force]`（僅寫入本檢出規範檔案，絕不自動執行 Git 提交）。
- **退出碼語意**：
  - `0`：成功。
  - `1`：參數、校驗或衝突錯誤（4xx 或本機規範衝突）。
  - `2`：無法連線至 KumaNode 伺服器 → **立即停止目前工作並告知使用者伺服器未啟動或斷線**。
  - `3`：`--wait` 逾時（仍在等待瀏覽器決議）→ 重新執行 `kn wait <proposalId>`（最多約 10 次）。
  - `4`：未登入或權限不足 → 提示使用者檢查 `kn login <url> --token <token>`。
