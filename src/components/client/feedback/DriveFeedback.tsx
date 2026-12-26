'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { useStore } from '@/store/useStore';
import type { FeedbackNote } from '@/lib/feedback';
import type { FeedbackInk } from '@/lib/feedback-ink';
import { stamp, threads } from '@/lib/feedback-ui';
import { nickname, uniqueId, useFeedbackBoard } from './useFeedbackBoard';
import type { useProjectFeedback } from './useProjectFeedback';
import { captureTime, reviewAt } from './reviewPlayback';
import { Icon } from './Icon';
import { FeedbackRail } from './FeedbackRail';
import { Thread } from './Thread';
import { Composer, type Draft } from './Composer';
import css from './feedback.module.css';

const InkOverlay = dynamic(() => import('./InkOverlay').then(m => m.InkOverlay), { ssr:false });

export type FeedbackProps = {
    projectId: string;
    driveFileId: string;
    filename: string;
    duration: number;
    collapsed: boolean;
    slot: HTMLDivElement | null;
    onOpenChange: (open: boolean) => void;
};
type Overlay = { mode:'draw' | 'view'; ink?:FeedbackInk; label:string; caption?:string };
type Filter = 'all' | 'open' | 'done';
const filters: Record<Filter,string> = { all:'全部', open:'待處理', done:'已處理' };

