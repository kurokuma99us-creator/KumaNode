---
name: wechat-export
description: 使用已採用對應 SDK 的團結引擎導出微信小遊戲、分析包體或驗證目標平台啟動、字體、輸入與加載時使用。
---

# 微信小遊戲導出與檢查

## 核對工程與構建輸入

在目標工作樹核對 `ProjectSettings/ProjectVersion.txt`、編輯器已裝 MiniGame 模組、`Packages/manifest.json` 和 `Packages/packages-lock.json` 中的 `com.qq.weixin.minigame`。確認鎖定的 UPM 來源、實際 PackageCache 和編譯選項。包版本、模組標記、插件構建號分別記錄。保存 SDK 許可與隨包許可；通過 UPM／SDK 維護生成配置、裁剪描述及加載背景，避免安裝第二套 SDK 或手改 PackageCache。

核對團結實例對應的絕對工程路徑、工作樹和獨佔要求。切換目標在已分配並獲准的實例進行。讀取目標 Build Profile、輸出位置、場景、模板、圖形及執行緒設定。WebGL2／GLES3 與單執行緒屬於可選配置。若採單執行緒，同時檢查 WebGL／MiniGame Threads、Job、Graphics Jobs、多執行緒渲染及 SDK 壓縮執行緒。

## 導出與恢復

1. 選 MiniGame 的 WeChat 子平台，用當前 SDK 支持的 `BuildPipeline.BuildMiniGame(profile, options)`。鎖定專案和本次輸出目錄，檢查沒有進行中的構建。僅為該次構建修改場景集合、模板或全局選項，保留原值並在失敗與完成路徑中恢復，避免影響 Android／桌面。
2. 若使用 Unity MCP execute_code 或專案批次入口，綁定本次工作樹、輸出、日誌與核准的 Profile。程序先檢查工程和輸出絕對路徑。目標不符就回報並停止該構建，保留目標守衛。
3. 核對實際 BuildReport、錯誤、警告、設置前後快照、輸出檔案和恢復狀態。查看 wasm、data、JS、插件、主包、分包、首次資源與遠程載荷。分別記錄原始字節與壓縮字節，按實際 `game.json` 和 `project.config.json` 核對分包和忽略規則。重用尺寸統計腳本時核對它實際讀取本次構建目錄。

## 目標環境驗證

報告分別給出導出結果、開發者工具包分析或模擬器預覽、真機啟動與觸控、中文字體、首屏渲染和遠程資源加載。記錄設備、構建版本及實測範圍。CDN 或平台帳號未配置時標明該項未測。普通瀏覽器 WebGL、SDK 預覽、歷史包體和模擬器畫面各自只證明對應環境。未重新構建的設置恢復不能作為重建成功的證據。
