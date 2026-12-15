---
name: h5-demo-publish
description: 建置 H5 遊戲靜態產物、檢查相對資源路徑、使用 kn demo publish 發佈至專用 Demo 埠，驗證多畫幅試玩與提交交付、設定自動化瀏覽器測試（Playwright 等）的繪圖方式，以及配置外部發行平台目標建置與門禁時使用。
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

## 4. 自動化瀏覽器測試的繪圖方式

- **無頭瀏覽器預設用 CPU 繪圖**：無頭 Chromium（Playwright、Puppeteer 等）預設用軟體繪圖（SwiftShader），WebGL 畫面全靠 CPU 算。遊戲的瀏覽器測試一跑就會吃滿 CPU，多個任務同時驗證時整台電腦變慢，測試也容易逾時。
- **共用一個瀏覽器啟動設定**：專案的瀏覽器測試與工具驗證腳本都從同一個檔取得瀏覽器啟動參數，不各自寫。這個設定：
  1. 先用顯示卡模式開一次瀏覽器，讀 WebGL 裝置名稱（`WEBGL_debug_renderer_info` 的 `UNMASKED_RENDERER_WEBGL`，建 context 時加 `failIfMajorPerformanceCaveat: true`）。名稱是 SwiftShader、llvmpipe、WARP 這類軟體繪圖，或讀不到，就當作沒有顯示卡。
  2. 有顯示卡就用顯示卡繪圖（例如 Chromium 加 `--enable-gpu`、拿掉強制 SwiftShader 的預設參數，讓瀏覽器依平台選後端），並印一行實際用到的顯示卡名稱。
  3. 沒有顯示卡時印一行提示說明原因，改用軟體繪圖照常跑完，不讓測試因此失敗。
  4. 只偵測一次：測試框架會開多個 worker 時，在主程序偵測後把結果傳給 worker，所有畫幅用同一種繪圖方式。
  5. 留一個環境變數強制用軟體繪圖，用來重現只在軟體繪圖出現的問題，或和舊結果比對。
  設定檔位置與環境變數名稱寫在 [專案專屬規範](../../../rules/project/README.md)。
- **fps 不當效能依據**：不管用顯示卡還是軟體繪圖，無頭測試畫面上的 fps 都不能當效能依據；效能看專案自己的效能測試與實機。

## 5. 外部發行平台建置與門禁原則

- **輸出目錄隔離**：純 Web Demo 輸出（如 `dist/`）與外部平台封包輸出（如 `dist-platforms/<target>/`）分離並排除出 Git，避免交替建置互相覆蓋或誤發錯包。
- **原件不動、建置期轉換快取**：針對目標平台的容量或格式限制（字型壓縮、圖片轉碼、音訊或非首屏資源拆進外部資源包），於建置期依原件雜湊快取產出，不修改倉庫原始素材，並以編譯期常數或模組別名確保拆出資源不重複留在主包。
- **自動化建置前門禁**：各平台建置腳本應自動核查主包與分包體積上限、副檔名白名單、目標執行環境相容 API、開發／GM 模組是否徹底剔除、平台宣告檔（計費點、榜單等）與遊戲資料表是否一致，以及合規覆寫後的禁用符號／字樣。
- **驗證與 Demo 分流**：純 Web 或可獨立瀏覽器試玩的產物維持發佈 KN Demo；須在外部測試殼或真機宿主驗證的平台封包，以平台官方檢查工具輸出與測試殼／實機錄影截圖作為驗收證據。
