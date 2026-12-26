'use client';

import { useEffect, useRef, useState } from 'react';
import type { FeedbackNote } from '@/lib/feedback';
import { stamp, timelineGroups } from '@/lib/feedback-ui';
import { Icon } from './Icon';
import css from './feedback.module.css';

type Props = {
    notes: FeedbackNote[];
    duration: number;
    guide: boolean;
    expanded: boolean;
    compact: boolean;
    onOpen: () => void;
    onAdd: (at?: number) => void;
    onSelect: (notes: FeedbackNote[]) => void;
};

export function FeedbackRail({ notes, duration, guide, expanded, compact, onOpen, onAdd, onSelect }: Props) {
    const track = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const el = track.current;
        if (!el || compact) return;
        const observer = new ResizeObserver(() => setWidth(el.clientWidth));
        observer.observe(el);
        return () => observer.disconnect();
    }, [compact]);

    const count = notes.filter(n => !n.removed).length;
    const title = '留言板' + (count ? ' · ' + count + ' 則留言' : '') + (guide ? ' · 有觀看說明' : '');
    const trigger = (
        <button type="button" className={css.trigger} aria-label={title} aria-expanded={expanded}
            title={title} data-testid="feedback-open" onClick={onOpen}>
            <Icon name={guide ? 'pin' : 'comment'} size={14} />
            {compact && guide ? '觀看說明' : '留言'}{compact && !!count && <b>{count}</b>}
        </button>
    );
    if (compact) return <div data-feedback-ui="" data-ui-element="" className={css.compact}>{trigger}</div>;
    const max = Math.round(duration * 1000);
    const groups = timelineGroups(notes, max, width);
    return (
        <div className={css.rail} data-feedback-ui="" data-ui-element="" role="group" aria-label="影片留言時間軸">
            {trigger}
            <div ref={track} className={css.track}>
                <button type="button" className={css.lane} data-testid="feedback-lane" title="選取時間留言" aria-label="在指定時間留言"
                    onClick={event => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        const ratio = (event.clientX - rect.left) / rect.width;
                        onAdd(event.detail && max > 0 && Number.isFinite(max) ?
                            Math.round(Math.max(0, Math.min(1, ratio)) * max) : undefined);
                    }} />
                {!groups.length && <button type="button" className={css.hint} onClick={onOpen}>
                    {guide ? '觀看說明' : count ? count + ' 則留言' : '開啟留言板'}
                </button>}
                {groups.map(group => {
                    const first = group.notes[0];
                    const count = group.notes.length;
                    const drawing = group.notes.some(n => n.ink);
                    const label = stamp(group.atMs) + ' · ' + (count > 1 ? count + ' 則留言' :
                        first.name + ' ' + (first.text || '畫記').slice(0,64));
                    return <button type="button" data-testid="feedback-marker" className={css.marker}
                        title={label} aria-label={label} data-done={group.notes.every(n => n.resolved)}
                        style={{left: (100 * group.atMs / max) + '%'}} key={first.id}
                        onClick={() => onSelect(group.notes)}>
                        <span>{count > 1 ? (count > 99 ? '99+' : count) : drawing ?
                            <Icon name="pen" size={12}/> : <Icon name="comment" size={11}/>}</span>
                    </button>;
                })}
            </div>
            <button type="button" title="標記此刻" aria-label="標記此刻" data-testid="feedback-now"
                className={css.now} onClick={() => onAdd()}><Icon name="plus" size={15}/></button>
        </div>
    );
}
