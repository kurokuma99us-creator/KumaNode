# 設計輸入與變更

- 收到節點任務後，先執行 `kn node start <ref>` 或 `kn node show <ref>` 讀取本節點與所有祖先節點的詳情、參考資料、附件（本機絕對路徑或自動下載快取）、前置依賴、既有提案決議與近期進展紀錄。
- 設計或計畫階段明確寫出：目標行為、邊界條件、影響範圍、輸入／輸出契約與可觀察的驗收樣例；需要拆解大型工作時，先用 `kn node create --parent <ref>` 建立清楚的子節點結構。
- 在範圍內的一般實作與技術細節可直接定案並記錄；涉及需求範圍調整、相互衝突的已確認決議或重大架構取捨，使用 `kn plan submit <ref> --title "..." --summary "<一句話結論>" --file <plan.md> --wait` 提出具體選項、影響與建議，等待人類於瀏覽器核准後再動工；格式與章節依 [提案撰寫與格式規範](../../.agents/skills/kumanode-workflow/SKILL.md#4-提案撰寫與格式規範)（或執行 `kn plan template`）。
- 若需求或設計在實作期間發生變化，及時以 `kn progress add <ref> --kind decision` 記錄已確認決定，必要時以 `kn node update <ref>` 更新節點詳情並同步更新受影響的測試與 [專案專屬規範](../project/README.md)。
- 正式規範只寫能改變執行判斷的條件、行為與判據；過程討論、階段成果與截圖證據留在 KN 的提案（Plan／Review／Delivery）與關鍵進展紀錄中。
