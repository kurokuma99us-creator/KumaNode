/**
 * @file Read-only loader for built-in project rule templates (`server/rules/templates/<kind>/`) and
 * per-kind starter `rules/project/README.md` generators.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectKind } from '../../shared/domain/node.ts';
import type { RuleFile } from '../../shared/domain/rules.ts';
import { allowedRulePath, normalizeLineEndings } from '../../shared/rules-utils.ts';

const DEFAULT_TEMPLATES_ROOT = resolve(fileURLToPath(new URL('./templates/', import.meta.url)));

function readTemplateTree(root: string, prefix = ''): RuleFile[] {
  if (!existsSync(root)) return [];
  if (lstatSync(root).isSymbolicLink()) return [];
  const files: RuleFile[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...readTemplateTree(abs, rel));
    } else if (entry.isFile() && allowedRulePath(rel, 'common')) {
      files.push({ path: rel, content: normalizeLineEndings(readFileSync(abs, 'utf8')) });
    }
  }
  return files;
}

/** Loads the built-in common rule files for `kind` sorted by path (never mutates the template directory). */
export function loadBuiltinTemplateFiles(kind: ProjectKind, templatesRoot = DEFAULT_TEMPLATES_ROOT): RuleFile[] {
  const dir = join(templatesRoot, kind);
  return readTemplateTree(dir).sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Sections every project README starts with (see `rules/common/project-memory.md`); hints are HTML comments so an
 * unfilled section reads as blank to the completeness check (`shared/project-readme-check.ts`).
 */
const PROJECT_MEMORY_SECTIONS = `## 專案方向

<!-- 一兩句：做什麼、給誰。設計正文與開發計劃的路徑。進度不寫在這裡：開工簡報「專案進度」會帶出。 -->

## 已定的關鍵決定

開工先讀完這一節，與本任務相關的都要遵守；要推翻其中一條，先問使用者。只影響某個里程碑、模組或任務的決定記在該 KN 節點的決議。決定改變時直接改寫該條，不留兩條互相矛盾的。

<!-- 每條：**標題**（日期）：現行規則一兩句。詳細：文件路徑。依據與取代史寫在詳細文件，不留在這裡；不抄會變的數值，寫它在哪個設定檔。 -->

## 使用者偏好

<!-- 每條一句：要什麼、不要什麼、出自哪次審閱。由主管理會話整理，使用者確認。 -->

## 已知問題

<!-- 最多 10 條：現象與做法；修好就刪。 -->

## 專案地圖

<!-- 頂層目錄與主要模組各一行（放什麼、誰是唯一寫入者）；不寫版本演進與指令細節（那些在工程 README）。找東西的順序：本節 → 工程 README → 搜尋程式碼。內容多時搬到 rules/project/project-map.md，本節留一行連結。 -->

`;

/** Generates a structured starter `rules/project/README.md` tailored to the project's title and template kind. */
export function buildStarterProjectReadme(title: string, kind: ProjectKind): string {
  const base = buildKindStarter(title, kind);
  const firstSection = base.indexOf('\n## ');
  return firstSection < 0
    ? `${base.trimEnd()}\n\n${PROJECT_MEMORY_SECTIONS}`
    : `${base.slice(0, firstSection + 1)}${PROJECT_MEMORY_SECTIONS}${base.slice(firstSection + 1)}`;
}

function buildKindStarter(title: string, kind: ProjectKind): string {
  const safeTitle = title.trim() || '本專案';
  if (kind === 'h5-game') {
    return `# ${safeTitle} · 專案專屬規範

本文件登記「${safeTitle}」的實際技術棧、目錄結構、畫幅與建置入口、已採用套件及專案例外；通用規範（\`rules/common/\`）與技能由 KumaNode 依範本統一維護，請勿將專案事實寫回通用規範。

## 1. 技術棧與建置入口

- **執行框架／語言**：（例如：TypeScript + Vite + Canvas 2D／PixiJS／Phaser／Three.js）
- **相對路徑設定**：確認建置輸出採相對路徑（如 Vite \`base: './'\`），不可產生根絕對路徑資源。
- **常用命令**：
  - 開發預覽：\`npm run dev\`
  - 型別／語法檢查：\`npm run typecheck\` / \`npm run lint\`
  - 單元測試：\`npm test\`
  - 正式建置與發佈 Demo：\`npm run build\` → \`kn demo publish dist --node <ref>\`

## 2. 目錄結構與模組邊界

- \`src/core/\`：純遊戲邏輯與狀態機（不依賴 DOM／Canvas，供單元測試重放）
- \`src/render/\`：畫面繪製、攝影機、特效與動畫
- \`src/ui/\`：HUD、選單與安全區自適應
- \`public/\` 或 \`assets/\`：圖集、音效、字型與關卡配置（一律相對路徑引用）

## 3. 目標畫幅與驗收基線

- **主要方向與設計基準**：（例如：直式 \`390×844\`／橫式 \`1280×720\`）
- **必測畫幅**：手機直屏、手機橫屏與桌面視窗，檢查觸控熱區、文字不溢出與行動端首次互動音效解鎖。

## 4. 已採用工具與專案例外

- 登記已接入的美術工具（rjoy／ComfyUI）、音訊框架、存檔鍵名及任何與通用規範不同的例外約定。
`;
  }

  if (kind === 'unity-game') {
    return `# ${safeTitle} · 專案專屬規範

本文件登記「${safeTitle}」的正式 Unity／團結工程路徑、核心場景入口、已採用技術能力與專案例外；通用規範（\`rules/common/\`）與技能由 KumaNode 依範本統一維護，請勿將專案事實寫回通用規範。

## 1. 正式工程與啟動入口

- **引擎版本**：（參照 \`ProjectSettings/ProjectVersion.txt\`）
- **正式工程目錄**：\`<專案名>-Project/\`
- **整合分支**：\`main\`（或專案實際整合分支）
- **主線核心場景與正式啟動路徑**：（登記登入／載入／大廳／戰鬥主場景順序）

## 2. 已採用技術能力與接入狀態

| 能力 | 狀態（未採用／已選定未接入／已接通） | 工程入口、設定與驗證命令 |
| --- | --- | --- |
| Roslyn 獨立編譯／Editor CLI | 未採用 | 待接入後登記腳本路徑與超時設定 |
| YooAsset 分包 | 未採用 | 待接入後登記 Package 與收集器路徑 |
| TDE / More Mountains | 未採用 | 待接入後登記鎖定版本與客製範圍 |
| Arch ECS 戰鬥模組 | 未採用 | 待接入後登記 asmdef 與重放測試入口 |
| Excel 導表／Proto 協議 | 未採用 | 待接入後登記源表與非互動生成命令 |
| 微信小遊戲匯出 | 未採用 | 待接入後登記 Build Profile 與輸出位置 |

## 3. 驗證入口與專案例外

- 登記本專案實際可用的 EditMode／PlayMode 測試、Unity MCP 實例約定、素材預算門檻與任何專案例外。
`;
  }

  return `# ${safeTitle} · 專案專屬規範

本文件登記「${safeTitle}」的實際技術棧、目錄結構、建置／測試入口與專案例外；通用規範（\`rules/common/\`）與技能由 KumaNode 依範本統一維護，請勿將專案事實寫回通用規範。

## 1. 技術棧與執行環境

- **語言與執行時**：（例如：TypeScript / Node.js / Python / Go）
- **核心框架與依賴**：（列出主要框架與關鍵套件）

## 2. 目錄結構與模組邊界

- 在此說明主要程式碼目錄、設定檔位置與模組依賴邊界。

## 3. 常用開發與驗證命令

- **型別檢查**：\`npm run typecheck\`
- **靜態檢查（Lint）**：\`npm run lint\`
- **自動化測試**：\`npm test\`
- **正式建置**：\`npm run build\`

## 4. 部署方式與專案例外

- 在此記錄本專案的發佈流程、環境變數約定及任何與通用規範不同的例外規則。
`;
}
