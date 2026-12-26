import type { LedLayout, LedLayoutRect } from '@/store/useStore';

// Everything here is in source pixels, origin top-left. UI zoom, pointer
// capture and undo belong to the editor, never to the saved project.
type Layout = Pick<LedLayout, 'canvasWidth' | 'canvasHeight' | 'rects'>;
type Box = Pick<LedLayoutRect, 'x' | 'y' | 'w' | 'h'>;
type Axis = 'x' | 'y';
export type LedHandle = 'move' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
export type LedAction = 'left' | 'right' | 'top' | 'bottom' | 'centerX' | 'centerY'
    | 'distributeX' | 'distributeY' | 'row' | 'column' | 'wrap' | 'tile';
export type LedGuide = { axis: Axis; value: number; source: 'canvas' | 'slice' | 'guide' | 'grid' };
export type LedArrangeOptions = {
    snap?: boolean;
    tolerance?: number;
    grid?: number;
    guides?: { x?: readonly number[]; y?: readonly number[] };
    lockAspect?: boolean;
    allowOverflow?: boolean;
    gap?: number;
};
export type LedArrangeResult = { rects: LedLayoutRect[]; guides: LedGuide[]; error?: string };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));
const size = (axis: Axis) => axis === 'x' ? 'w' : 'h';
const valid = (r: Box) => [r.x, r.y, r.w, r.h, r.x + r.w, r.y + r.h].every(Number.isSafeInteger)
    && r.w > 0 && r.h > 0;
const outside = '排列超出畫布，請調整尺寸、間距或允許超出畫布。';

function bounds(rows: Box[]): Box {
    const x = Math.min(...rows.map(r => r.x)), y = Math.min(...rows.map(r => r.y));
    return { x, y, w: Math.max(...rows.map(r => r.x + r.w)) - x, h: Math.max(...rows.map(r => r.y + r.h)) - y };
}

// Apply the whole edit or none. Keep object IDs, order, enabled flags and
// any extra per-slice data, including references to untouched rows.
function selection(layout: Layout, ids: readonly string[], options: LedArrangeOptions) {
    const { rects, canvasWidth: w, canvasHeight: h } = layout;
    const canvas = { x: 0, y: 0, w, h };
    const order = new Map(ids.map((id, i) => [id, i]));
    const selected = rects.filter(r => order.has(r.objectId))
        .sort((a, b) => order.get(a.objectId)! - order.get(b.objectId)!);
    const others = rects.filter(r => !order.has(r.objectId) && valid(r));
    const fail = (error: string): LedArrangeResult => ({ rects, guides: [], error });
    if (!valid(canvas)) return fail('請先設定有效的畫布寬高。');
    if (!ids.length) return fail('請先選取 LED。');
    if (selected.length !== order.size || new Set(selected.map(r => r.objectId)).size !== order.size)
        return fail('找不到對應的 LED，或排列中有重複項目。');
    if (!selected.every(valid)) return fail('請確認選取範圍的座標為整數，且寬高大於零。');
    function apply(boxes: Box[], guides: LedGuide[] = []): LedArrangeResult {
        const changes = new Map<string, LedLayoutRect>();
        for (const [i, b] of boxes.entries()) {
            if (!valid(b)) return fail('座標或尺寸超出可用像素範圍。');
            if (!options.allowOverflow && (b.x < 0 || b.y < 0 || b.x + b.w > w || b.y + b.h > h)) return fail(outside);
            const r = selected[i];
            if (b.x !== r.x || b.y !== r.y || b.w !== r.w || b.h !== r.h)
                changes.set(r.objectId, { ...r, x: b.x, y: b.y, w: b.w, h: b.h });
        }
        return { rects: changes.size ? rects.map(r => changes.get(r.objectId) ?? r) : rects, guides };
    }
    return { selected, others, canvas, group: bounds(selected), apply, fail };
}

function anchors(start: number, length: number) { return [start, start + length, start + length / 2]; }

// Nearest valid target first. Equal distances prefer explicit guides, then
// canvas, neighbours and finally grid. A grid snaps the leading edge only.
function magnet(axis: Axis, points: number[], lo: number, hi: number, canvas: Box, others: Box[], options: LedArrangeOptions) {
    let best: { shift: number; line: LedGuide } | undefined;
    if (options.snap === false) return;
    const tolerance = options.tolerance ?? 6;
    let distance = Number.isFinite(tolerance) ? Math.max(0, tolerance) : 6;
    const dimension = size(axis);
    const consider = (value: number, source: LedGuide['source']) => {
        if (!Number.isFinite(value)) return;
        for (const p of points) {
            const delta = value - p, shift = Math.round(delta);
            if (shift < lo || shift > hi || Math.abs(delta) > distance || (best && Math.abs(delta) === distance)) continue;
            distance = Math.abs(delta);
            best = { shift, line: { axis, value, source } };
        }
    };
    options.guides?.[axis]?.forEach(v => consider(v, 'guide'));
    anchors(0, canvas[dimension]).forEach(v => consider(v, 'canvas'));
    for (const r of others) anchors(r[axis], r[dimension]).forEach(v => consider(v, 'slice'));
    const grid = Math.round(options.grid ?? 0);
    if (grid > 0) {
        const value = Math.round(points[0] / grid) * grid, shift = value - points[0];
        if (shift >= lo && shift <= hi && Math.abs(shift) <= distance && (!best || Math.abs(shift) < distance))
            return { shift, line: { axis, value, source: 'grid' as const } };
    }
    return best;
}

