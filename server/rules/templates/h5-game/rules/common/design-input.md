# 設計輸入與變更

- 收到節點任務後，先執行 `kn node start <ref>` 取得本節點與所有祖先節點的詳情、設計參考附圖與附件（本機路徑或遠端自動快取）、前置依賴、既有審批決議與近期進展。
- 玩法或功能設計稿須寫清：玩家操作路徑、核心數值與邊界條件、目標畫幅與互動回饋、與既有主流程及存檔的銜接方式，以及可觀察的驗收樣例（作為 [整合試玩驗收](delivery.md#主流程整合與-demo-試玩驗收) 依據）。
- 在範圍內的一般實作、微調與美術細節可直接定案並記錄；涉及核心玩法變更、跨系統衝突或待選方向（例如多組視覺／關卡候選），使用 `kn plan submit --title "..." --summary "<一句話結論>" --file <plan.md> --wait` 或 `kn review submit --option "A：<方案>" --option "B：<方案>" --option-attach A=<圖> --summary "<一句話結論>" --file <review.md> --wait`（所有方案放同一份提案，使用者在瀏覽器點選） 送請人類於瀏覽器選定；格式依 [提案撰寫與格式規範](../../.agents/skills/kumanode-workflow/SKILL.md#4-提案撰寫與格式規範)（可用 `kn plan template`／`kn review template`）。
- 需求在開發中調整時，以 `kn progress add <ref> --kind decision` 記下已確認結論，並同步更新節點詳情、驗收測試與 [專案事實表](project-facts.md)。
- 角色造型確認後，序列幀採用通過畫布尺寸、腳底定位、朝向與深淺底邊緣檢查的標準化稿；候選未通過時以 `--proposal <id>` 追加新版本重審。
