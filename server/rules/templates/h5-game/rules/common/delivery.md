# 授權、驗證與交付

## 授權與維護範圍

- 以節點詳情、祖先節點決議與本次委託確定可執行的操作。僅在本次任務授權範圍內修改程式碼、資源與文件。
- 範圍內的一般實作、數值微調與畫面潤飾可直接處理並記錄；涉及核心玩法改向、里程碑範圍調整、預算超支、未授權對外發佈或不可逆操作，透過 `kn plan submit <ref> --wait` 或 `kn review submit <ref> --wait` 列出選項、影響與證據交由人類在瀏覽器決定。素材與費用依 [素材使用與製作預算](material-use.md) 辦理。
- **瀏覽器唯一人工審批原則**：核准、退回與驗收僅能在瀏覽器由人類執行；憑據、金鑰與 Token 不得放入日誌、截圖、Demo 產物或提交。

## 主流程整合與 Demo 試玩驗收

H5 遊戲生產任務須實裝並從正式遊戲入口串通流程，確認同一版本中新增內容與既有玩法、UI、存檔及音效皆能正常互動。

1. 開始實作前確認正式入口、玩家操作路徑、目標畫幅與通過條件；有需要使用者決定的事才用 `kn plan submit --wait` 送計畫並一次問完，沒有就記錄做法直接開工；標準見 [KumaNode CLI 協作手冊](../../.agents/skills/kumanode-workflow/SKILL.md)「什麼事要使用者決定」。
2. 遊戲本身有可玩或可看的變化時才發佈 Demo：建置靜態產物前確認所有資源均採相對路徑（見 [H5 Demo 建置與發佈驗收](../../.agents/skills/h5-demo-publish/SKILL.md)），並透過 `kn demo publish <產物目錄> --node <ref>` 發佈至專案專用 Demo 埠。編輯器與開發工具（`tools/<工具名>/`）、文件、純資料遷移與內部重構不發佈 Demo，工具改由 KN 專案首頁「工具」頁簽開啟驗收。
3. 證據須可在會話外複查：交付時透過 `kn deliver <ref> --summary "<一句話交付結論>" --file <delivery.md> --verification-file <verify.md> [--demo <publishId>] --wait` 寫明建置命令、測試結果、檢查過的畫幅與瀏覽器環境、已測既有流程、已知限制與 `publishId`（有附 Demo 時）；證據依「Demo → 影片 → 圖片」的順序選，會動的內容不能只附圖片，見 [KumaNode CLI 協作手冊](../../.agents/skills/kumanode-workflow/SKILL.md)「證據優先順序」。格式見 [提案撰寫與格式規範](../../.agents/skills/kumanode-workflow/SKILL.md#4-提案撰寫與格式規範)（可用 `kn deliver template`）。
4. 失敗時保留原錯誤與現場（例如 Console 報錯、Network 404 或測試斷言），不以跳過測試或放寬校驗掩蓋問題。

## 驗證與人工驗收邊界

- 依本次改動選取證據：純邏輯改動跑型別檢查與確定性單元測試；渲染／UI／玩法改動須驗證實際建置後的頁面載入、零 Console Error、零 404 與實際操作流暢度；觸控手感與行動端瀏覽器音效須在對應裝置或明確標註模擬環境下回報。
- **效能測試只在明確要求時做**：FPS、CPU 降速、`bench`、實機量效能、包體與記憶體量測等效能測試，只在任務書明確是效能任務、或使用者另外要求時才執行；其他任務不跑、不附效能數字，交付也不必列為未測項目。
- 交付報告清楚區分：編譯與靜態檢查、自動化測試、本機／Demo 埠實測、行動端畫幅檢視與人工試玩結論；手感與視覺美感由實際人類觀察者最終驗收。
- 平台指令與 `--wait` 回路見 [KumaNode CLI 協作手冊](../../.agents/skills/kumanode-workflow/SKILL.md)。
