/**
 * @file Lightweight selective highlight.js syntax highlighter returning safe React nodes for Markdown code fences.
 */
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import plaintext from 'highlight.js/lib/languages/plaintext';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { createElement, type ReactNode } from 'react';

hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('css', css);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('python', python);
hljs.registerLanguage('plaintext', plaintext);

hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['js', 'jsx', 'mjs', 'cjs'], { languageName: 'javascript' });
hljs.registerAliases(['sh', 'shell', 'zsh'], { languageName: 'bash' });
hljs.registerAliases(['ps1', 'pwsh'], { languageName: 'powershell' });
hljs.registerAliases(['html', 'svg'], { languageName: 'xml' });
hljs.registerAliases(['cs'], { languageName: 'csharp' });
hljs.registerAliases(['yml'], { languageName: 'yaml' });
hljs.registerAliases(['py'], { languageName: 'python' });
hljs.registerAliases(['md'], { languageName: 'markdown' });
hljs.registerAliases(['txt', 'text'], { languageName: 'plaintext' });

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseHighlightedHtmlToReact(html: string): ReactNode[] {
  const root: ReactNode[] = [];
  const stack: { className: string; children: ReactNode[] }[] = [];
  const tagRe = /<span class="([^"]+)">|<\/span>/g;
  let lastIndex = 0;
  let keySeq = 0;

  const currentChildren = () => stack[stack.length - 1]?.children ?? root;

  let match = tagRe.exec(html);
  while (match !== null) {
    if (match.index > lastIndex) {
      currentChildren().push(decodeHtmlEntities(html.slice(lastIndex, match.index)));
    }
    if (match[1] !== undefined) {
      stack.push({ className: match[1], children: [] });
    } else {
      const popped = stack.pop();
      if (popped) {
        currentChildren().push(createElement('span', { key: keySeq++, className: popped.className }, popped.children));
      }
    }
    lastIndex = tagRe.lastIndex;
    match = tagRe.exec(html);
  }

  if (lastIndex < html.length) {
    currentChildren().push(decodeHtmlEntities(html.slice(lastIndex)));
  }
  while (stack.length > 0) {
    const popped = stack.pop();
    if (popped) {
      currentChildren().push(createElement('span', { key: keySeq++, className: popped.className }, popped.children));
    }
  }
  return root;
}

/**
 * Highlights a fenced code block into React nodes if `rawLang` matches a registered language or alias; otherwise returns `null`.
 */
export function highlightCodeNodes(code: string, rawLang?: string): { nodes: ReactNode[]; language: string } | null {
  const lang = (rawLang ?? '').trim().toLowerCase();
  if (!lang || !hljs.getLanguage(lang)) {
    return null;
  }
  const result = hljs.highlight(code, { language: lang, ignoreIllegals: true });
  return { nodes: parseHighlightedHtmlToReact(result.value), language: lang };
}
