<p align="center">
  <img src="public/kumanode-icon.svg" width="72" alt="KumaNode" />
</p>

<h1 align="center">KumaNode</h1>

<p align="center">給人和 AI 代理一起做專案的節點式控制面</p>

KumaNode（KN）用一棵不限深度的節點樹管理專案：人在瀏覽器裡拆任務、審批計畫、驗收成果；AI 代理（Claude Code、Codex 等）在自己的程式碼檢出裡，透過 `kn` 指令領任務、回報進度、提交計畫與交付。所有決定都留在瀏覽器，所有紀錄都留在一台伺服器的資料目錄，專案倉庫裡不會多出任何 KN 的檔案或提交。

## 功能

- **統一節點樹**：專案 → 分組 → 任務，深度不限。每個節點有任務書、狀態、標籤、執行者、前置依賴，另有跨層級的五欄看板。
- **提案與審批**：代理提交「計畫／審查／交付」三種提案，可多版本修訂；人在瀏覽器核准、要求修改或退回。代理可用 `--wait` 等待決議。
- **進展紀錄**：進度、阻塞、決策、交接四種紀錄，阻塞可在網頁上解除；跨專案的待處理互動中心彙整所有待審提案與未解除阻塞。
- **開工簡報**：`kn node start` 一次給代理角色、任務書、上層目標與前置成果。
- **H5 Demo**：`kn demo publish` 依內容雜湊上傳，只傳缺少的檔案；每個專案有專屬 Demo 連接埠，網頁內可切換裝置尺寸預覽。
- **唯讀 Git 檢視**：設定專案的本機路徑後，伺服器以唯讀方式讀取分支、工作樹與提交；不 fetch、不 gc、不寫入。
- **規範同步**：在網頁上編輯共用與專案規範（內建一般、H5 遊戲、Unity 遊戲範本），代理在自己的檢出執行 `kn rules apply` 寫入 `AGENTS.md`、`CLAUDE.md` 與 `rules/`，KN 不會替你提交。
- **專案工具**：專案可在 `tools/<id>/kn-tool.json` 宣告編輯器或開發工具，從工具中心一鍵啟動。
- **備份與稽核**：排程 `VACUUM INTO` 備份資料庫與附件，所有網頁與 CLI 的變更都寫入稽核紀錄。
- **遠端協作**：成員、QR Code 裝置配對、CLI Token；伺服器直接提供 `kn` 安裝腳本與 Windows 遠端工作檯。

## 運作方式

```text
人（瀏覽器）                           代理（自己的檢出 + kn）
────────────                           ───────────────────────
建立專案、拆節點、寫任務書   ──────▶   kn node start N-12      取得開工簡報
                                       kn plan submit --wait   提交計畫並等待
核准 / 要求修改 / 退回       ◀──────
                                       實作、kn progress add   回報進度與阻塞
                                       kn review submit        提交審查
                                       kn deliver --wait       提交交付
驗收                         ◀──────
```

審批、退回、要求修改與驗收只接受瀏覽器的登入 Cookie；CLI 的 Bearer Token 一律被拒（403），代理不能替自己批准。

## 快速開始（單機）

需要 Node.js 24 以上與 Git。

```bash
npm install
npm run build      # 型別檢查、打包 kn CLI、建置網頁
npm start          # 預設在 http://127.0.0.1:4886
npm link           # 把 kn 註冊成全域指令
```

在本機開啟 `http://127.0.0.1:4886` 即以擁有者身分登入，不需要帳號密碼。

**Windows 桌面啟動器**：`npm run build:launcher` 產出 `KumaNode.exe`，它會在常駐列執行，首次啟動自動完成 `npm install`、建置與 `npm link`，並在內嵌視窗中開啟工作檯（需要 WebView2 Runtime）。

在專案的程式碼資料夾裡，代理即可使用：

