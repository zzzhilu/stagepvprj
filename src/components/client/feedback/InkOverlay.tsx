'use client';

import { createPortal } from 'react-dom';
import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { useStore } from '@/store/useStore';
import { borrowInkCamera } from '@/lib/feedback-camera';
import {
    INK_COLORS, INK_GRID, INK_TOOLS, MAX_INK_POINTS, fitInkFrame, hasInkExtent, parseFeedbackInk, validFeedbackLens,
    type FeedbackInk, type FeedbackLens, type InkRect, type InkStroke,
} from '@/lib/feedback-ink';
import css from './ink.module.css';

type Props = {
    mode: 'draw' | 'view';
    ink?: FeedbackInk;
    onCancel: () => void;
    onDone: (ink: FeedbackInk | null) => void;
    label: string;
    caption?: string;
};

const tools = {
    pen: ['畫筆', 'M4 20l1.3-4.9L16.9 3.6a2.5 2.5 0 013.5 3.5L8.9 18.7zM14.6 6l3.4 3.4'],
    arrow: ['箭頭', 'M4 20L20 4M6 4h14v14'],
    oval: ['橢圓', 'M21 12a9 8 0 11-18 0 9 8 0 0118 0z'],
    box: ['方框', 'M3.5 5h17v14h-17z'],
    undo: ['復原上一筆', 'M3 10l5-5M3 10l5 5M4 10h11a5 5 0 010 10h-3'],
    clear: ['清除標記', 'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7M14 10v7'],
};
const colors = ['金黃', '珊瑚紅', '薄荷綠', '白色'];
type Drag = { id: number; stroke: InkStroke };

function Icon({ name }: { name: keyof typeof tools }) {
    return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={tools[name][1]} /></svg>;
}

// Reproject the points, not stroke widths, to keep lines legible on phones.
const Stroke = memo(function Stroke({ stroke, frame }: { stroke: InkStroke; frame: InkRect }) {
    const p = stroke.points.map((n, i) => n / INK_GRID * (i % 2 ? frame.height : frame.width));
    const [x, y, x2, y2] = p, dx = x2 - x, dy = y2 - y;
    const w = Math.hypot(dx, dy);
    const head = Math.min(w * .45, 15);
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    return <g data-ink-stroke={stroke.tool} stroke={stroke.color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" fill="none">
        {p.length < 4 ? <circle cx={x} cy={y} r="1" fill={stroke.color} /> :
            stroke.tool === 'pen' ? <polyline points={p.join(' ')} /> :
            stroke.tool === 'oval' ? <ellipse cx={x + dx / 2} cy={y + dy / 2} rx={Math.abs(dx / 2)} ry={Math.abs(dy / 2)} /> :
            stroke.tool === 'box' ? <rect x={Math.min(x,x2)} y={Math.min(y,y2)} width={Math.abs(dx)} height={Math.abs(dy)} /> :
            <g transform={`translate(${x} ${y}) rotate(${angle})`}>
                <path d={`M0 0H${w}M${w-head} ${-head*.55}L${w} 0L${w-head} ${head*.55}`} />
            </g>}
    </g>;
});

function point(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const grid = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * INK_GRID);
    return [grid((e.clientX - r.left) / r.width), grid((e.clientY - r.top) / r.height)];
}

function extend(stroke: InkStroke, end: number[], frame: InkRect) {
    const p = stroke.points, n = p.length;
    if (stroke.tool !== 'pen') return { ...stroke, points: [p[0], p[1], ...end] };
    const dx = (end[0] - p[n - 2]) * frame.width / INK_GRID;
    const dy = (end[1] - p[n - 1]) * frame.height / INK_GRID;
    if (Math.hypot(dx, dy) < 1.7) return stroke;
    // Simplify a straight run online rather than storing every stylus event.
    if (n >= 4) {
        const ax = (p[n - 2] - p[n - 4]) * frame.width / INK_GRID;
        const ay = (p[n - 1] - p[n - 3]) * frame.height / INK_GRID;
        if (ax * dx + ay * dy > 0 && Math.abs(ax * dy - ay * dx) < .5 * Math.hypot(dx, dy)) {
            return { ...stroke, points: [...p.slice(0, -2), ...end] };
        }
    }
    const path = n >= MAX_INK_POINTS * 2 ? p.filter((_, i) => i % 4 < 2) : p;
    return { ...stroke, points: [...path, ...end] };
}

