/**
 * @file One-click copy button with instant check feedback and LAN HTTP clipboard fallback.
 */
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { copyToClipboard } from '../platform/clipboard.ts';
import { useWorkspace } from '../state/workspace-context.tsx';

export function CopyButton({
  text,
  label,
  title,
  toastMessage,
  variant = 'default',
  size = 'sm',
}: {
  text: string;
  label?: string;
  title?: string;
  toastMessage?: string;
  variant?: 'default' | 'primary' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const { notify } = useWorkspace();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      notify(toastMessage ?? '已複製到剪貼簿', 'success');
      setTimeout(() => setCopied(false), 1500);
    } else {
      notify('複製失敗，請手動選取文字複製', 'error');
    }
  };

  const cls = [
    'btn',
    variant === 'primary' ? 'btn-primary' : variant === 'ghost' ? 'btn-ghost' : '',
    size === 'sm' ? 'btn-sm' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type="button" className={cls} onClick={handleCopy} title={title ?? '複製'}>
      {copied ? <Check size={13} /> : <Copy size={13} />}
      {label ? <span>{copied ? '已複製' : label}</span> : null}
    </button>
  );
}