/** Pass the same start layout and total pointer delta for every drag frame. */
export function dragLed(layout: Layout, ids: readonly string[], handle: LedHandle, dx: number, dy: number,
    options: LedArrangeOptions = {}): LedArrangeResult {
    const s = selection(layout, ids, options);
    if ('rects' in s) return s;
    const { group: b, selected, others, canvas, apply, fail } = s;
    const guides: LedGuide[] = [];
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return fail('請使用有效的位移。');
    const delta = { x: Math.round(dx), y: Math.round(dy) };
    if (!delta.x && !delta.y) return { rects: layout.rects, guides };
    if (handle === 'move') {
        for (const axis of ['x', 'y'] as const) {
            if (!delta[axis]) continue;
            const dim = size(axis);
            const lo = options.allowOverflow ? -Infinity : -b[axis];
            const hi = options.allowOverflow ? Infinity : canvas[dim] - b[axis] - b[dim];
            if (lo > hi) return fail(outside);
            const d = clamp(delta[axis], lo, hi);
            const hit = magnet(axis, anchors(b[axis] + d, b[dim]), lo - d, hi - d, canvas, others, options);
            if (hit) guides.push(hit.line);
            delta[axis] = d + (hit?.shift ?? 0);
        }
        return apply(selected.map(r => ({ ...r, x: r.x + delta.x, y: r.y + delta.y })), guides);
    }

    // Each moving edge is measured from its fixed opposite. An aspect-locked
    // side handle grows the perpendicular dimension about its centre.
    function range(axis: Axis, sign: number) {
        const dim = size(axis), start = b[axis], length = b[dim], end = start + length;
        const min = Math.max(...selected.map(r => Math.ceil(length / r[dim])));
        const max = options.allowOverflow || (!sign && !options.lockAspect) ? Infinity : sign === 1 ? canvas[dim] - start :
            sign === -1 ? end : Math.min(start + end, 2 * canvas[dim] - start - end);
        const origin = (n: number) => sign === 1 ? start : sign === -1 ? end - n : Math.round((start + end - n) / 2);
        const snap = (n: number, low = min, high = max) => {
            if (!sign || (!options.lockAspect && !delta[axis])) return;
            const hit = magnet(axis, [sign === 1 ? start + n : end - n],
                sign === 1 ? low - n : n - high, sign === 1 ? high - n : n - low, canvas, others, options);
            if (hit) return { length: n + sign * hit.shift, line: hit.line };
        };
        return { min, max, origin, snap, change: sign * delta[axis] };
    }
    const x = range('x', handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0);
    const y = range('y', handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0);
    if (!x.change && !y.change) return { rects: layout.rects, guides };
    if (x.max < x.min || y.max < y.min) return fail(outside);
    let w: number, h: number;
    if (options.lockAspect) {
        const low = Math.max(x.min / b.w, y.min / b.h), high = Math.min(x.max / b.w, y.max / b.h);
        if (low > high) return fail(outside);
        const sx = x.change / b.w, sy = y.change / b.h;
        let ratio = clamp(1 + (Math.abs(sx) >= Math.abs(sy) ? sx : sy), low, high);
        const a = x.snap(Math.round(b.w * ratio), Math.ceil(low * b.w), Math.floor(high * b.w));
        const c = y.snap(Math.round(b.h * ratio), Math.ceil(low * b.h), Math.floor(high * b.h));
        const rx = a ? a.length / b.w : undefined, ry = c ? c.length / b.h : undefined;
        if (rx !== undefined && (ry === undefined || Math.abs(rx - ratio) <= Math.abs(ry - ratio))) ratio = rx;
        else if (ry !== undefined) ratio = ry;
        w = Math.round(b.w * ratio);
        h = Math.round(b.h * ratio);
        if (a?.length === w) guides.push(a.line);
        if (c?.length === h) guides.push(c.line);
    } else {
        w = clamp(b.w + x.change, x.min, x.max);
        h = clamp(b.h + y.change, y.min, y.max);
        const a = x.snap(w), c = y.snap(h);
        if (a) { w = a.length; guides.push(a.line); }
        if (c) { h = c.length; guides.push(c.line); }
    }
    // Round shared edges exactly once in the same coordinate frame. Adjacent
    // tiles remain adjacent when a multi-selection is scaled.
    const left = x.origin(w), top = y.origin(h);
    const mapX = (p: number) => left + Math.round((p - b.x) * w / b.w);
    const mapY = (p: number) => top + Math.round((p - b.y) * h / b.h);
    return apply(selected.map(r => {
        const x = mapX(r.x), y = mapY(r.y);
        return { x, y, w: mapX(r.x + r.w) - x, h: mapY(r.y + r.h) - y };
    }), guides);
}

