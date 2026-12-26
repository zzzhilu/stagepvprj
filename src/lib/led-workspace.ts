import type { LedLayout, LedLayoutRect, StageObject } from '@/store/useStore';
import type { ArenaBox, ArenaDocument, ArenaSlice } from './arena';
import { getObjectDisplayName } from './object-utils';

export type Resolution = { w:number; h:number };
export type LedPanel = { id:string; name:string; native?: Resolution };
export type ArenaSource = { xml:string; parsed:ArenaDocument; filename:string };
export type Mapping = { ids:string[]; reasons:string[] };
export const DEFAULT_SCREEN = 'Screen 1';
export const validDimension = (n:number) => Number.isInteger(n) && n > 0 && n <= 32768;
export const cleanSize = (n:number) => Math.max(1,Math.round(n));

export function panelsOf(objects: StageObject[]): LedPanel[] {
    return objects.filter(o => o.type === 'static_LED' || o.type === 'moving_LED' ||
        o.material_id === 'emissive' || o.material_id === 'emissiveMesh').map(o => ({
        id:o.id, name:getObjectDisplayName(o) || o.id, native:o.ledResolution,
    }));
}
export function freshId() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return 'layout_' + Array.from(bytes,n => n.toString(16).padStart(2,'0')).join('');
}
export function uniqueLayoutName(proposal:string, layouts: LedLayout[]) {
    const base = proposal.trim().slice(0,80) || '新排列';
    const taken = new Set(layouts.map(l => l.name.trim().toLowerCase()));
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = base + ' ' + i;
    return name;
}
function labelKey(name:string) {
    return name.normalize('NFKC').trim().toLowerCase().replace(/[\s_.-]+/g,'');
}

// Assign only a one-to-one match. A coincidental size may never take a
// panel which has a unique exact name on a later row.
export function mapArena(slices:ArenaSlice[], panels:LedPanel[]): Mapping {
    const ids = slices.map(() => '');
    const reasons = slices.map(() => '未對應');
    const used = new Set<string>();
    for (const pass of ['name','size']) {
        const candidates = slices.map((s,i) => ids[i] ? [] : panels.filter(p => {
            if (used.has(p.id)) return false;
            if (pass === 'name') return !!labelKey(s.name) && labelKey(p.name) === labelKey(s.name);
            return !!p.native && p.native.w === Math.round(s.w) && p.native.h === Math.round(s.h);
        }));
        const demand = new Map<string,number>();
        for (const matches of candidates) for (const p of matches) demand.set(p.id,(demand.get(p.id) || 0)+1);
        candidates.forEach((matches,i) => {
            if (matches.length !== 1 || demand.get(matches[0].id) !== 1) return;
            ids[i] = matches[0].id;
            reasons[i] = pass === 'name' ? '名稱' : '唯一尺寸';
            used.add(ids[i]);
        });
    }
    return { ids, reasons };
}

