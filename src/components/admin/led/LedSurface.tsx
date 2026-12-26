'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { LedLayout, LedLayoutRect } from '@/store/useStore';
import { dragLed, type LedGuide, type LedHandle } from '@/lib/led-arrange';
import css from './surface.module.css';

type Layout = Pick<LedLayout, 'canvasWidth' | 'canvasHeight' | 'rects'>;
type Axis = 'x' | 'y';
type Point = { x: number; y: number };
type Box = Point & { w: number; h: number };
type Guides = Record<Axis, number[]>;
type View = Point & { zoom: number };
type Props = {
    layout: Layout;
    names: Record<string, string>;
    selected: string[];
    onSelect: (ids: string[]) => void;
    onCommit: (rects: LedLayoutRect[]) => void;
    onNotice: (message: string) => void;
    snap: boolean;
    grid: number;
    lockAspect: boolean;
    allowOverflow: boolean;
    guides: Guides;
    onGuides: (next: Guides) => void;
    background?: string;
    opacity: number;
    locked: string[];
    multi: boolean;
};
type Gesture = { start: Point; moved?: boolean; tap?: string[] } & (
    | { type: 'pan'; view: View }
    | { type: 'pinch'; view: View; span: number }
    | { type: 'box'; base: string[] }
    | { type: 'guide'; axis: Axis; index: number; offset: number }
    | { type: 'slice'; layout: Layout; ids: string[]; handle: LedHandle; pending?: string[] }
);
type Preview = {
    rects?: LedLayoutRect[];
    ids?: string[];
    band?: Box;
    guide?: { axis: Axis; value: number; index: number; remove: boolean };
    hits?: LedGuide[];
    tag?: Point & { text: string; hot: boolean };
};
const handles = ['nw','n','ne','e','se','s','sw','w'] as const;
const colors = ['120 171 226','192 158 230','224 160 130','106 190 199','199 186 118','162 181 214'];
const initial: View = { x: 0, y: 0, zoom: 1 };
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(n, b));
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const frame = (a: Point, b: Point): Box => ({
    x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y),
});
function envelope(rows: LedLayoutRect[]) {
    const left = Math.min(...rows.map(r => r.x)), top = Math.min(...rows.map(r => r.y));
    return { x: left, y: top, w: Math.max(...rows.map(r => r.x + r.w)) - left, h: Math.max(...rows.map(r => r.y + r.h)) - top };
}
function project(b: Box, x: number, y: number, scale: number) {
    return { left: x + b.x * scale, top: y + b.y * scale, width: b.w * scale, height: b.h * scale };
}
function local(node: HTMLElement, event: { clientX: number; clientY: number }) {
    const r = node.getBoundingClientRect();
    return { x: event.clientX - r.left, y: event.clientY - r.top };
}

// The source pixel below the initial cursor or pinch centre stays below the
// new centre. No CSS transform on labels, strokes or the finger hit areas.
function zoomAt(view: View, target: number, from: Point, to: Point, centre: Point, fit: number): View {
    const zoom = clamp(target, Math.min(.25, 1 / fit), Math.max(16, 4 / fit));
    return {
        zoom,
        x: to.x - centre.x - (from.x - centre.x - view.x) * zoom / view.zoom,
        y: to.y - centre.y - (from.y - centre.y - view.y) * zoom / view.zoom,
    };
}