/** Row-major shelves in selection order, with room reserved for fixed slices. */
function wrap(rows: Box[], fixed: Box[], canvas: Box, gap: number, allowOverflow: boolean) {
    let x = 0, y = 0, shelf = 0;
    const placed: Box[] = [];
    for (const { w, h } of rows) {
        if (!allowOverflow && w > canvas.w) return;
        const limit = Math.max(canvas.w, w);
        for (;;) {
            if (!allowOverflow && y + h > canvas.h) return;
            const active = fixed.filter(r => y < r.y + r.h + gap && y + h + gap > r.y);
            for (const r of active) {
                if (x < r.x + r.w + gap && x + w + gap > r.x) x = r.x + r.w + gap;
            }
            if (x + w <= limit) break;
            if (!shelf && !active.length) return;
            y = shelf ? y + shelf + gap : Math.min(...active.map(r => r.y + r.h + gap));
            shelf = x = 0;
        }
        placed.push({ x, y, w, h });
        shelf = Math.max(shelf, h);
        x += w + gap;
    }
    return placed;
}

/** Align one slice to the canvas or multiple slices to their shared bounds.
 * Row, column and wrap follow the caller's selection order, never file order. */
export function arrangeLed(layout: Layout, ids: readonly string[], action: LedAction,
    options: LedArrangeOptions = {}): LedArrangeResult {
    const s = selection(layout, ids, options);
    if ('rects' in s) return s;
    const { group, selected, others, canvas, apply, fail } = s;
    const gap = action === 'tile' || action === 'wrap' || action === 'row' || action === 'column' ? options.gap ?? 0 : 0;
    if (!Number.isSafeInteger(gap) || gap < 0) return fail('間距須為零或正整數。');
    if (action === 'tile') {
        const n = selected.length;
        const aspect = selected.reduce((sum,r) => sum + r.w / r.h,0) / n;
        let cols = 0, best = Infinity;
        for (let i=1; i<=n; i++) {
            const rows = Math.ceil(n/i);
            const w = canvas.w-gap*(i-1), h = canvas.h-gap*(rows-1);
            if (w<i || h<rows) continue;
            const score = Math.abs(Math.log((w*rows/i/h)/aspect)) + (rows*i-n)/n;
            if (score<best) { best=score; cols=i; }
        }
        if (!cols) return fail('畫布放不下所有螢幕，請減少間距或放大畫布。');
        // Fill the short final row too. Round shared edges rather than tile
        // widths so that every pixel is used, even with odd canvas sizes.
        const rows = Math.ceil(n/cols), h = canvas.h-gap*(rows-1);
        return apply(selected.map((_,i) => {
            const x=i%cols, y=Math.floor(i/cols);
            const count=Math.min(cols,n-y*cols), w=canvas.w-gap*(count-1);
            const left=Math.round(x*w/count), top=Math.round(y*h/rows);
            return { x:left+gap*x, y:top+gap*y, w:Math.round((x+1)*w/count)-left, h:Math.round((y+1)*h/rows)-top };
        }));
    }
    if (action === 'wrap') {
        const placed = wrap(selected, others.sort((a, b) => a.x - b.x), canvas, gap, !!options.allowOverflow);
        return placed ? apply(placed) : fail('原尺寸無法按目前順序排入畫布，請縮小間距、調整順序或放大畫布。');
    }
    if (action === 'row' || action === 'column' || action === 'distributeX' || action === 'distributeY') {
        const axis = action === 'row' || action === 'distributeX' ? 'x' : 'y', dim = size(axis);
        const total = selected.reduce((sum, r) => sum + r[dim], 0), steps = selected.length - 1;
        const distribute = action === 'distributeX' || action === 'distributeY';
        if (distribute && steps < 2) return fail('等距排列需要至少三片 LED。');
        const room = group[dim] - total;
        if (distribute && room < 0) return fail('目前寬度或高度不足以等距排列，請先使用橫排或直排。');
        const order = selected.map((_, i) => i);
        if (distribute) order.sort((i, j) => selected[i][axis] - selected[j][axis]);
        const boxes = selected.map(r => ({ ...r }));
        let start = group[axis];
        if (!distribute && !options.allowOverflow) start = Math.max(0, Math.min(start, canvas[dim] - total - gap * steps));
        for (const [step, i] of order.entries()) {
            const r = boxes[i];
            r[axis] = start + (distribute ? Math.round(step * room / steps) : step * gap);
            if (action === 'row') r.y = group.y;
            if (action === 'column') r.x = group.x;
            start += r[dim];
        }
        return apply(boxes);
    }
    const ref = selected.length === 1 ? canvas : group;
    return apply(selected.map(r => {
        switch (action) {
            case 'left': return { ...r, x: ref.x };
            case 'right': return { ...r, x: ref.x + ref.w - r.w };
            case 'top': return { ...r, y: ref.y };
            case 'bottom': return { ...r, y: ref.y + ref.h - r.h };
            case 'centerX': return { ...r, x: ref.x + Math.round((ref.w - r.w) / 2) };
            case 'centerY': return { ...r, y: ref.y + Math.round((ref.h - r.h) / 2) };
        }
    }));
}
