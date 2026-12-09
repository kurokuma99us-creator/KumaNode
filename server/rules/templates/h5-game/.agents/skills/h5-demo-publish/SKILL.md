---
name: h5-demo-publish
description: 建置 H5 遊戲靜態產物、檢查相對資源路徑、使用 kn demo publish 發佈至專用 Demo 埠，以及驗證多畫幅試玩與提交交付時使用。
---

# H5 Demo 建置與發佈驗收

## 1. 建置與相對路徑強制規範

KumaNode 會在專案專用 Demo 埠的子路徑（`http://<host>:<demoPort>/<publishId>/`）掛載每一筆歷史快照，因此**任何根絕對路徑（`/assets/...`）都會在試玩頁 404**。

- **建置工具設定**：
  - Vite：在 `vite.config.ts` 明確設定 `base: './'`。
  - Webpack／Rspack：`output.publicPath = './'`。
  - 動態載入貼圖、JSON、音訊、字型與 WASM：一律使用相對路徑（`./assets/...` 或 `new URL('./...', import.meta.url)`），不可硬編碼 `/assets/...`。
- **發佈前檢查**：
  - 執行正式生產建置並確認零編譯錯誤。
  - 確認入口 `index.html` 中不存在 `src="/..."` 或 `href="/..."`（`kn demo publish` 也會自動攔截）。
  - 避免把 source map、原始 PSD／未壓縮大檔或暫存檔案打進靜態輸出目錄。

## 2. 發佈至 KumaNode 專用 Demo 埠

1. 執行發佈命令：
   `kn demo publish <產物目錄> --node <ref> --label "<版本說明>"`
   - 若入口非 `index.html`，加 `--entry <相對入口>`。
   - KumaNode 會按 SHA-256 內容尋址自動去重，僅上傳變動檔案。
2. 記下回傳的 `publishId` 與試玩網址（`http://<host>:<demoPort>/<publishId>/`）。給使用者或寫進審閱、交付內文的 Demo 網址一律用本機的**區域網 IP**（例如 `http://192.168.x.x:<demoPort>/<publishId>/`），不要寫 `127.0.0.1` 或 `localhost`，否則手機和其他設備點不開；`kn demo publish` 已自動換成區域網 IP。
3. 遊戲有可玩或可看的變化時，交付與審閱務必帶入 `--demo <publishId>`（編輯器、開發工具與文件類交付不附 Demo）（KN 提案上會出現直接試玩的按鈕；只寫在內文裡不算）：
   `kn deliver <ref> --summary-file ... --verification-file ... --demo <publishId> --wait`
   `kn review submit <ref> --summary "..." --file <review.md> --demo <publishId> --wait`

## 3. 多畫幅與實測驗收清單

依 [主流程整合與 Demo 試玩驗收](../../../rules/common/delivery.md#主流程整合與-demo-試玩驗收)，從已發佈的 Demo URL 核對：

- **載入與錯誤**：Network 面板零 404／500、Console 零未捕獲例外、首屏載入進度正確結束。
- **核心閉環**：從標題頁／主畫面進入正式遊玩、操作互動、勝負結算、重開一局與回主介面均正常，無狀態殘留。
- **多畫幅適配**：依專案目標驗證直式手機（例 `390×844`）、橫式手機（例 `844×390`）與桌面（例 `1280×720`）的按鈕可點性、文字不溢出、畫布不變形與安全區避讓。
- **行動端限制**：明確標註是否已於真機或行動瀏覽器實測觸控手勢、首次點擊解鎖 Web Audio 音效與切頁暫停恢復；僅在桌面瀏覽器測試時不得宣稱已通過真機驗收。