export function box(r:ArenaBox):ArenaBox { return { x:r.x, y:r.y, w:r.w, h:r.h }; }
export function rounded(r:ArenaBox):ArenaBox {
    return { x:Math.round(r.x), y:Math.round(r.y), w:cleanSize(r.w), h:cleanSize(r.h) };
}
function same(a:ArenaBox,b:ArenaBox) {
    return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

export function importLayout(source:ArenaSource, ids:string[], id:string, name:string):LedLayout {
    const {canvasWidth,canvasHeight,slices} = source.parsed;
    const used = ids.filter(Boolean);
    if (used.length !== new Set(used).size) throw new Error('每個 LED 只能對應一個 Slice，請修正重複指定。');
    if (ids.length !== slices.length || !used.length) throw new Error('請至少對應一片 LED。');
    const rects = slices.flatMap((slice,i) => {
        if (!ids[i]) return [];
        const { name, output, sourceId, inputLocked, outputLocked, screen, screenWidth, screenHeight } = slice;
        const arena = { name, ...(output && {output:rounded(output)}), ...(sourceId && {sourceId}),
            ...(screen && {screen}), ...(screenWidth && {screenWidth}), ...(screenHeight && {screenHeight}),
            ...(inputLocked && {inputLocked}), ...(outputLocked && {outputLocked}) };
        return [{ objectId:ids[i], ...rounded(slice), enabled:slice.enabled, arena }];
    });
    return { id, name, canvasWidth, canvasHeight, rects, manualOnly:true };
}

// Legacy projects may keep rectangles for models removed before UV editing
// was introduced. Keep these records verbatim in the project, outside all
// geometry operations. Only an explicit rebind or removal may change them.
export function splitLinked(layout:LedLayout, names:Record<string,string>) {
    const missing:LedLayoutRect[]=[], linked:LedLayoutRect[]=[];
    for (const r of layout.rects) (Object.hasOwn(names,r.objectId) ? linked : missing).push(r);
    return { placed:missing.length ? {...layout,rects:linked} : layout, missing };
}

export function bindOldRect(layout:LedLayout,from:string,to:string,names:Record<string,string>) {
    if (!from || !Object.hasOwn(names,to) || Object.hasOwn(names,from) ||
        layout.rects.some(r=>r.objectId===to) || !layout.rects.some(r=>r.objectId===from)) return layout;
    return { ...layout,rects:layout.rects.map(r=>r.objectId===from ? {...r,objectId:to} : r) };
}

export function screens(layout:LedLayout) {
    const result = new Map<string,Resolution>();
    for (const r of layout.rects) {
        const key = r.arena?.screen || DEFAULT_SCREEN;
        const curr = result.get(key);
        result.set(key,{
            w:r.arena?.screenWidth || curr?.w || layout.canvasWidth,
            h:r.arena?.screenHeight || curr?.h || layout.canvasHeight,
        });
    }
    if (!result.size) result.set(DEFAULT_SCREEN,{ w:layout.canvasWidth,h:layout.canvasHeight });
    return result;
}
export function viewOf(layout:LedLayout, screen:string | null) {
    if (screen === null) return layout;
    const size = screens(layout).get(screen);
    return { canvasWidth:size?.w ?? layout.canvasWidth, canvasHeight:size?.h ?? layout.canvasHeight,
        rects:layout.rects.filter(r => (r.arena?.screen || DEFAULT_SCREEN) === screen)
            .map(r => ({ ...r, ...box(r.arena?.output || r) })) };
}

export function applyView(layout: LedLayout, screen:string|null, next: LedLayoutRect[], names:Record<string,string>):LedLayout {
    const map = new Map(next.map(r => [r.objectId,r]));
    const rects = layout.rects.map(r => {
        const n = map.get(r.objectId);
        if (!n) return r;
        if (screen === null) {
            if (r.arena?.inputLocked || same(r,n)) return r;
            return { ...r,...box(n) };
        }
        if ((r.arena?.screen || DEFAULT_SCREEN) !== screen || r.arena?.outputLocked ||
            same(r.arena?.output || r,n)) return r;
        return { ...r, arena:{name:names[r.objectId] || r.objectId, ...r.arena,screen,output:box(n)} };
    });
    return { ...layout,rects };
}

// In copy mode retain all unassigned layers and restore subpixel originals
// when the user has not changed the corresponding integer editor box.
export function toArena(layout:LedLayout,names:Record<string,string>,source?:ArenaSource) {
    const project = { name:layout.name, canvasWidth:layout.canvasWidth, canvasHeight:layout.canvasHeight };
    const sizes = screens(layout);
    if (!source) return { ...project, slices:layout.rects.map(r => {
        const screen = r.arena?.screen || DEFAULT_SCREEN;
        const size = sizes.get(screen)!;
        return { name:r.arena?.name || names[r.objectId] || r.objectId, ...box(r), enabled:r.enabled !== false,
            output:box(r.arena?.output ?? r), screen,screenWidth:size.w,screenHeight:size.h };
    }) };
    const sourceById = new Map(source.parsed.slices.map(s => [s.sourceId,s]));
    const mapped = new Map<string,ArenaSlice>();
    for (const r of layout.rects) {
        const meta = r.arena;
        const original = sourceById.get(meta?.sourceId);
        if (!meta?.sourceId || !original || mapped.has(meta.sourceId)) {
            throw new Error('有新增或無法對應的 Slice。請另存為新的虛擬輸出預設。');
        }
        const input = same(r,rounded(original)) ? box(original) : box(r);
        const output = !meta.output || (original.output && same(meta.output,rounded(original.output))) ?
            original.output : box(meta.output);
        mapped.set(meta.sourceId,{ ...original,...input,output, name:meta.name, enabled:r.enabled !== false,
            screen:meta.screen,screenWidth:meta.screenWidth,screenHeight:meta.screenHeight });
    }
    if (!mapped.size) throw new Error('沒有對應到原始 Slice。');
    return { ...project, slices:source.parsed.slices.map(s => s.sourceId && mapped.get(s.sourceId) || s) };
}

export function checkBoard(board:Pick<LedLayout,'canvasWidth'|'canvasHeight'|'rects'>) {
    const {canvasWidth:w,canvasHeight:h,rects} = board;
    const active = rects.filter(r => r.enabled !== false);
    const outside = active.filter(r => r.x < 0 || r.y < 0 || r.x+r.w > w || r.y+r.h > h);
    const overlaps = new Set<string>();
    const sorted = [...active].sort((a,b) => a.x-b.x);
    for (let i=0;i<sorted.length;i++) {
        const a=sorted[i];
        for (let j=i+1;j<sorted.length && sorted[j].x < a.x + a.w;j++) {
            const b=sorted[j];
            if (a.y < b.y+b.h && b.y < a.y+a.h) {
                overlaps.add(a.objectId); overlaps.add(b.objectId);
            }
        }
    }
    return { outside, overlaps, enabled:active.length };
}