```bash
kn link            # 把目前倉庫綁定到 KN 專案（寫入 .git/config）
kn tree            # 看節點樹
kn node start N-1  # 開工
kn --help          # 所有指令
```

## 遠端協作

伺服器部署在一台機器上，其他成員的電腦不需要安裝 KN，只需要 `kn` 指令。

**伺服器（擁有者）**

1. 在 **系統設定 → 其他裝置連線** 勾選「開放其他裝置連線」，若用網域名稱或 Tailscale 名稱連線，加入「額外允許的主機名」。
2. 在 **成員、裝置配對與 CLI 憑證** 建立成員，為每人產生瀏覽器配對碼（5 分鐘、一次性）與 CLI Token。
3. 執行 `npm run build:remote` 後，設定頁會提供 Windows 遠端工作檯下載。

**成員**

- **Windows**：下載 `KumaNodeRemote.exe`，貼上伺服器位址或配對連結即可在視窗內使用工作檯；它也會幫你安裝、更新 `kn`，並用 CLI Token 登入。
- **只裝 `kn`**（設定頁有可直接複製的指令）：

  ```powershell
  # Windows PowerShell
  irm 'http://<伺服器>:4886/api/cli/install.ps1' | iex
  ```

  ```bash
  # macOS / Linux
  curl -fsSL 'http://<伺服器>:4886/api/cli/install.sh' | sh
  ```

  安裝後執行 `kn login http://<伺服器>:4886 --token <CLI Token>`。

Token 是明文的 Bearer 憑證，跨公網使用時請把伺服器放在 HTTPS 反向代理或 VPN（例如 Tailscale）後面。

## 設定

| 環境變數 | 用途 | 預設 |
| --- | --- | --- |
| `KUMANODE_DATA` | 伺服器資料目錄（SQLite、附件、Demo 快照、日誌） | `./data` |
| `KUMANODE_PORT` | 伺服器連接埠 | `4886` |
| `KN_URL` / `KN_TOKEN` | `kn` 連線的伺服器與 Token，優先於 `kn login` 的設定 | — |
| `KUMANODE_HOME` | `kn` 的設定目錄 | `~/.kumanode` |

`kn` 依序使用：`KN_URL`/`KN_TOKEN` → `kn login` 寫入的 `~/.kumanode/config.json` → 本機伺服器啟動時寫入的 `~/.kumanode/runtime.json` → `http://127.0.0.1:4886`。

## 設計原則

1. **單一資料目錄**：所有持久狀態都在伺服器的資料目錄，專案倉庫裡沒有 `.kumanode/`，也沒有 KN 產生的提交。
2. **伺服器不寫專案倉庫**：唯一的寫入是使用者或代理在自己的檢出執行 `kn rules apply`，且 `kn` 從不執行 `git add`、`commit` 或 `push`。
3. **唯讀 Git**：伺服器只執行帶 `--no-optional-locks` 的唯讀 Git 指令。
4. **單人與小團隊同一套程式**：行為只取決於請求是否真的來自本機、專案是否設定本機路徑，沒有模式切換。
5. **人的決定只在瀏覽器**：審批與驗收需要瀏覽器的 HttpOnly Cookie。

## 開發

技術：Node 24、Express 5、內建 `node:sqlite`、Zod 4；前端 React 18 + Vite 6；`kn` 用 esbuild 打包成零依賴的單一檔案。

```text
shared/   網域型別、Zod schema、API 合約
server/   伺服器（core / infra / db / domain / rules / routes / bootstrap）
cli/      kn 指令
src/      網頁工作檯
launcher/ Windows 桌面啟動器與遠端工作檯（C#、WebView2）
tests/    node:test 測試
```

```bash
npm run dev:server   # 監看模式啟動伺服器
npm run dev:web      # Vite 開發伺服器
npm run typecheck
npm run lint
npm run test:arch    # 模組邊界檢查
npm test
```

模組邊界與工程規範見 [AGENTS.md](AGENTS.md)。

## 授權

MIT