function DriveFeedback({ projectId, driveFileId, filename, duration, collapsed, slot, onOpenChange, permission }:
    FeedbackProps & { permission: ReturnType<typeof useProjectFeedback> }) {
    const recording = useStore(s => s.isRecordingMode);
    const [open,setOpen] = useState(false);
    const [draft,setDraft] = useState<Draft>();
    const [overlay,setOverlay] = useState<Overlay>();
    const [filter,setFilter] = useState<Filter>('all');
    const [newest,setNewest] = useState(false);
    const [selected,select] = useState('');
    const [cluster,setCluster] = useState<string[]>();
    const [notice,setNotice] = useState('');
    const [seeking,setSeeking] = useState(false);
    const [peek,setPeek] = useState(false);
    const work = useRef<AbortController | null>(null);
    const panel = useRef<HTMLElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const visible = open && !overlay && !recording;
    const { board, call, refresh, error, saving, loading, clearWriteError } =
        useFeedbackBoard(projectId, driveFileId, visible, recording, permission.hide);
    const peeking = peek && !draft && !error && !notice && !seeking;
    const editing = !!draft;

    useEffect(() => {
        onOpenChange(open && !recording);
        return () => onOpenChange(false);
    },[open,recording,onOpenChange]);
    useEffect(() => {
        const off = useStore.subscribe((state,prev) => {
            if (state.isRecordingMode && !prev.isRecordingMode) {
                work.current?.abort();
                setSeeking(false); setOpen(false); setOverlay(undefined);
            }
        });
        return () => { off(); work.current?.abort(); };
    },[]);

    // Keep the editor visible above a phone keyboard without moving the canvas.
    useLayoutEffect(() => {
        const sheet = panel.current;
        const view = window.visualViewport;
        if (!visible || !sheet || !view) return;
        const resize = () => {
            sheet.style.setProperty('--view-height', view.height + 'px');
            sheet.style.setProperty('--view-top', view.offsetTop + 'px');
        };
        resize();
        view.addEventListener('resize',resize);
        view.addEventListener('scroll',resize);
        return () => {
            view.removeEventListener('resize',resize);
            view.removeEventListener('scroll',resize);
        };
    },[visible]);

    useLayoutEffect(() => {
        if (!visible) return;
        const region = list.current;
        if (!region) return;
        if (!selected) { region.scrollTop = 0; return; }
        const card = Array.from(region.querySelectorAll<HTMLElement>('[data-note-id]')).find(n => n.dataset.noteId === selected);
        if (card) region.scrollTop += card.getBoundingClientRect().top - region.getBoundingClientRect().top - 5;
    },[visible,selected,filter,newest,cluster,editing,peeking]);

    if (recording) return null;
    const busy = saving || seeking || permission.busy;
    const notes = board?.notes ?? [];
    const rows = threads(cluster ? notes.filter(n => cluster.includes(n.parentId || n.id)) : notes,filter,newest);
    const guide = board?.guide;
    const author = board?.canAuthor ?? false;
    const focused = notes.find(n => n.id === selected && !n.removed);

    function close() {
        work.current?.abort();
        setSeeking(false); setNotice(''); setOpen(false); setPeek(false);
    }
    function focusRow(id = '') {
        select(id); setFilter('all'); setCluster(undefined); setPeek(false);
    }
    async function move(ms: number, next?: Overlay) {
        if (busy) return;
        work.current?.abort();
        const controller = new AbortController();
        work.current = controller;
        setNotice(''); setSeeking(true);
        try {
            const ok = await reviewAt(driveFileId,ms,controller.signal,!!next);
            if (controller.signal.aborted || !ok) return;
            if (next) setOverlay(next);
            else if (window.matchMedia('(max-width: 900px), (max-height: 540px)').matches) setPeek(true);
        } catch (e) {
            if (!controller.signal.aborted) setNotice(e instanceof Error ? e.message : '無法讀取這個時間點。');
        } finally {
            if (!controller.signal.aborted) setSeeking(false);
        }
    }
    function jump(row: FeedbackNote) {
        if (row.atMs === null || busy) return;
        setOpen(true); focusRow(row.id);
        void move(row.atMs,row.ink ? {
            mode:'view', ink:row.ink, label:row.name + ' · ' + stamp(row.atMs), caption:row.text,
        } : undefined);
    }
    function mark(rows: FeedbackNote[]) {
        if (rows.length === 1) return jump(rows[0]);
        setOpen(true); setNotice(''); setFilter('all'); setPeek(false);
        setCluster(rows.map(n => n.id)); select('');
    }
    function add(at?: number, draw = false) {
        setOpen(true);
        if (draft || busy || !board) return;
        const anchor = at ?? captureTime(driveFileId);
        setNotice(''); focusRow();
        setDraft({ kind:'new', id:uniqueId(), name:nickname.load(), text:'', anchor, timed:anchor !== undefined });
        if (anchor === undefined && draw) setNotice('請先播放影片，再使用畫記。');
        if (anchor !== undefined && (draw || at !== undefined)) {
            void move(anchor, draw ? { mode:'draw', label:stamp(anchor) } : undefined);
        }
    }
    async function submit() {
        if (!draft || busy) return;
        const { id, name, text, parentId, updatedAt, kind, timed, ink, anchor } = draft;
        setNotice('');
        const done = await call(kind === 'guide' ? { action:'guide', text, updatedAt } :
            kind === 'edit' ? { action:'edit', text, updatedAt, id } :
                { action:'add', id, text, name, parentId:parentId ?? null, ink:ink ?? null,
                    atMs:timed && anchor !== undefined ? anchor : null });
        if (!done) return;
        if (kind === 'new' || kind === 'reply') nickname.save(name.trim());
        setDraft(undefined);
        focusRow(kind === 'guide' ? '' : parentId || id);
    }
    const ops = {
        author, busy:busy || !!draft, onJump:jump,
        onEdit: (row: FeedbackNote) => {
            select(row.parentId ?? row.id);
            setDraft({ kind:'edit', id:row.id, name:row.name, text:row.text,
                updatedAt:row.updatedAt, parentId:row.parentId ?? undefined, ink:row.ink ?? undefined });
        },
        onReply: (row: FeedbackNote) => {
            select(row.id);
            setDraft({ kind:'reply', id:uniqueId(), name:nickname.load(), text:'', parentId:row.id, target:row.name });
        },
        onResolve: (row:FeedbackNote) => void call({
            action:'resolve', id:row.id, updatedAt:row.updatedAt, resolved:!row.resolved,
        }),
        onRemove: (row:FeedbackNote) => void call({ action:'remove', id:row.id, updatedAt:row.updatedAt }),
    };
    const rail = <FeedbackRail notes={notes} guide={!!guide} duration={duration} compact={collapsed}
        expanded={open} onOpen={() => open ? close() : setOpen(true)} onSelect={mark} onAdd={add}/>;
    return <>
        {collapsed ? rail : slot && createPortal(rail,slot)}
        {overlay && <InkOverlay {...overlay} onCancel={() => setOverlay(undefined)}
            onDone={ink => {
                setDraft(previous => previous && { ...previous, timed:true, ink:ink ?? undefined });
                setOverlay(undefined);
            }}/>}
        {visible && (peeking && focused && focused.atMs !== null ? createPortal(
            <aside data-ui-element="" data-feedback-ui="" data-testid="feedback-panel" className={css.peek}>
                <button type="button" data-testid="feedback-return" onClick={() => setPeek(false)}>
                    <strong><Icon name="comment" size={14}/>{stamp(focused.atMs)} · {focused.name}</strong>
                    <span>{focused.text || '返回留言板'}</span>
                </button>
                <button type="button" data-testid="feedback-close" aria-label="關閉留言板"
                    onClick={close}><Icon name="close" size={18}/></button>
            </aside>,document.body) : createPortal(
            <aside className={css.panel} data-testid="feedback-panel" data-ui-element="" data-feedback-ui=""
                aria-label="影片留言板" ref={panel}
                onKeyDown={e => {
                    e.stopPropagation();
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing) close();
                }} onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
                onTouchStart={e => e.stopPropagation()}>
                <header className={css.head}>
                    <div className={css.title}>
                        <h2><Icon name="comment" size={19}/>留言板<span>{notes.filter(n => !n.removed).length}</span></h2>
                        <p title={filename}><Icon name="movie" size={14}/><span>{filename}</span></p>
                    </div>
                    <button type="button" data-testid="feedback-refresh" disabled={busy || loading}
                        aria-label="更新留言" title="更新留言" onClick={() => { setNotice(''); void refresh(); }}>
                        <Icon name="refresh" size={17}/>
                    </button>
                    <button type="button" data-testid="feedback-close" aria-label="關閉留言板" onClick={close}>
                        <Icon name="close" size={21}/>
                    </button>
                </header>
                {board && <div className={css.filters}>
                    {cluster ? <button type="button" className={css.clear} onClick={() => focusRow()}>
                        <Icon name="close" size={13}/>附近 {cluster.length} 則 · 返回全部</button> :
                        (Object.keys(filters) as Filter[]).map(key => <button key={key}
                            type="button" aria-pressed={key===filter} onClick={() => { select(''); setFilter(key); }}>
                            {filters[key]}</button>)}
                    <button type="button" className={css.sort} onClick={() => setNewest(!newest)}
                        title="切換留言排序">{newest ? '最新優先' : '依時間碼'}<Icon name="chevron" size={13}/></button>
                </div>}
                <div className={css.list} ref={list}>
                    {permission.settings?.canAuthor && <div className={css.authorSwitch}>
                        <span>已開放此專案的影片留言</span>
                        <button type="button" data-testid="feedback-disable" disabled={busy || !!draft}
                            onClick={permission.toggle}>關閉留言</button>
                    </div>}
                    {(guide || author) && !cluster && <section className={css.guide}>
                        <div><Icon name="pin" size={15}/><strong>觀看說明</strong>
                            {author && <button type="button" data-testid="feedback-guide-edit" disabled={!!draft || busy}
                                onClick={() => setDraft({ kind:'guide', name:'', id:'', text:guide?.text || '',
                                    updatedAt:guide?.updatedAt ?? 0 })}>{guide ? '編輯' : '新增說明'}</button>}
                        </div>
                        {guide && <p dir="auto" data-testid="feedback-guide">{guide.text}</p>}
                    </section>}
                    {!board && !error && <div className={css.empty}>讀取留言中…</div>}
                    {board && !rows.length && !draft && <div className={css.empty}>
                        <Icon name="comment" size={31}/>
                        <strong>{filter === 'all' && !cluster ? '留下第一則留言' : '目前沒有符合的留言'}</strong>
                        {filter === 'all' && !cluster && <span>停在想討論的畫面，<br/>寫下想法或直接圈出位置。</span>}
                    </div>}
                    {rows.map(({ row, replies }) => <Thread key={row.id} row={row} replies={replies}
                        selected={row.id === selected} ops={ops}/>)}
                </div>
                {(notice || permission.error || error || seeking) && <div className={css.notice} role="status">
                    {notice || permission.error || error || '正在對齊影片畫面…'}
                </div>}
                {draft ? <Composer draft={draft} busy={busy} onSubmit={submit} onChange={setDraft}
                    onCancel={() => { setDraft(undefined); setNotice(''); setPeek(false); clearWriteError(); }}
                    onDraw={() => {
                        if (draft.anchor !== undefined) void move(draft.anchor,{
                            mode:'draw', label:stamp(draft.anchor), ink:draft.ink,
                        });
                    }}/> : board && <footer className={css.footer}>
                        <button type="button" data-testid="feedback-add" className={css.primary} disabled={busy}
                            onClick={() => add()}><Icon name="plus" size={18}/>新增留言</button>
                        <button type="button" className={css.draw} disabled={busy || !(duration > 0)}
                            onClick={() => add(undefined,true)}><Icon name="pen" size={16}/>畫記</button>
                    </footer>}
            </aside>, document.body))}
    </>;
}

export default memo(DriveFeedback);
