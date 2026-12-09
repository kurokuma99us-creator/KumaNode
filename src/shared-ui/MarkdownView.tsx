/**
 * @file Rich Markdown renderer supporting GFM tables, task lists, heading anchor IDs, and syntax-highlighted code blocks.
 */
import { Children, isValidElement, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { slugifyHeading } from '../../shared/proposal-format.ts';
import { highlightCodeNodes } from './code-highlight.ts';
import { CopyButton } from './CopyButton.tsx';
import { type MediaItem, useMediaViewer } from './MediaViewer.tsx';
import { reachableUrl } from './reachable-url.ts';

const BARE_URL_RE = /^https?:\/\/[^\s`<>]+$/i;
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?/g;

/** Collects every Markdown image so clicking one can page through all of them in the viewer. */
function collectMarkdownImages(content: string): MediaItem[] {
  const items: MediaItem[] = [];
  for (const match of content.matchAll(MARKDOWN_IMAGE)) {
    const url = match[2] ?? '';
    if (!url) continue;
    const name = match[1] || decodeURIComponent(url.split(/[?#]/)[0]?.split('/').pop() ?? url);
    items.push({ url, name, mime: 'image/png' });
  }
  return items;
}

function extractReactText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractReactText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractReactText(node.props.children);
  }
  return '';
}

export function MarkdownView({
  content,
  headingIdPrefix,
  className,
}: {
  content: string;
  headingIdPrefix?: string;
  className?: string;
}) {
  const { open: openViewer, viewer } = useMediaViewer();
  if (!content.trim()) {
    return <p className="muted">（尚無內容）</p>;
  }
  let imageItems: MediaItem[] | null = null;
  const openImage = (src: string, alt: string) => {
    imageItems ??= collectMarkdownImages(content);
    const index = imageItems.findIndex(it => it.url === src);
    if (index >= 0) openViewer(imageItems, index);
    else openViewer([{ url: src, name: alt || src, mime: 'image/png' }], 0);
  };

  const slugCounts = new Map<string, number>();
  const nextHeadingId = (children: ReactNode): string | undefined => {
    if (!headingIdPrefix) return undefined;
    const base = slugifyHeading(extractReactText(children));
    const count = slugCounts.get(base) ?? 0;
    slugCounts.set(base, count + 1);
    const slug = count > 0 ? `${base}-${count}` : base;
    return `${headingIdPrefix}-${slug}`;
  };

  return (
    <div className={className ? `md-body ${className}` : 'md-body'}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 id={nextHeadingId(children)}>{children}</h1>,
          h2: ({ children }) => <h2 id={nextHeadingId(children)}>{children}</h2>,
          h3: ({ children }) => <h3 id={nextHeadingId(children)}>{children}</h3>,
          table: ({ children }) => (
            <div className="md-table-wrap">
              <table>{children}</table>
            </div>
          ),
          img: ({ src, alt }) => {
            const url = typeof src === 'string' ? src : '';
            return (
              <img
                className="md-image"
                src={url}
                alt={alt ?? ''}
                title="點擊在頁面內查看"
                onClick={() => url && openImage(url, alt ?? '')}
              />
            );
          },
          a: ({ href, children }) => {
            const isExternal = Boolean(href && /^https?:\/\//i.test(href));
            return (
              <a
                href={href ? reachableUrl(href) : href}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noreferrer' : undefined}
              >
                {children}
              </a>
            );
          },
          code: ({ className: codeClass, children }) => {
            // Agents often wrap Demo links in backticks; a code span holding just a URL is still a link.
            const text = extractReactText(children);
            if (!codeClass && BARE_URL_RE.test(text)) {
              return (
                <a href={reachableUrl(text)} target="_blank" rel="noreferrer">
                  <code>{text}</code>
                </a>
              );
            }
            return <code className={codeClass}>{children}</code>;
          },
          pre: ({ children }) => {
            const firstChild = Children.toArray(children)[0];
            let rawLang = '';
            let rawCode = extractReactText(children);
            if (isValidElement<{ className?: string; children?: ReactNode }>(firstChild)) {
              const langMatch = /language-([\w-]+)/.exec(firstChild.props.className ?? '');
              rawLang = langMatch?.[1] ?? '';
              rawCode = extractReactText(firstChild.props.children);
            }
            const cleanCode = rawCode.replace(/\n$/, '');
            const highlighted = highlightCodeNodes(cleanCode, rawLang);
            const displayLang = rawLang || 'text';

            return (
              <div className="md-code-block">
                <div className="md-code-header">
                  <span className="md-code-lang mono">{displayLang}</span>
                  <CopyButton text={cleanCode} label="複製" variant="ghost" />
                </div>
                <pre>
                  <code className={highlighted ? 'hljs' : undefined}>
                    {highlighted ? highlighted.nodes : cleanCode}
                  </code>
                </pre>
              </div>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
      {viewer}
    </div>
  );
}
