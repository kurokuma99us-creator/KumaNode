/**
 * @file Categorized, collapsible rule file directory tree modeled after KumaPlatform's RuleDirectory
 * with live search, title/path sorting, modified-from-builtin indicators and merged-owner badges.
 */
import { ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { RuleFile, RuleFileOwner } from '../../../shared/domain/rules.ts';
import { COMMON_ENTRY_PATH, PROJECT_ENTRY_PATH } from '../../../shared/domain/rules.ts';
import { extractMarkdownTitle } from '../../../shared/rules-utils.ts';

const SKILL_GROUPS: Record<string, string> = {
  'kumanode-workflow': '協作技能',
  'kn-rules-maintenance': '協作技能',
  'kn-node-planning': '協作技能',
  'dsh-coordination': '協作技能',
  'h5-demo-publish': 'H5 與前端技能',
  'h5-game-runtime': 'H5 與前端技能',
  'h5-ui-and-assets': 'H5 與前端技能',
  'art-tools': '美術與介面技能',
  'video-to-frames-animation': '美術與介面技能',
  'ui-production': '美術與介面技能',
  'game-rendering': '美術與介面技能',
  'game-runtime': '遊戲與資料技能',
  'level-pipeline': '遊戲與資料技能',
  'excel-protocol': '遊戲與資料技能',
  'meta-features': '遊戲與資料技能',
  'player-state': '遊戲與資料技能',
  'unity-verification': '工程與平台技能',
  'roslyn-unity-cli': '工程與平台技能',
  'unity-assets': '工程與平台技能',
  'yooasset-layout': '工程與平台技能',
  'tde-reuse': '工程與平台技能',
  'wechat-export': '工程與平台技能',
};

const DIRECTORY_ORDER = [
  '規範入口',
  '規範正文',
  '技術選型',
  '協作技能',
  'H5 與前端技能',
  '工程與平台技能',
  '遊戲與資料技能',
  '美術與介面技能',
  '自訂技能',
];

const COLLATOR = new Intl.Collator('zh-Hant', { numeric: true, sensitivity: 'base' });

function classifyRulePath(path: string): string {
  if (path === COMMON_ENTRY_PATH || path === PROJECT_ENTRY_PATH) return '規範入口';
  if (path.startsWith('.agents/skills/')) {
    const skillName = path.split('/')[2] ?? '';
    return SKILL_GROUPS[skillName] ?? '自訂技能';
  }
  if (path.startsWith('rules/common/options/')) return '技術選型';
  return '規範正文';
}

export type RuleTreeItem = RuleFile & {
  owner?: RuleFileOwner;
};

export function RuleFileTree({
  files,
  selectedPath,
  modifiedPaths,
  showOwnerBadge = false,
  onSelect,
}: {
  files: RuleTreeItem[];
  selectedPath?: string;
  modifiedPaths?: Set<string>;
  showOwnerBadge?: boolean;
  onSelect: (file: RuleTreeItem) => void;
}) {
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState<'name' | 'path'>('name');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const grouped = useMemo(() => {
    const term = search.trim().toLowerCase();
    const map = new Map<string, { file: RuleTreeItem; title: string }[]>();
    for (const file of files) {
      const title = extractMarkdownTitle(file.path, file.content);
      if (term && !title.toLowerCase().includes(term) && !file.path.toLowerCase().includes(term)) {
        continue;
      }
      const category = classifyRulePath(file.path);
      const list = map.get(category) ?? [];
      list.push({ file, title });
      map.set(category, list);
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          COLLATOR.compare(order === 'name' ? a.title : a.file.path, order === 'name' ? b.title : b.file.path) ||
          COLLATOR.compare(a.file.path, b.file.path),
      );
    }
    return map;
  }, [files, search, order]);

  const setAllExpanded = (value: boolean) => {
    setExpanded(Object.fromEntries(DIRECTORY_ORDER.map(cat => [cat, value])));
  };

  return (
    <nav aria-label="規範檔案目錄" className="rules-files">
      <div className="rules-directory-tools">
        <input
          className="input"
          placeholder="篩選標題或路徑..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select
          className="select"
          aria-label="目錄排序"
          value={order}
          onChange={e => setOrder(e.target.value === 'path' ? 'path' : 'name')}
        >
          <option value="name">依標題排序</option>
          <option value="path">依路徑排序</option>
        </select>
        <div className="rules-directory-tools-row">
          <button type="button" className="btn btn-sm" onClick={() => setAllExpanded(true)}>
            展開全部
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setAllExpanded(false)}>
            摺疊全部
          </button>
        </div>
      </div>

      <div className="rules-directory-scroll">
        {grouped.size === 0 ? (
          <p className="muted" style={{ padding: '12px', fontSize: 12.5, margin: 0 }}>
            找不到符合篩選條件的規範檔案。
          </p>
        ) : (
          DIRECTORY_ORDER.map(category => {
            const entries = grouped.get(category);
            if (!entries || entries.length === 0) return null;
            const hasSelected = entries.some(item => item.file.path === selectedPath);
            const open =
              Boolean(search.trim()) ||
              (expanded[category] ?? (hasSelected || category === '規範入口' || category === '規範正文'));
            return (
              <div className="rules-directory-group" key={category}>
                <button
                  type="button"
                  className="rules-group-toggle"
                  aria-expanded={open}
                  onClick={() => setExpanded(prev => ({ ...prev, [category]: !open }))}
                >
                  <ChevronRight size={14} />
                  <span>{category}</span>
                  <span className="rules-group-count">{entries.length}</span>
                </button>
                {open ? (
                  <ul className="rules-directory-list">
                    {entries.map(({ file, title }) => {
                      const isSelected = selectedPath === file.path;
                      const isModified = Boolean(modifiedPaths?.has(file.path));
                      return (
                        <li key={file.path}>
                          <button
                            type="button"
                            className={`rules-file-item ${isSelected ? 'selected' : ''}`}
                            aria-pressed={isSelected}
                            title={file.path}
                            onClick={() => onSelect(file)}
                          >
                            <span className="rules-file-label">{order === 'path' ? file.path : title}</span>
                            {isModified ? <span className="rules-modified-dot" title="已相對於內建範本修改" /> : null}
                            {showOwnerBadge && file.owner ? (
                              <span className={`rules-owner-chip ${file.owner}`}>
                                {file.owner === 'project' ? '專案' : '通用'}
                              </span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </nav>
  );
}
