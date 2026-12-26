import type { LedLayout, StageObject } from '@/store/useStore';

type PixelScreen = Pick<StageObject, 'id' | 'name' | 'type' | 'ledResolution'> & Partial<Pick<StageObject,'instances'|'material_id'>>;
type NativeScreen = PixelScreen & { ledResolution: { w:number; h:number } };
type LayoutState = {
    ledLayouts: LedLayout[];
    activeLedLayoutId: string | null;
    clientLayoutOverride?: string | null;
    clientSingleLedLayout?: LedLayout | null;
    cameraStreamActive?: boolean;
};

const SINGLE = '__stagepv_single__:';
export function singleLedId(objectId: string) { return SINGLE + objectId; }

function pixels(w: number, h: number) {
    return Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0;
}

function receivesVideo(obj: PixelScreen) {
    // Older model imports can be classified as props with an explicit LED material.
    if (obj.material_id) return obj.material_id === 'emissive' || obj.material_id === 'emissiveMesh';
    return obj.type === 'moving_LED' || obj.type === 'static_LED';
}

function nativeScreen(obj: PixelScreen): obj is NativeScreen {
    return !!obj.id && receivesVideo(obj) && !!obj.ledResolution && pixels(obj.ledResolution.w, obj.ledResolution.h);
}

// Several instances of one object share a material, so a native size alone
// cannot select one physical face among them.
function oneFace(obj: PixelScreen) { return !obj.instances || obj.instances.length === 1; }

// A live frame only carries this ID. Reconstruct one full-frame UV rectangle
// from the viewer's own LED definition, never from a remote layout or URL.
export function singleLedLayout(id: string | null | undefined, objects: PixelScreen[]): LedLayout | null {
    if (typeof id !== 'string' || !id.startsWith(SINGLE)) return null;
    const objectId = id.slice(SINGLE.length);
    const object = objects.find(o => o.id === objectId);
    if (!object || !nativeScreen(object) || !oneFace(object)) return null;
    const { w, h } = object.ledResolution;
    return {
        id, name:'單屏 · ' + (object.name?.trim() || objectId), canvasWidth:w, canvasHeight:h,
        rects:[{ objectId, x:0, y:0, w, h, enabled:true }],
    };
}

// A local camera or screen cast has no relation to the geometry of the Drive
// movie. Leave the single-screen choice intact for when that movie resumes.
export function projectedLayoutOverride(state: LayoutState) {
    const id = state.clientLayoutOverride;
    return state.cameraStreamActive && id && id === state.clientSingleLedLayout?.id ? undefined : id;
}

// Stable references are important here. Every emissive mesh subscribes to
// this selector on every frame but changes its material only on a real switch.
export function resolveClientLayout(state: LayoutState) {
    const override = projectedLayoutOverride(state);
    const id = override === undefined ? state.activeLedLayoutId : override;
    if (!id) return null;
    if (state.clientSingleLedLayout?.id === id) return state.clientSingleLedLayout;
    return state.ledLayouts.find(l => l.id === id) ?? null;
}

// Preserve the historical filename rules. Explicit assignment is allowed to
// select any layout. Imported manual-only layouts never claim an automatic match.
export function matchLayoutByFilename(filename: string, layouts: Pick<LedLayout,'id'|'name'|'manualOnly'>[], multipart = false) {
    const tokens = filename.toLowerCase().replace(/\.[^.]+$/, '').split(/[_\s-]+/).filter(Boolean);
    const sorted = layouts.filter(l => !l.manualOnly && l.name?.trim()).sort((a,b) => b.name.length-a.name.length);
    for (const l of sorted) {
        if (tokens.includes(l.name.toLowerCase().trim())) return l.id;
    }
    for (const l of sorted) {
        const name = l.name.toLowerCase().trim();
        const endsWithDigit = /\d$/.test(name);
        for (const token of tokens) {
            const start = token.indexOf(name);
            if (start < 0 || (endsWithDigit && /\d/.test(token[start + name.length] ?? ''))) continue;
            return l.id;
        }
    }
    // Newly created layouts and Arena presets often contain spaces. On
    // opt-in Drive projects, try their complete names only after both legacy
    // passes so file conventions already in use keep their original priority.
    if (multipart) {
        for (const l of sorted) {
            const parts=l.name.toLowerCase().trim().split(/[_\s-]+/).filter(Boolean);
            if (parts.length>1 && tokens.some((word,i)=>word===parts[0] &&
                parts.every((p,j)=>tokens[i+j]===p))) return l.id;
        }
    }
    return null;
}

// A pixel of rounding along one edge is common in resized exports (854×480).
// Also cap the relative error at 0.2% so a tiny thumbnail cannot match by luck.
function proportional(w: number, h: number, cw: number, ch: number) {
    const a = w * ch, b = h * cw;
    const delta = Math.abs(a - b);
    return delta <= Math.max(w,h,cw,ch) && delta <= Math.max(a,b) * .002;
}

/**
 * First non-empty tier wins. A tie there is a stop, not permission to
 * use another panel of a lower tier. null explicitly means the model's UVs.
 */
type Match = { id:string | null; reason:'exact'|'ratio'|'conflict'|'multiple-faces'|'none' };

export function inspectLedMatch(width:number, height:number, layouts: LedLayout[], objects: PixelScreen[]): Match {
    const fallback:Match={id:null,reason:'none'};
    if (!pixels(width,height)) return fallback;
    // A saved layout can outlive a model replacement. Never claim a size for
    // a layout with no active LED left to display the image.
    const receivers = new Set(objects.filter(receivesVideo).map(o=>o.id));
    const designs = layouts.filter(l => l.id && !l.manualOnly && pixels(l.canvasWidth,l.canvasHeight) &&
        l.rects?.some(r => r.enabled !== false && receivers.has(r.objectId) && r.w > 0 && r.h > 0));
    const screens = objects.filter(nativeScreen);
    const conflict:Match={id:null,reason:'conflict'};
    for (const exact of [true,false]) {
        const reason = exact ? 'exact' : 'ratio';
        const matches = (w:number,h:number) => exact ? width === w && height === h : proportional(width,height,w,h);
        const named = designs.filter(l => matches(l.canvasWidth,l.canvasHeight));
        if (named.length) return named.length === 1 ? {id:named[0].id,reason} : conflict;
        const singles = screens.filter(s => matches(s.ledResolution.w,s.ledResolution.h));
        if (singles.length) {
            if (singles.length !== 1) return conflict;
            if (!oneFace(singles[0])) return {id:null,reason:'multiple-faces'};
            const id = singleLedId(singles[0].id);
            return layouts.some(l => l.id === id) ? conflict : {id,reason};
        }
    }
    return fallback;
}

export function matchLedLayout(width:number, height:number, layouts: LedLayout[], objects: PixelScreen[]): string | null {
    return inspectLedMatch(width,height,layouts,objects).id;
}