const Ruler = memo(function Ruler({ axis, length, origin, scale, mark, lines }: {
    axis: Axis; length: number; origin: number; scale: number; mark?: number; lines: number[];
}) {
    const top = axis === 'x';
    const unit = Math.pow(10, Math.floor(Math.log10(68 / scale)));
    const major = ([1, 2, 5, 10].find(n => n * unit * scale >= 68) ?? 10) * unit;
    const step = Math.max(1, major / 5);
    const label = Math.max(1, Math.round(major / step));
    const first = Math.ceil(-origin / (step * scale));
    const ticks = Array.from({ length: Math.ceil(length / (step * scale)) + 1 }, (_, i) => first + i);
    const at = (px: number) => top ? 'translate(' + px + ',0)' : 'translate(0,' + px + ')';
    const cursor = mark === undefined ? undefined : origin + mark * scale;
    const textPos = top ? 'translate(0,12)' : 'translate(13,0) rotate(-90)';
    return <div className={top ? css.top : css.left} data-testid={top ? 'led-ruler-top' : 'led-ruler-left'}
        data-ruler={top ? 'y' : 'x'} title={top ? '往下拖曳新增水平輔助線' : '往右拖曳新增垂直輔助線'}>
        <svg width="100%" height="100%" aria-hidden="true">
            {ticks.map(i => {
                const px = origin + i * step * scale, big = i % label === 0;
                const value = Math.round(i * step), margin = String(value).length * 3.5 + 2;
                return <g key={i} transform={at(Math.round(px) + .5)}>
                    <path d={top ? (big ? 'M0 16V24' : 'M0 20V24') : (big ? 'M19 0H28' : 'M24 0H28')} />
                    {big && px > margin && px < length - margin && (cursor === undefined || Math.abs(cursor - px) > 52) &&
                        <text transform={textPos}>{value}</text>}
                </g>;
            })}
            {lines.map(v => <polygon key={v} transform={at(origin + v * scale)}
                points={top ? '-4,23 0,18 4,23' : '27,-4 22,0 27,4'} />)}
            {cursor !== undefined && <g transform={at(clamp(cursor, 18, length - 18))}>
                <text className={css.activeTick} transform={textPos}>{mark}</text>
            </g>}
        </svg>
    </div>;
});

// A local alignment image can be several megabytes of base64. Reuse its
// CSS value across pointer updates, including while zooming and panning.
const Background = memo(function Background({ url, opacity }: { url: string; opacity: number }) {
    if (!/^(blob:|data:image\/)/i.test(url)) return null;
    return <div className={css.background} style={{ backgroundImage:'url(' + JSON.stringify(url) + ')', opacity }}/>;
});

// Several outputs can intentionally sample the same source region. Keep the
// slices independent, but draw a single face and hit target for each stack.
function stackFaces(rects: LedLayoutRect[], selected: string[]) {
    const groups = new Map<string, string[]>();
    const priority = new Map(selected.map((id,i) => [id, i + 1]));
    for (const r of rects) {
        const key = [r.x, r.y, r.w, r.h].join(',');
        const group = groups.get(key);
        if (group) group.push(r.objectId);
        else groups.set(key, [r.objectId]);
    }
    const faces = new Map<string, { count: number; next?: string }>();
    for (const ids of groups.values()) {
        if (ids.length === 1) continue;
        let top = ids.length - 1;
        for (const [i, id] of ids.entries()) {
            if ((priority.get(id) ?? 0) > (priority.get(ids[top]) ?? 0)) top = i;
            faces.set(id, { count: 0 });
        }
        faces.set(ids[top], { count: ids.length, next: ids[(top + 1) % ids.length] });
    }
    return faces;
}

const Slice = memo(function Slice({ rect, name, picked, locked, index, ox, oy, scale, count = 1, next, onSelect }: {
    rect: LedLayoutRect; name: string; picked: boolean; locked: boolean; index: number; ox: number; oy: number; scale: number;
    count?: number; next?: string; onSelect: Props['onSelect'];
}) {
    const size = project(rect, ox, oy, scale);
    const badge = next && size.width >= 100 && size.height >= 85;
    const hint = count > 1 ? '  ·  ' + count + ' 片重疊，可從 LED 清單指定' : '';
    return <div className={css.slice} data-testid="led-slice" data-id={rect.objectId}
        data-selected={picked} data-muted={rect.enabled === false} data-locked={locked}
        aria-hidden={count === 0} data-spacious={size.width >= 180 && size.height >= 84}
        style={{ ...size, '--tone': colors[index % colors.length] } as CSSProperties}
        title={name + '  ·  ' + rect.w + ' × ' + rect.h + (locked ? '  ·  已鎖定' : '') + hint}>
        {badge && <button type="button" className={css.stack} data-testid="led-stack" title="切換至下一片"
            aria-label={count + ' 片重疊，切換至下一片'} onPointerDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); onSelect([next]); }}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3"
                strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
                <path d="m8 2 6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3"/>
            </svg>{count} 片重疊
        </button>}
        {size.height >= 17 && size.width >= 24 && <strong>{next && !badge && <em>×{count}</em>}{name}</strong>}
        {size.height >= 43 && size.width >= 95 && <span>{rect.w} × {rect.h}</span>}
        {locked && size.width > 45 && size.height > 30 &&
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M5 7V5a3 3 0 1 1 6 0v2M3 7h10v7H3z" stroke="currentColor" strokeWidth="1.5" fill="none" />
            </svg>}
    </div>;
});

