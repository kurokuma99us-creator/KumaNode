---
name: h5-game-runtime
description: 設計或修改 H5 遊戲的主循環、固定步長模擬、觸控／滑鼠／鍵盤輸入、Canvas／WebGL 渲染適配、切頁暫停、物件池與重開局清理時使用。
---

# H5 遊戲執行時與架構

## 1. 邏輯與渲染分離、固定步長模擬

- 核心玩法邏輯（實體狀態、物理／碰撞、計時、刷怪、傷害與結算）抽離為不依賴 DOM／Canvas 的純 TypeScript 模組，透過注入的 `dt` 與輸入快照推進，確保可撰寫確定性單元測試。
- 瀏覽器 `requestAnimationFrame` 回調必須對 `dt` 做上限夾限（例如 `Math.min(rawDt, 0.05)` 或 `0.1`），防止切分頁或卡頓回來瞬間產生穿牆與跳秒。
- 物理與彈幕／碰撞建議採固定步長累積（如 `1/60s`），渲染層讀取當期狀態或插值繪製；同一邏輯事件（命中、發獎、扣費）只能由業務擁有者結算一次，不得因重繪或動畫重播重複觸發。

## 2. 輸入抽象與互動隔離

- 統一使用 Pointer Events（`pointerdown`／`pointermove`／`pointerup`／`pointercancel`）或框架統一輸入層，避免同時監聽 `touchstart` 與 `mousedown` 造成行動端雙重觸發。
- 在遊戲畫布設定 `touch-action: none`、`user-select: none` 並妥善處理 `pointercancel` 與指標離開畫布釋放，防止行動端捲動、長按選字或卡死按鍵。
- HUD 按鈕點擊與畫布玩法輸入明確隔離，覆蓋層開啟時暫停或阻斷底層遊戲操控。

## 3. 畫布 DPR、Resize 與頁面生命週期

- 依 `Math.min(window.devicePixelRatio || 1, 2)` 計算後台緩衝像素尺寸，避免 3x 高分屏造成過度填充率掉幀；監聽 `resize` 與 `orientationchange` 並統一透過單一排版函式更新視口與座標轉換。
- 監聽 `document.visibilitychange` 與 `window` 的 `blur` 事件：頁面退至背景時自動暫停遊戲模擬與背景音樂、清理按鍵按住狀態；回到前景時不補算巨額經過時間。

## 4. 物件池與生命週期清理

- 高頻建立的子彈、特效、飄字使用物件池重用，回收時完整重置位置、速度、計時與事件引用，避免 GC 抖動。
- 切換場景、重開一局與銷毀遊戲實例時，成對取消 `requestAnimationFrame`、移除事件監聽器、停止計時器並釋放 WebGL 紋理／Buffer／Audio 節點，並實測「開始 → 結算 → 重開 → 退出重進」零殘留與零監聽重複。
