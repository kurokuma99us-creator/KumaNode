---
name: art-tools
description: 實際使用 rjoy 生成媒體、向 ComfyUI 提交或跟蹤作業、維護其遠端主機時，按所用工具讀取相應章節。
---

# 美術工具調用

專案專屬規範另有約定時（例如改用 MCP 調用、或某個工具沒採用），以專案規範為準；本檔寫的是沒有另外約定時的預設做法。

## rjoy 圖片與影片

在本次獲准的瀏覽器打開 `https://start.rjoy.com/`；核對帳號、所屬專案、素材與額度。登入或 CAS／飛書授權由使用者在該瀏覽器完成。接續歷史專用瀏覽器時使用原任務對應的環境，保留其視窗及登入資料。

先選圖片或影片、模型及生成模式。打開對應素材槽，從彈窗內點擊、拖拽或貼上上傳，或選已有素材並確認。直接使用原生選檔案入口若報 `missing param Bucket`，回到素材槽彈窗上傳。多模態提示詞中的引用透過 `@` 菜單實際插入，重寫提示詞後重新綁定各個在用素材。切換模型時複查模式、素材數、畫幅、時長、解析度與當前提交估價。

付費提交按 [素材使用與製作預算](../../../rules/common/material-use.md) 核對任務預算、當前估價和專案額度，沿用任務約定的素材和次數。立即保存 `task_id`、提示詞原文及引用、關鍵參數、估價和輸入位置。超時或列表找不到先清除日期篩選、查原任務狀態，避免重複計費。核對成功終態、下載原件、打開檢查媒體，記錄實際費用和產物相對路徑。

## ComfyUI 作業

僅在任務選擇此工具時調用。端點取自專案核准的 ComfyUI 實例設定。用短超時查詢 `/system_stats`、`/queue`、`/models/{folder}` 和 `/object_info/{class_type}`。讀取目標版本的模型原名和節點輸入；遠端 Windows 路徑、工具所在主機與本機輸出目錄分別處理。

1. 留存可繼續編輯的工作流和實際提交的 API 圖（UTF-8，以節點 ID 為鍵含 `class_type` 與 `inputs`）。輸入圖經 multipart `/upload/image` 上傳，用回應的 `name`、`subfolder` 填輸入節點。
2. 建立獨立 `client_id` 的 `/ws?clientId=…`，透過 `POST /prompt` 發送 `prompt` 與 `client_id`。保存 `prompt_id`、校驗錯誤、seed 和工作流。
3. 使用 WebSocket 和 `/history/{prompt_id}` 核對成功或失敗終態與輸出清單，按 `filename`、`subfolder`、`type` 編碼 `/view` 參數下載並實際打開產物。HTTP 200 或進入佇列不足以證明交付成功。
4. 分別定位連通性、節點校驗和執行錯誤；保持共享佇列與他人任務完好。8188 是常見 HTTP 埠；遠端配置 `COMFYUI_URL` 與本機 `COMFY_LOCAL_URL` 分別取對應實例。

## SSH 維護

僅在任務包括核准的遠端維護時使用 SSH，使用專案登記的主機與身分。可用 `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=5 <帳號>@<主機> whoami` 核對非互動路徑。主機金鑰變化時查實來源並保留嚴格校驗；口令由使用者於互動提示輸入，憑據不得寫進命令、聊天或日誌。
