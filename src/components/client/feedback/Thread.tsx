import { useState } from 'react';
import type { FeedbackNote } from '@/lib/feedback';
import { stamp } from '@/lib/feedback-ui';
import { Icon } from './Icon';
import css from './feedback.module.css';

type Actions = {
    author: boolean;
    busy: boolean;
    onJump: (row: FeedbackNote) => void;
    onEdit: (row: FeedbackNote) => void;
    onReply: (row: FeedbackNote) => void;
    onRemove: (row: FeedbackNote) => void;
    onResolve: (row: FeedbackNote) => void;
};

const date = new Intl.DateTimeFormat('zh-TW', {
    month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});

function Entry({ row, ops }: { row: FeedbackNote; ops: Actions }) {
    const [menu, setMenu] = useState<'menu' | 'confirm'>();
    if (row.removed) return <div className={css.tomb}>這則留言已刪除</div>;
    const { busy } = ops;
    const root = !row.parentId;
    return <div className={root ? css.entry : css.reply}>
        <div className={css.byline}>
            <span className={css.portrait} aria-hidden="true">{Array.from(row.name)[0]}</span>
            <strong title={row.name}>{row.name}</strong>
            {row.author && <span className={css.author}>作者</span>}
            <time dateTime={new Date(row.createdAt).toISOString()}
                title={new Date(row.createdAt).toLocaleString('zh-TW')}>{date.format(row.createdAt)}</time>
            {(row.mine || ops.author) && <button type="button" aria-label="留言選項" aria-expanded={!!menu}
                className={css.more} data-testid="feedback-menu"
                disabled={busy} onClick={() => setMenu(menu ? undefined : 'menu')}><Icon name="menu"/></button>}
        </div>
        {menu && <div className={css.actions}>
            {menu === 'menu' && row.mine && <button type="button" data-testid="feedback-edit" onClick={() => {
                setMenu(undefined); ops.onEdit(row);
            }} disabled={busy}>編輯文字</button>}
            {menu === 'confirm' && <span>確定要刪除這則留言？</span>}
            <button type="button" className={css.danger} disabled={busy}
                data-testid={menu === 'confirm' ? 'feedback-confirm-remove' : 'feedback-remove'}
                onClick={() => {
                    if (menu === 'menu') return setMenu('confirm');
                    setMenu(undefined); ops.onRemove(row);
                }}>{menu === 'confirm' ? '確認刪除' : '刪除'}</button>
            <button type="button" onClick={() => setMenu(undefined)}>取消</button>
        </div>}
        {root && <div className={css.meta}>
            {row.atMs !== null ? <button type="button" data-testid="feedback-time" title="暫停並跳至此刻"
                onClick={() => ops.onJump(row)}><Icon name="time" size={13}/>{stamp(row.atMs)}</button> :
                <span>整段影片</span>}
            {row.ink && <button type="button" data-testid="feedback-ink-view"
                onClick={() => ops.onJump(row)}><Icon name="pen" size={13}/>看畫記</button>}
            {row.resolved && <span className={css.resolved}><Icon name="check" size={13}/>已處理</span>}
        </div>}
        {row.text && <p dir="auto" className={css.message}>{row.text}</p>}
    </div>;
}

export function Thread({ row, replies, selected, ops }: {
    row: FeedbackNote; replies: FeedbackNote[]; selected: boolean; ops: Actions;
}) {
    return (
        <article className={css.thread} data-testid="feedback-note" data-note-id={row.id}
            data-selected={selected} data-done={row.resolved}>
            <Entry row={row} ops={ops}/>
            {replies.map(reply => <Entry key={reply.id} row={reply} ops={ops}/>)}
            {!row.removed && <div className={css.threadActions}>
                <button type="button" data-testid="feedback-reply" onClick={() => ops.onReply(row)}
                    disabled={ops.busy}><Icon name="reply" size={14}/>回覆</button>
                {ops.author && <button type="button" disabled={ops.busy} data-testid="feedback-resolve"
                    onClick={() => ops.onResolve(row)}><Icon name="check" size={14}/>
                    {row.resolved ? '重新開啟' : '標記已處理'}</button>}
            </div>}
        </article>
    );
}