function Selection({ box }: { box: ReturnType<typeof project> }) {
    // Preserve all eight targets even for a very narrow LED strip.
    const x = Math.max(0, (44 - box.width) / 2), y = Math.max(0, (44 - box.height) / 2);
    return <div className={css.selection} style={box} data-testid="led-selection">
        {(x > 0 || y > 0) && <i style={{ inset: (-y) + 'px ' + (-x) + 'px' }}/>}
        {handles.map(dir => {
            return <div key={dir} className={css.handle} data-testid={'led-handle-' + dir} data-handle={dir}
                style={{
                    left: dir.includes('w') ? -x : dir.includes('e') ? box.width + x : '50%',
                    top: dir.includes('n') ? -y : dir.includes('s') ? box.height + y : '50%',
                    cursor: dir + '-resize',
                }} />;
        })}
    </div>;
}

export function LedSurface({ layout, names, selected, onSelect, onCommit, onNotice, snap, grid, lockAspect,
    allowOverflow, guides, onGuides, background, opacity, locked, multi }: Props) {
    const viewport = useRef<HTMLDivElement>(null);
    const contacts = useRef(new Map<number, Point>());
    const gesture = useRef<Gesture | null>(null);
    const [size, setSize] = useState({ width: 1, height: 1 });
    const [view, setView] = useState(initial);
    const [pan, setPan] = useState(false);
    const [preview, setPreview] = useState<Preview>({});
    const { width, height } = size;
    const w = layout.canvasWidth > 0 ? layout.canvasWidth : 1, h = layout.canvasHeight > 0 ? layout.canvasHeight : 1;
    // Keep the outer handles of small edge tiles reachable at fit zoom.
    const pad = Math.min(Math.min(width, height) / 4, clamp(Math.min(width, height) * .065, 28, 32));
    const fit = Math.min(Math.max(1, width - 2 * pad) / w, Math.max(1, height - 2 * pad) / h);
    const centre = { x: width / 2, y: height / 2 };
    const scale = view.zoom * fit;
    const origin = { x: centre.x - w * scale / 2 + view.x, y: centre.y - h * scale / 2 + view.y };
    const pixel = (p: Point) => ({ x: (p.x - origin.x) / scale, y: (p.y - origin.y) / scale });
    const shown = preview.rects ?? layout.rects;
    const visibleSelection = preview.ids ?? selected;
    const faces = useMemo(() => stackFaces(shown, visibleSelection), [shown, visibleSelection]);
    const picked = new Set(visibleSelection), fixed = new Set(locked);
    const movable = shown.filter(r => picked.has(r.objectId) && !fixed.has(r.objectId));
    const group = movable.length ? envelope(movable) : null;
    const pitch = grid > 0 && Number.isFinite(grid) ? grid * scale : 0;
    const lines = pitch ? pitch * Math.max(1, Math.ceil(7 / pitch)) : 0;
    const zoom = (target: number) => setView(zoomAt(view, target, centre, centre, centre, fit));

    useLayoutEffect(() => {
        const node = viewport.current;
        if (!node) return;
        const observer = new ResizeObserver(([entry]) => {
            const { width, height } = entry.contentRect;
            if (width > 0 && height > 0) setSize({ width, height });
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);
    useEffect(() => {
        const node = viewport.current;
        if (!node) return;
        const wheel = (e: WheelEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (contacts.current.size) return;
            const p = local(node, e);
            const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1);
            const factor = Math.exp(clamp(-dy * (e.ctrlKey ? .012 : .002), -.55, .55));
            setView(v => zoomAt(v, v.zoom * factor, p, p, { x: width / 2, y: height / 2 }, fit));
        };
        node.addEventListener('wheel', wheel, { passive: false });
        return () => node.removeEventListener('wheel', wheel);
    }, [fit, width, height]);

    function startPan() {
        const [a,b] = contacts.current.values();
        gesture.current = b
            ? { type: 'pinch', view, start: midpoint(a,b), span: Math.max(1, dist(a,b)) }
            : a ? { type: 'pan', view, start: a } : null;
        setPreview({});
    }

    function down(e: PointerEvent<HTMLDivElement>) {
        if (!viewport.current || (e.button !== 0 && e.button !== 1)) return;
        e.preventDefault();
        e.stopPropagation();
        // Pointer capture suppresses native focus. Return arrows to the board
        // and commit any numeric field before the selection changes.
        e.currentTarget.focus({preventScroll:true});
        const start = local(viewport.current, e);
        contacts.current.set(e.pointerId, start);
        e.currentTarget.setPointerCapture(e.pointerId);
        if (contacts.current.size > 1 || e.button === 1) return startPan();
        const el = e.target as Element;
        const guide = el.closest<HTMLElement>('[data-guide-axis],[data-ruler]');
        if (guide) {
            const axis = (guide.dataset.guideAxis ?? guide.dataset.ruler) as Axis;
            const index = Number(guide.dataset.index ?? -1);
            const offset = index < 0 ? 0 : pixel(start)[axis] - guides[axis][index];
            gesture.current = { type:'guide', start, axis, index, offset };
            return;
        }
        if (pan) return startPan();
        const add = e.shiftKey || e.metaKey || e.ctrlKey || multi;
        const handle = el.closest<HTMLElement>('[data-handle]')?.dataset.handle as LedHandle | undefined;
        const id = el.closest<HTMLElement>('[data-id][data-locked]')?.dataset.id;
        if (handle || id) {
            let list = selected, tap: string[] | undefined, pending: string[] | undefined;
            if (id && !picked.has(id)) {
                list = add ? [...selected, id] : [id];
                // The first touch may turn into a two-finger pinch. Keep a
                // tentative highlight until the one-finger gesture finishes.
                if (e.pointerType === 'touch') {
                    pending = tap = list;
                    setPreview({ ids: list });
                } else onSelect(list);
            } else if (id) tap = add ? selected.filter(k => k !== id) : [id];
            const available = new Set(layout.rects.map(r => r.objectId));
            const ids = id && fixed.has(id) ? [] : list.filter(k => !fixed.has(k) && available.has(k));
            gesture.current = { type: 'slice', layout, start, ids, tap, pending, handle: handle ?? 'move' };
        } else {
            gesture.current = { type:'box', start, base: add ? selected : [], tap: add ? undefined : [] };
        }
    }

    function adjust(e: PointerEvent<HTMLDivElement>, finish: boolean) {
        if (!viewport.current || !contacts.current.has(e.pointerId)) return;
        const p = local(viewport.current, e), g = gesture.current;
        contacts.current.set(e.pointerId, p);
        if (!g) return;
        if (g.type === 'pinch') {
            const [a,b] = contacts.current.values();
            if (a && b) setView(zoomAt(g.view, g.view.zoom * dist(a,b) / g.span, g.start, midpoint(a,b), centre, fit));
            return;
        }
        const dx = p.x - g.start.x, dy = p.y - g.start.y;
        if (g.type === 'pan') return setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
        if (!g.moved && dist(p,g.start) < (e.pointerType === 'touch' ? 4 : 1)) {
            if (finish && g.tap) onSelect(g.tap);
            return;
        }
        g.moved = true;
        const tag = (text: string, hot = false) => ({ ...p, text, hot });
        if (g.type === 'box') {
            const b = frame(pixel(g.start), pixel(p));
            const inside = layout.rects.filter(r => r.x <= b.x + b.w && b.x <= r.x + r.w &&
                r.y <= b.y + b.h && b.y <= r.y + r.h);
            const ids = Array.from(new Set([...g.base, ...inside.map(r => r.objectId)]));
            if (finish) onSelect(ids);
            else setPreview({ ids, band: frame(g.start, p), tag: tag(ids.length + ' 片') });
            return;
        }
        if (g.type === 'guide') {
            const { axis, index } = g;
            const value = Math.round(pixel(p)[axis] - g.offset);
            const remove = value < 0 || value > (axis === 'x' ? w : h) || p.x < 0 || p.y < 0 || p.x > width || p.y > height;
            if (!finish) {
                const message = remove ? (index < 0 ? '放開取消' : '放開移除') : axis.toUpperCase() + '  ' + value + ' px';
                setPreview({ guide: { axis, index, value, remove }, tag: tag(message, true) });
            } else if (index < 0 ? !remove && !guides[axis].includes(value) : remove || guides[axis][index] !== value) {
                const rest = guides[axis].filter((_, i) => i !== index);
                if (!remove && !rest.includes(value)) rest.push(value);
                onGuides({ ...guides, [axis]: rest.sort((a,b) => a - b) });
            }
            return;
        }
        if (finish && g.pending) onSelect(g.pending);
        if (!g.ids.length) {
            if (finish) onNotice('這片 LED 已鎖定，請先解鎖。');
            return;
        }
        const result = dragLed(g.layout, g.ids, g.handle, dx / scale, dy / scale, {
            snap: snap && !e.altKey, tolerance: 6 / scale, grid, guides, allowOverflow, lockAspect: lockAspect || e.shiftKey,
        });
        if (finish) {
            if (result.error) return onNotice(result.error);
            if (g.ids.some(id => fixed.has(id))) return onNotice('選取範圍已鎖定，這次調整未套用。');
            // The inspector or an undo shortcut may have changed the same
            // slice mid-gesture. Never write the older drag snapshot over it.
            if (g.layout.canvasWidth !== layout.canvasWidth || g.layout.canvasHeight !== layout.canvasHeight ||
                (g.layout.rects !== layout.rects && JSON.stringify(g.layout.rects) !== JSON.stringify(layout.rects))) {
                return onNotice('排列已更新，請重新拖曳。');
            }
            if (result.rects !== g.layout.rects) onCommit(result.rects);
            return;
        }
        const moving = new Set(g.ids);
        const b = envelope(result.rects.filter(r => moving.has(r.objectId)));
        const text = g.handle === 'move' ? 'X ' + b.x + '   Y ' + b.y : b.w + ' × ' + b.h;
        setPreview({ rects: result.rects, ids: g.pending, hits: result.guides, tag: tag(text, !!result.guides.length) });
    }

    function end(e: PointerEvent<HTMLDivElement>) {
        if (!contacts.current.has(e.pointerId)) return;
        if (e.type === 'pointerup') adjust(e, true);
        contacts.current.delete(e.pointerId);
        startPan();
    }
    const mark = (axis: Axis) => preview.guide?.axis === axis && !preview.guide.remove
        ? preview.guide.value : preview.hits?.find(h => h.axis === axis)?.value;
    const line = (axis: Axis, value: number) => axis === 'x'
        ? { left: origin.x + value * scale } : { top: origin.y + value * scale };
    const tag = preview.tag;
    const percent = 100 * scale;
    return <div className={css.surface} data-testid="led-surface">
        <div className={css.plane} tabIndex={0} role="group" aria-label="LED 畫布，方向鍵微調，Shift 加方向鍵移動十像素"
            data-pan={pan} onPointerDown={down} onPointerMove={e => adjust(e, false)}
            onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onContextMenu={e => e.preventDefault()}>
            <div className={css.unit}>px</div>
            <Ruler axis="x" length={width} origin={origin.x} scale={scale} mark={mark('x')} lines={guides.x}/>
            <Ruler axis="y" length={height} origin={origin.y} scale={scale} mark={mark('y')} lines={guides.y}/>
            <div className={css.viewport} ref={viewport} data-testid="led-viewport">
                <div className={css.board} data-testid="led-board" style={project({ x:0, y:0, w, h }, origin.x, origin.y, scale)}>
                    {background && <Background url={background} opacity={opacity}/>}
                    {lines > 0 && <div className={css.grid} style={{ backgroundSize:lines + 'px ' + lines + 'px' }}/>}
                </div>
                {shown.map((r, index) => <Slice key={r.objectId} rect={r} index={index}
                    name={names[r.objectId] || r.objectId} locked={fixed.has(r.objectId)} picked={picked.has(r.objectId)}
                    ox={origin.x} oy={origin.y} scale={scale} {...faces.get(r.objectId)} onSelect={onSelect}/>)}
                {(['x','y'] as const).map(axis => guides[axis].map((v,i) =>
                    preview.guide?.axis === axis && preview.guide.index === i ? null :
                    <div className={css.guide} key={axis+i} data-testid={'led-guide-' + axis} data-value={v}
                        style={line(axis,v)} data-guide-axis={axis} data-index={i} title="拖曳移動，拖出畫布移除"/>))}
                {group && !preview.band && !pan && <Selection box={project(group,origin.x,origin.y,scale)} />}
                {preview.guide && !preview.guide.remove && <div className={css.snap} data-axis={preview.guide.axis}
                    style={line(preview.guide.axis,preview.guide.value)}/>}
                {preview.hits?.map(hit => <div key={hit.axis} className={css.snap} data-testid={'led-snap-' + hit.axis}
                    data-axis={hit.axis} data-value={hit.value} style={line(hit.axis,hit.value)}/>)}
                {preview.band && <div className={css.band} style={project(preview.band,0,0,1)}/>}
                {tag && <div className={css.tag} data-hot={tag.hot} style={{
                    left: clamp(tag.x + 16, 4, width - 152), top: clamp(tag.y < 44 ? tag.y + 18 : tag.y - 40, 4, height - 30),
                }}>{tag.text}</div>}
            </div>
        </div>
        <div className={css.footer}>
            <span className={css.info}>{w} × {h} px</span>
            <div className={css.tools}>
                <button type="button" aria-label="平移畫布" title="平移畫布，也可用滑鼠中鍵或雙指" data-testid="led-pan"
                    aria-pressed={pan} onClick={() => setPan(!pan)}>
                    <svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M8 7l4-4 4 4M8 17l4 4 4-4M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>
                </button>
                <button type="button" aria-label="縮小" title="縮小" data-testid="led-zoom-out" onClick={() => zoom(view.zoom / 1.25)}>
                    <svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>
                </button>
                <button type="button" data-testid="led-zoom-actual" className={css.percent} title="顯示實際像素 (100%)"
                    onClick={() => zoom(1 / fit)}>{Number(percent.toFixed(percent < 1 ? 2 : 1))}%</button>
                <button type="button" aria-label="放大" title="放大" data-testid="led-zoom-in" onClick={() => zoom(view.zoom * 1.25)}>
                    <svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg>
                </button>
                <button type="button" data-testid="led-fit" aria-label="適合視窗" title="適合視窗" onClick={() => setView(initial)}>
                    <svg viewBox="0 0 24 24"><path d="M3 9V5h5M16 5h5v4M3 15v4h5M16 19h5v-4M8 10h8v4H8z"/></svg>
                    <span>適合視窗</span>
                </button>
            </div>
            <span className={css.hint}>{pan ? '拖曳平移畫布' : picked.size ? '已選 ' + picked.size + ' 片' : '拖曳尺規新增輔助線'}</span>
        </div>
    </div>;
}
