# 設計輸入與變更

- 收到節點任務後，先執行 `kn node start <ref>` 或 `kn node show <ref>` 取本節點及其所有祖先節點的詳情、參考附圖與其他附件（KN 自動提供本機可讀路徑）、前置依賴、既有審批決議與近期進展。
- 在範圍內選擇實現、一般玩法取捨或美術方案並如實記錄實際定稿者。涉及使用者明確保留的事項、改變範圍、相互衝突的已確認要求，或無法判斷驗收時，透過 `kn plan submit --title "..." --summary "<一句話結論>" --file <plan.md> --wait` 或 `kn review submit --option "A：<方案>" --option "B：<方案>" --option-attach A=<圖> --summary "<一句話結論>" --file <review.md> --wait`（所有方案放同一份提案，使用者在瀏覽器點選） 將具體取捨交人類於瀏覽器確認；格式依 [提案撰寫與格式規範](../../.agents/skills/kumanode-workflow/SKILL.md#4-提案撰寫與格式規範)（可用 `kn plan template`／`kn review template`）；已明確的決定直接執行。
- 設計給出目標行為、邊界、輸入輸出與可觀察的驗收樣例。技術附件寫模組職責、直接依賴、實現約束和驗證場景。遊戲設計另寫清正式玩家路徑、與核心場景及既有內容的銜接和綜合效果，作為 [整合驗收](delivery.md#主線主場景整合驗收) 樣例。跨模組說明狀態歸屬和協作方式。
- 需求變化時以 `kn progress add <ref> --kind decision` 記下結論並更新節點詳情、驗收樣例與 [專案事實表](project-facts.md)。正式操作規範只寫能改變執行的條件、行為和判據；階段結果、決策歷程、問答與截圖留存於 KN 提案與進展紀錄。
- 角色造型已確定時，靜幀採用通過尺寸、腳底定位、朝向和畫面檢查的標準化稿。候選未通過時以 `--proposal <id>` 追加新版本重審。