export function InkOverlay({ mode, ink, label, caption, onDone, onCancel }: Props) {
    const drawing = mode === 'draw';
    const needsSource = !drawing || !!ink;
    const recording = useStore(s => s.isRecordingMode);
    const dialog = useRef<HTMLDialogElement>(null);
    const area = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);
    const [initial] = useState(() => parseFeedbackInk(ink));
    const [space, setSpace] = useState<{ lens: FeedbackLens; frame: InkRect }>();
    const [history, setHistory] = useState<InkStroke[][]>(() => [initial?.strokes ?? []]);
    const [draft, setDraft] = useState<InkStroke>();
    const [tool, setTool] = useState<InkStroke['tool']>('pen');
    const [color, setColor] = useState<InkStroke['color']>(INK_COLORS[0]);
    const [palette, showPalette] = useState(false);
    const [visible, setVisible] = useState(true);
    const [warning, setWarning] = useState('');
    const [fault, setFault] = useState('');
    const strokes = history[history.length - 1];

    useEffect(() => { if (recording) onCancel(); }, [recording, onCancel]);
    useLayoutEffect(() => {
        const d = dialog.current, surface = area.current;
        if (!d || !surface || recording) return;
        d.showModal();
        // A Space intended for the video must never activate Cancel by default.
        d.focus({ preventScroll: true });
        let lease: ReturnType<typeof borrowInkCamera> = null;
        let canvas: HTMLCanvasElement | undefined;
        let root: HTMLElement | null = null;
        const started = performance.now();
        let pending = 0;
        const resize = () => {
            if (!canvas || !lease) return;
            const lens = initial?.camera ?? lease.original;
            const frame = fitInkFrame(lens, canvas.getBoundingClientRect(), surface.getBoundingClientRect());
            if (!frame) return;
            lease.project(lens, frame.fov);
            setSpace({ lens, frame });
        };
        const observer = new ResizeObserver(resize);
        const lost = () => setFault('3D 畫面已中斷，請先回到舞台。');
        const open = () => {
            if (needsSource && !initial) return setFault('這份標記無法顯示。');
            for (const candidate of document.querySelectorAll<HTMLCanvasElement>('canvas[data-engine]')) {
                lease = borrowInkCamera(candidate);
                if (lease) { canvas = candidate; break; }
            }
            if (!canvas || !lease) {
                if (performance.now() - started > 2800) return setFault('舞台尚未就緒，請稍後再試。');
                pending = requestAnimationFrame(open);
                return;
            }
            if (!validFeedbackLens(lease.original)) return setFault('無法取得目前視角，請回到舞台再試。');
            root = canvas.closest('main');
            root?.classList.add(css.mask);
            canvas.classList.add(css.stage);
            canvas.addEventListener('webglcontextlost', lost);
            observer.observe(surface);
            observer.observe(canvas);
            resize();
        };
        pending = requestAnimationFrame(open);
        return () => {
            cancelAnimationFrame(pending);
            observer.disconnect();
            canvas?.removeEventListener('webglcontextlost', lost);
            canvas?.classList.remove(css.stage);
            root?.classList.remove(css.mask);
            lease?.close();
            d.close();
        };
    }, [initial, needsSource, recording]);

    function undo() {
        if (drag.current) { drag.current = null; setDraft(undefined); }
        else setHistory(items => items.length > 1 ? items.slice(0,-1) : [items[0].slice(0,-1)]);
        setWarning('');
    }
    function begin(e: PointerEvent<SVGSVGElement>) {
        if (!drawing || !e.isPrimary || e.button !== 0 || drag.current || !space) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const stroke = { tool, color, points: point(e) };
        drag.current = { id: e.pointerId, stroke };
        setDraft(stroke);
        setWarning('');
        showPalette(false);
    }
    function move(e: PointerEvent<SVGSVGElement>) {
        const current = drag.current;
        if (!space || current?.id !== e.pointerId) return;
        current.stroke = extend(current.stroke, point(e), space.frame);
        setDraft(current.stroke);
    }
    function finish(e: PointerEvent<SVGSVGElement>) {
        const current = drag.current;
        if (!space || current?.id !== e.pointerId) return;
        drag.current = null;
        setDraft(undefined);
        if (e.type !== 'pointerup') return;
        const stroke = extend(current.stroke, point(e), space.frame);
        if (!hasInkExtent(stroke.tool, stroke.points)) {
            setWarning('拖曳即可畫出' + tools[stroke.tool][0]);
            return;
        }
        const next = [...strokes, stroke];
        if (!parseFeedbackInk({ camera: space.lens, strokes: next })) {
            setWarning('這張圖已滿，請復原部分筆畫或另留一則標記。');
            return;
        }
        setHistory(items => [...items.slice(-100), next]);
    }

    if (recording || typeof document === 'undefined') return null;
    const frame = space?.frame;
    return createPortal(
        <dialog ref={dialog} className={css.overlay} aria-label={drawing ? '繪製畫面標記' : '查看畫面標記'}
            data-feedback-ink={mode} data-ui-element data-feedback-ui=""
            onCancel={e => { e.preventDefault(); if (palette) showPalette(false); else onCancel(); }}
            onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
            onTouchStart={e => e.stopPropagation()}
            onKeyDown={e => {
                e.stopPropagation();
                if (drawing && !e.shiftKey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                    e.preventDefault(); undo();
                }
            }}>
            <header className={css.header}>
                <button type="button" onClick={onCancel} data-testid={drawing ? 'ink-cancel' : 'ink-close'}
                    aria-label={drawing ? '取消標記' : '關閉畫面標記'}>{drawing ? '取消' : '關閉'}</button>
                <strong>{label || '畫面標記'}</strong>
                {drawing ? <button type="button" onClick={() => {
                    if (space && !drag.current) onDone(strokes.length ? { camera: space.lens, strokes } : null);
                }} disabled={!!fault || !space || !!draft || (!strokes.length && !initial)}
                    className={css.done} data-testid="ink-done" aria-label="完成標記">完成</button> :
                    <button type="button" onClick={() => setVisible(!visible)} aria-pressed={visible}>
                        {visible ? '隱藏標記' : '顯示標記'}
                    </button>}
            </header>
            <div className={css.area} ref={area}>
                {fault || !frame ? <p role="status">{fault || '準備舞台畫面…'}</p> :
                    <svg className={css.page} data-ink-surface="" data-testid="ink-surface"
                        role="img" aria-label={drawing ? '在舞台畫面上標記' : '舞台畫面標記'}
                        style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
                        viewBox={`0 0 ${frame.width} ${frame.height}`}
                        onPointerDown={begin} onPointerMove={move} onPointerUp={finish}
                        onPointerCancel={finish} onLostPointerCapture={finish}
                        onContextMenu={e => e.preventDefault()}>
                        <rect width="100%" height="100%" fill="transparent" />
                        {visible && <g>{strokes.map((stroke, i) => <Stroke key={i} stroke={stroke} frame={frame} />)}</g>}
                        {draft && <Stroke stroke={draft} frame={frame} />}
                    </svg>}
                {warning && <p className={css.warning} role="status">{warning}</p>}
            </div>
            {drawing && !fault ? <div className={css.bar} role="group" aria-label="標記工具">
                {INK_TOOLS.map(t => <button key={t} type="button" title={tools[t][0]} aria-label={tools[t][0]}
                    onClick={() => { setTool(t); showPalette(false); }} aria-pressed={tool === t}><Icon name={t} /></button>)}
                <div className={css.color}>
                    <button type="button" title="顏色" aria-label="標記顏色" aria-expanded={palette}
                        onClick={() => showPalette(!palette)}><i style={{ background: color }} /></button>
                    {palette && <div className={css.palette}>
                        {INK_COLORS.map((c, i) => <button key={c} type="button" aria-label={colors[i]}
                            aria-pressed={color === c} onClick={() => { setColor(c); showPalette(false); }}>
                            <i style={{ background: c }} />
                        </button>)}
                    </div>}
                </div>
                <button type="button" title="復原上一筆" aria-label="復原上一筆" onClick={undo}
                    disabled={!strokes.length && history.length < 2}><Icon name="undo" /></button>
                <button type="button" title="清除標記" aria-label="清除標記" disabled={!strokes.length}
                    onClick={() => { setHistory(items => [...items.slice(-100), []]); setWarning(''); }}><Icon name="clear" /></button>
            </div> : <div className={css.hint} dir="auto">
                {!fault && (caption || '依留言者的視角顯示，關閉後回到自己的視角。')}
            </div>}
        </dialog>, document.body
    );
}
