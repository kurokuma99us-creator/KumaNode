/**
 * @file In-page lightbox for proposal / node attachments: images (fit or 1:1), video, audio, Markdown / text /
 * JSON previews, with ←/→ paging, swipe, thumbnail strip and Esc to close. Other types fall back to download.
 */
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MarkdownView } from './MarkdownView.tsx';

export type MediaItem = { url: string; name: string; mime?: string; size?: number };
export type MediaKind = 'image' | 'video' | 'audio' | 'markdown' | 'text' | 'other';

const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const VIDEO_EXT = /\.(mp4|webm)$/i;
const AUDIO_EXT = /\.(mp3|ogg|wav|m4a)$/i;
const MARKDOWN_EXT = /\.(md|markdown)$/i;
const TEXT_EXT = /\.(txt|json|log|csv|atlas|xml|ya?ml|ts|tsx|js|mjs|css)$/i;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** Classifies an attachment by stored MIME, falling back to its file extension. */
export function mediaKind(item: Pick<MediaItem, 'mime' | 'name'>): MediaKind {
  const mime = (item.mime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const name = item.name;
  if (/^image\/(png|jpeg|webp|gif)$/.test(mime) || IMAGE_EXT.test(name)) return 'image';
  if (mime.startsWith('video/') || VIDEO_EXT.test(name)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXT.test(name)) return 'audio';
  if (mime === 'text/markdown' || MARKDOWN_EXT.test(name)) return 'markdown';
  if (mime.startsWith('text/') || mime === 'application/json' || TEXT_EXT.test(name)) {
    return mime === 'text/html' ? 'other' : 'text';
  }
  return 'other';
}

/** True when the viewer can show the item in-page (everything except the download fallback). */
export function isPreviewable(item: Pick<MediaItem, 'mime' | 'name'>): boolean {
  return mediaKind(item) !== 'other';
}

/** Small state hook: `open(items, index)` shows the viewer; render `viewer` once in the component tree. */
export function useMediaViewer(): { open: (items: MediaItem[], index: number) => void; viewer: ReactNode } {
  const [state, setState] = useState<{ items: MediaItem[]; index: number } | null>(null);
  const open = useCallback((items: MediaItem[], index: number) => {
    if (items.length > 0) setState({ items, index: Math.max(0, Math.min(index, items.length - 1)) });
  }, []);
  // Portal to <body> so ancestor styles (e.g. `.md-body img`) and transformed containers can't affect the overlay.
  const viewer = state
    ? createPortal(
        <MediaViewer
          items={state.items}
          index={state.index}
          onIndexChange={index => setState(prev => (prev ? { ...prev, index } : prev))}
          onClose={() => setState(null)}
        />,
        document.body,
      )
    : null;
  return { open, viewer };
}

function TextPreview({ item, markdown }: { item: MediaItem; markdown: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setText(null);
    setError('');
    if (item.size !== undefined && item.size > MAX_TEXT_BYTES) {
      setError('檔案超過 2 MB，請下載查看');
      return;
    }
    fetch(item.url, { credentials: 'same-origin' })
      .then(async res => {
        if (!res.ok) throw new Error(`讀取失敗（HTTP ${res.status}）`);
        const body = await res.text();
        if (!cancelled) setText(body.length > MAX_TEXT_BYTES ? `${body.slice(0, MAX_TEXT_BYTES)}\n…（已截斷）` : body);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [item.url, item.size]);

  if (error) return <div className="media-viewer-fallback">{error}</div>;
  if (text === null) return <div className="media-viewer-fallback muted">載入中…</div>;
  return (
    <div className="media-viewer-doc" onClick={e => e.stopPropagation()}>
      {markdown ? <MarkdownView content={text} /> : <pre className="mono">{text}</pre>}
    </div>
  );
}

function Thumb({ item }: { item: MediaItem }) {
  const kind = mediaKind(item);
  if (kind === 'image') return <img src={item.url} alt={item.name} />;
  const label = kind === 'video' ? '影片' : kind === 'audio' ? '音訊' : kind === 'other' ? '檔案' : '文件';
  return (
    <span className="media-viewer-thumb-label">
      <FileText size={14} />
      {label}
    </span>
  );
}

export function MediaViewer({
  items,
  index,
  onIndexChange,
  onClose,
}: {
  items: MediaItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const item = items[index];
  // 1:1 zoom is remembered per index so paging always starts fitted to the viewport.
  const [actualSizeIndex, setActualSizeIndex] = useState<number | null>(null);
  const actualSize = actualSizeIndex === index;
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const count = items.length;

  const go = useCallback(
    (delta: number) => {
      if (count < 2) return;
      onIndexChange((index + delta + count) % count);
    },
    [count, index, onIndexChange],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [go, onClose]);

  if (!item) return null;
  const kind = mediaKind(item);

  let body: ReactNode;
  if (kind === 'image') {
    body = (
      <img
        key={item.url}
        className={actualSize ? 'media-viewer-img actual' : 'media-viewer-img'}
        src={item.url}
        alt={item.name}
        title={actualSize ? '點擊縮放至視窗' : '點擊看原尺寸'}
        onClick={e => {
          e.stopPropagation();
          setActualSizeIndex(actualSize ? null : index);
        }}
      />
    );
  } else if (kind === 'video') {
    body = (
      // biome-ignore lint/a11y/useMediaCaption: user-uploaded review footage has no caption track
      <video
        key={item.url}
        className="media-viewer-video"
        src={item.url}
        controls
        autoPlay
        playsInline
        onClick={e => e.stopPropagation()}
      />
    );
  } else if (kind === 'audio') {
    body = (
      <div className="media-viewer-fallback" onClick={e => e.stopPropagation()}>
        <div style={{ marginBottom: 12 }}>{item.name}</div>
        {/* biome-ignore lint/a11y/useMediaCaption: user-uploaded audio has no caption track */}
        <audio key={item.url} src={item.url} controls autoPlay />
      </div>
    );
  } else if (kind === 'markdown' || kind === 'text') {
    body = <TextPreview item={item} markdown={kind === 'markdown'} />;
  } else {
    body = (
      <div className="media-viewer-fallback" onClick={e => e.stopPropagation()}>
        <div style={{ marginBottom: 12 }}>這種檔案無法在頁面內預覽。</div>
        <a className="btn btn-primary" href={item.url} download={item.name}>
          <Download size={14} /> 下載 {item.name}
        </a>
      </div>
    );
  }

  return (
    <div
      className="media-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      onClick={onClose}
      onPointerDown={e => {
        swipeStart.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={e => {
        const start = swipeStart.current;
        swipeStart.current = null;
        if (!start || e.pointerType === 'mouse') return;
        const dx = e.clientX - start.x;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - start.y) * 1.5) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="media-viewer-top" onClick={e => e.stopPropagation()}>
        <span className="media-viewer-title" title={item.name}>
          {item.name}
          {item.size !== undefined ? (
            <span className="muted"> · {Math.max(1, Math.round(item.size / 1024))} KB</span>
          ) : null}
        </span>
        <span className="row" style={{ gap: 6 }}>
          {count > 1 ? (
            <span className="muted mono">
              {index + 1} / {count}
            </span>
          ) : null}
          {kind !== 'other' ? (
            <a className="btn btn-sm btn-ghost" href={item.url} target="_blank" rel="noreferrer" title="新分頁開啟">
              <ExternalLink size={14} />
            </a>
          ) : null}
          <a className="btn btn-sm btn-ghost" href={item.url} download={item.name} title="下載">
            <Download size={14} />
          </a>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} title="關閉（Esc）">
            <X size={16} />
          </button>
        </span>
      </div>

      <div className={actualSize ? 'media-viewer-stage scroll' : 'media-viewer-stage'}>{body}</div>

      {count > 1 ? (
        <>
          <button
            type="button"
            className="media-viewer-nav prev"
            onClick={e => {
              e.stopPropagation();
              go(-1);
            }}
            title="上一個（←）"
          >
            <ChevronLeft size={28} />
          </button>
          <button
            type="button"
            className="media-viewer-nav next"
            onClick={e => {
              e.stopPropagation();
              go(1);
            }}
            title="下一個（→）"
          >
            <ChevronRight size={28} />
          </button>
          <div className="media-viewer-strip" onClick={e => e.stopPropagation()}>
            {items.map((it, i) => (
              <button
                key={`${it.url}-${i}`}
                type="button"
                className={i === index ? 'media-viewer-thumb active' : 'media-viewer-thumb'}
                onClick={() => onIndexChange(i)}
                title={it.name}
              >
                <Thumb item={it} />
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
