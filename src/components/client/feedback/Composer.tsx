import type { FeedbackInk } from '@/lib/feedback-ink';
import { FEEDBACK_GUIDE_LIMIT, FEEDBACK_NAME_LIMIT, FEEDBACK_TEXT_LIMIT } from '@/lib/feedback';
import { stamp } from '@/lib/feedback-ui';
import { Icon } from './Icon';
import css from './feedback.module.css';

export type Draft = {
    kind: 'new' | 'reply' | 'edit' | 'guide';
    id: string;
    name: string;
    text: string;
    target?: string;
    updatedAt?: number;
    parentId?: string;
    timed?: boolean;
    anchor?: number;
    ink?: FeedbackInk;
};

export function Composer({ draft, busy, onChange, onCancel, onSubmit, onDraw }: {
    draft: Draft; busy: boolean;
    onChange: (next: Draft) => void;
    onCancel: () => void; onSubmit: () => void; onDraw: () => void;
}) {
    const { kind, name, text, anchor, timed, ink } = draft;
    const isNew = kind === 'new';
    const identify = isNew || kind === 'reply';
    const guide = kind === 'guide';
    const canSend = (guide || !!text.trim() || !!ink) && (!identify || !!name.trim());
    const max = guide ? FEEDBACK_GUIDE_LIMIT : FEEDBACK_TEXT_LIMIT;
    const title = { new: '新增留言', reply: '回覆 ' + draft.target, guide: '置頂觀看說明', edit: '編輯文字' }[kind];
    return (
        <form className={css.form} onSubmit={e => {
            e.preventDefault();
            if (!busy && canSend) onSubmit();
        }} onKeyDown={e => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.requestSubmit();
            }
        }}>
            <fieldset disabled={busy}>
                <div className={css.composeHead}>
                    <strong>{title}</strong>
                    <button type="button" data-testid="feedback-cancel" onClick={onCancel}>取消</button>
                </div>
                {identify && <input value={name} type="text" data-testid="feedback-name"
                    required maxLength={FEEDBACK_NAME_LIMIT} autoComplete="nickname"
                    placeholder="你的名字或暱稱" aria-label="你的名字或暱稱"
                    onChange={e => onChange({ ...draft, name:e.target.value })}/>}
                {isNew && <div className={css.anchor}>
                    <label title={ink ? '畫記需要保留時間' : '取消勾選就能評論整段影片'}>
                        <input type="checkbox" data-testid="feedback-timed" checked={!!timed}
                            disabled={!!ink || anchor === undefined}
                            onChange={e => onChange({ ...draft, timed:e.target.checked })}/>
                        {timed && anchor !== undefined ? stamp(anchor) : '整段影片'}
                    </label>
                    <button type="button" data-testid="feedback-draw" disabled={anchor === undefined}
                        onClick={onDraw}><Icon name="pen" size={14}/>{ink ? '修改畫記' : '在畫面上畫'}</button>
                    {ink && <button type="button" onClick={() => onChange({ ...draft, ink:undefined })}
                        aria-label="移除畫記"><Icon name="close" size={15}/></button>}
                </div>}
                <textarea data-testid={guide ? 'feedback-guide-input' : 'feedback-text'}
                    aria-label={guide ? '觀看說明' : '留言內容'} value={text}
                    rows={guide ? 5 : 3} maxLength={max} required={!guide && !ink}
                    placeholder={guide ? '告訴大家這次要看哪裡、從哪個段落開始…' :
                        ink ? '補充畫記說明（選填）' : kind === 'reply' ? '寫下回覆…' :
                        timed ? '這個畫面有什麼想調整的地方？' : '寫下你的想法…'}
                    onChange={e => onChange({ ...draft, text:e.target.value })}/>
                <div className={css.sendRow}>
                    <small>{text.length > max * .8 ? text.length + ' / ' + max :
                        guide ? '所有觀眾都會看到' : '同一分享頁的觀眾可見'}</small>
                    <button type="submit" className={css.primary} disabled={!canSend || busy}
                        data-testid={guide ? 'feedback-guide-save' : 'feedback-submit'}>
                        <Icon name={identify ? 'send' : 'check'} size={15}/>
                        {busy ? '儲存中…' : guide && !text.trim() ? '移除說明' : identify ? '送出' : '儲存'}
                    </button>
                </div>
            </fieldset>
        </form>
    );
}
