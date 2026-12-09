/**
 * @file Click-to-pick option cards for a proposal version's choice questions. Pending versions let the reviewer
 * pick (single or multi per question); decided versions show what was picked. Images attached to an option
 * (attachment `candidate` = option id) render inside its card and page through the shared MediaViewer.
 */
import { Check } from 'lucide-react';
import type { NodeAttachment } from '../../shared/domain/node.ts';
import type { ProposalVersion } from '../../shared/domain/writeback.ts';
import { type MediaItem, mediaKind } from './MediaViewer.tsx';

export type ChoicePicks = Record<string, string[]>;

const assetUrl = (att: NodeAttachment) =>
  `/api/assets/file?path=${encodeURIComponent(att.storagePath)}&name=${encodeURIComponent(att.name)}`;

/** Option ids across every question; attachments tagged with one of them belong to the option cards. */
export function choiceOptionIds(version: Pick<ProposalVersion, 'choices'>): Set<string> {
  return new Set((version.choices ?? []).flatMap(c => c.options.map(o => o.id)));
}

export function ProposalChoices({
  version,
  picks,
  onChange,
  openViewer,
}: {
  version: ProposalVersion;
  picks: ChoicePicks;
  onChange?: (next: ChoicePicks) => void;
  openViewer: (items: MediaItem[], index: number) => void;
}) {
  const choices = version.choices ?? [];
  if (choices.length === 0) return null;
  const editable = version.state === 'pending' && Boolean(onChange);
  const shown = editable ? picks : (version.selections ?? {});

  // Every option image in display order, so the viewer pages A → B → C for side-by-side comparison.
  const optionMedia: { optionKey: string; att: NodeAttachment }[] = [];
  for (const choice of choices) {
    for (const option of choice.options) {
      for (const att of version.attachments) {
        if (att.candidate === option.id) optionMedia.push({ optionKey: `${choice.id}/${option.id}`, att });
      }
    }
  }
  const viewerItems: MediaItem[] = optionMedia.map(({ att }) => ({
    url: assetUrl(att),
    name: att.name,
    mime: att.mime,
    size: att.size,
  }));

  const toggle = (choiceId: string, optionId: string, multi: boolean) => {
    if (!editable || !onChange) return;
    const current = picks[choiceId] ?? [];
    let next: string[];
    if (multi) next = current.includes(optionId) ? current.filter(id => id !== optionId) : [...current, optionId];
    else next = current.length === 1 && current[0] === optionId ? [] : [optionId];
    onChange({ ...picks, [choiceId]: next });
  };

  return (
    <div className="proposal-choices">
      {choices.map(choice => {
        const picked = shown[choice.id] ?? [];
        return (
          <div key={choice.id} className="proposal-choice">
            <div className="proposal-choice-title">
              {choice.title}
              <span className="muted">{choice.multi ? '（可多選）' : '（單選）'}</span>
              {editable && picked.length === 0 ? <span className="badge pending">尚未點選</span> : null}
            </div>
            <div className="proposal-choice-options">
              {choice.options.map(option => {
                const isPicked = picked.includes(option.id);
                const media = optionMedia
                  .map((m, index) => ({ ...m, index }))
                  .filter(m => m.optionKey === `${choice.id}/${option.id}`);
                const className = [
                  'proposal-option',
                  isPicked ? 'picked' : '',
                  editable ? 'editable' : '',
                  !editable && picked.length > 0 && !isPicked ? 'dimmed' : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  // biome-ignore lint/a11y/useAriaPropsSupportedByRole: role is radio or checkbox (computed), both support aria-checked
                  <div
                    key={option.id}
                    className={className}
                    role={choice.multi ? 'checkbox' : 'radio'}
                    aria-checked={isPicked}
                    aria-disabled={!editable}
                    tabIndex={editable ? 0 : undefined}
                    onClick={() => toggle(choice.id, option.id, choice.multi)}
                    onKeyDown={e => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        toggle(choice.id, option.id, choice.multi);
                      }
                    }}
                  >
                    <div className="proposal-option-head">
                      <span className={choice.multi ? 'proposal-option-mark square' : 'proposal-option-mark'}>
                        {isPicked ? <Check size={13} /> : null}
                      </span>
                      <span className="proposal-option-id mono">{option.id}</span>
                      <span className="proposal-option-label">{option.label}</span>
                    </div>
                    {media.length > 0 ? (
                      <div className="proposal-option-media">
                        {media.map(({ att, index }) => {
                          const kind = mediaKind(att);
                          return (
                            <button
                              key={att.id}
                              type="button"
                              className={
                                kind === 'video' ? 'media-thumb-button media-thumb-video' : 'media-thumb-button'
                              }
                              title={`${att.name}（點擊放大，←/→ 比較各方案）`}
                              onClick={e => {
                                e.stopPropagation();
                                openViewer(viewerItems, index);
                              }}
                            >
                              {kind === 'video' ? (
                                <video className="media-thumb" src={assetUrl(att)} preload="metadata" muted />
                              ) : kind === 'image' ? (
                                <img className="media-thumb" src={assetUrl(att)} alt={att.name} />
                              ) : (
                                <span className="proposal-option-file">{att.name}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
