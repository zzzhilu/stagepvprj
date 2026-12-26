'use client';

import { useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { mainDeck, surfaces } from '@/lib/plot/surfaces';
import { plotSpace } from '@/lib/plot/space';
import { registerPlan, type Registration, type Point2, type Anchor } from '@/lib/design/plan';

function deckAnchors() {
    const s = useStore.getState();
    const deck = mainDeck(surfaces(s, plotSpace(s)));
    if (!deck.obj || deck.mesh) return;
    const {width,depth,frame} = deck;
    const point = (x: number,z: number): Point2 => [
        frame.elements[0]*x + frame.elements[8]*z + frame.elements[12],
        frame.elements[2]*x + frame.elements[10]*z + frame.elements[14],
    ].map(v => Number(v.toFixed(5))) as Point2;
    return {
        name:deck.name, y:deck.center[1],
        world:[point(-width/2, depth/2), point(width/2,depth/2), point(-width/2,-depth/2)],
    };
}

type Picture = {url:string; size:Point2; name:string};
type Props = {
    registration: Registration | null;
    existing?: string | null;
    draft?: boolean;
    commit: (plan: Registration) => void;
};
const mark = (i: number) => String.fromCharCode(65+i);
const errorMessage = (e: unknown) => e instanceof Error ? e.message : '無法對位，請檢查圖檔與數值。';
const button = 'min-h-10 text-xs px-3 rounded-lg bg-slate-800 text-slate-100 hover:bg-slate-700 disabled:opacity-40';
const hint = 'text-xs text-slate-400 leading-relaxed';

function Field({label,value,change}:{label:string;value:number;change:(n:number)=>void}) {
    return <label className="min-w-0 block text-slate-400 text-xs">{label}
        <input type="number" step="any" aria-label={label} value={Number.isFinite(value) ? value : ''}
            onChange={e=>change(e.currentTarget.valueAsNumber)}
            className="block mt-1 w-full min-w-0 rounded-md bg-slate-950 text-sm text-white p-2 border border-slate-700" />
    </label>;
}

// Preserve the exact raster coordinates for alignment, but keep the actual
// WebGL reference texture small even on a phone with a very large survey.
async function textureUrl(img: HTMLImageElement) {
    const ratio = Math.min(1,2048/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth*ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight*ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('裝置無法預覽此圖片。');
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,'image/png'));
    if (!blob) throw new Error('無法製作對位預覽。');
    return URL.createObjectURL(blob);
}

export function PlanAlignment({registration,existing,draft,commit}:Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const file = useRef<HTMLInputElement>(null);
    const [picture, setPicture] = useState<Picture | null>(null);
    const [pending,setPending] = useState<Registration | null>(null);
    const [deck,setDeck] = useState<ReturnType<typeof deckAnchors>>();
    const [picking,pick] = useState(0);
    const [zoom,setZoom] = useState(1);
    const [error,setError] = useState('');
    const [busy,setBusy] = useState(false);
    const [overlay,setOverlay] = useState('');
    const request = useRef(0);
    const active = useStore(s=>s.floorReference);
    const shown = !!active && active.url === overlay;
    useEffect(() => () => { request.current++; },[]);
    useEffect(() => () => {
        if (picture?.url.startsWith('blob:')) URL.revokeObjectURL(picture.url);
    },[picture]);
    useEffect(() => () => {
        if (overlay) URL.revokeObjectURL(overlay);
        if (useStore.getState().floorReference?.url === overlay) useStore.setState({floorReference:null});
    },[overlay]);

    function open(next:Picture) {
        const base = deckAnchors();
        setDeck(base);
        setZoom(1);
        pick(0);
        const same = registration?.size.every((n,i)=>n===next.size[i]);
        if (registration && !same && draft) {
            setError('原圖應為 ' + registration.size.join(' × ') + ' px，所選圖片為 ' + next.size.join(' × ') + ' px。請使用相同裁切與解析度。');
            return false;
        }
        setPending(registration && same ? registration : {
            size:next.size, opacity:.42, y:base?.y ?? 0,
            anchors:[0,1].map(i=>({pixel:[NaN,NaN],world:base?.world[i] ?? [NaN,NaN]})),
        });
        setError(registration && !same ? '圖面尺寸已變更，請重新設定 A 與 B。' : '');
        dialog.current?.showModal();
        return true;
    }

    async function read(source: File | string) {
        const id = ++request.current;
        setError('');
        setBusy(true);
        let url = '';
        try {
            if (typeof source !== 'string' && (source.size > 32*1024*1024 || !/^image\/(jpeg|png|webp)$/.test(source.type)))
                throw new Error('請選取 32 MB 以內的 JPG、PNG 或 WebP。');
            url = typeof source === 'string' ? source : URL.createObjectURL(source);
            const img = new Image();
            img.crossOrigin='anonymous';
            img.src=url;
            await img.decode();
            if (id !== request.current) return;
            const next: Picture = {url,size:[img.naturalWidth,img.naturalHeight],name:typeof source === 'string' ? '專案平面圖' : source.name};
            if (!open(next)) return;
            setPicture(next);
            setOverlay('');
            url='';
        } catch(e) {
            if (id === request.current) setError(errorMessage(e));
        } finally {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
            if (id === request.current) setBusy(false);
        }
    }

    function update(index:number, patch:Partial<Anchor>) {
        if (pending) setPending({...pending,anchors:pending.anchors.map((a,i)=>i===index?{...a,...patch}:a)});
    }
    let fit:ReturnType<typeof registerPlan> | undefined, reason = '';
    if (pending) {
        try {
            fit=registerPlan(pending);
            if (fit.residual > .15) reason='檢核誤差超過 0.15 m，請確認方向、單位與裁切。';
        } catch (e) {
            reason=errorMessage(e);
        }
    }

    async function apply() {
        if (!pending || !picture || !fit || reason || busy) return;
        const id=++request.current;
        setBusy(true);
        let url='';
        try {
            const img = new Image();
            img.crossOrigin='anonymous';
            img.src=picture.url;
            await img.decode();
            url=await textureUrl(img);
            if (id !== request.current) return;
            commit(pending);
            setOverlay(url);
            useStore.setState({floorReference:{url,plan:pending}});
            url='';
            setError('');
            dialog.current?.close();
        } catch(e) {
            if (id === request.current) setError(errorMessage(e));
        } finally {
            if (url) URL.revokeObjectURL(url);
            if (id === request.current) setBusy(false);
        }
    }
    return <section className="min-w-0 space-y-2 text-left text-white" aria-label="平面圖對位">
        <p className="text-sm font-medium">平面圖對位</p>
        {registration && <p className={hint}>{registration.size.join(' × ')} px　{registration.anchors.length} 點　Y {registration.y} m</p>}
        <div className="flex flex-wrap gap-2">
            <input type="file" aria-label="選擇本機平面圖" ref={file} accept="image/jpeg,image/png,image/webp" hidden
                onChange={e=>{const f=e.currentTarget.files?.[0]; e.currentTarget.value=''; if(f) void read(f);}} />
            <button type="button" className={button} disabled={busy} onClick={()=>file.current?.click()}>{picture?'更換本機圖':'選擇本機平面圖'}</button>
            {existing && <button type="button" className={button} disabled={busy} onClick={()=>void read(existing)}>使用專案圖</button>}
            {picture && <button type="button" className={button} disabled={busy} onClick={()=>open(picture)}>調整對位</button>}
            {overlay && registration && <button type="button" className={button}
                onClick={()=>useStore.setState({floorReference:shown ? null : {url:overlay,plan:registration}})}>
                {shown?'隱藏疊圖':'顯示疊圖'}
            </button>}
            {shown && <button type="button" className={button} aria-pressed={!!active.through}
                onClick={()=>useStore.setState({floorReference:{...active,through:!active.through}})}>
                {active.through?'恢復遮擋':'看穿遮擋'}
            </button>}
        </div>
        <p className={hint}>{draft?'修改對位會重算所有依圖定位的物件。':'調整只影響疊圖，不移動已有模型。'} 本機圖只供這次核對，重開後可用同一張圖復原。</p>
        {error && <p role="alert" className="text-amber-200 text-xs">{error}</p>}
        <dialog ref={dialog} aria-label="校正舞台平面圖" onCancel={e=>{if(busy)e.preventDefault();}}
            className="fixed inset-0 m-auto w-[96vw] max-w-5xl max-h-[94dvh] bg-slate-900 text-slate-100 rounded-2xl overflow-auto p-4 backdrop:bg-black/75">
            {picture && pending && <>
                <div className="flex items-center justify-between gap-3 mb-3">
                    <div className="min-w-0"><h3 className="text-base font-semibold">校正舞台平面圖</h3>
                        <p className="text-xs text-slate-400 truncate">{picture.name}　{picture.size.join(' × ')} px</p></div>
                    <button type="button" className={button} disabled={busy} onClick={()=>dialog.current?.close()}>取消</button>
                </div>
                <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_21rem]">
                    <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-xs text-teal-200">點圖標記 {mark(picking)}，可放大後捲動</span>
                            <select className={button+' [color-scheme:dark]'} aria-label="平面圖縮放" value={zoom} onChange={e=>setZoom(Number(e.target.value))}>
                                {[1,2,4,8].map(v=><option key={v} value={v}>{v} ×</option>)}
                            </select>
                        </div>
                        <div className="overflow-auto rounded-lg bg-slate-950 max-h-[46dvh] md:max-h-[66dvh]">
                            <div className="relative" style={{width:100*zoom+'%'}}>
                                <img className="w-full block cursor-crosshair" src={picture.url} alt="平面圖定位點" draggable={false}
                                    crossOrigin="anonymous" onClick={e=>{
                                        const r=e.currentTarget.getBoundingClientRect();
                                        const p=(n:number)=>Math.round(n*10)/10;
                                        update(picking,{pixel:[p((e.clientX-r.left)*picture.size[0]/r.width),p((e.clientY-r.top)*picture.size[1]/r.height)]});
                                        pick(Math.min(picking+1,pending.anchors.length-1));
                                    }} />
                                {pending.anchors.map(({pixel},i)=>pixel.every(Number.isFinite) && <span key={i}
                                    className="absolute pointer-events-none grid place-content-center text-xs text-white font-semibold bg-rose-600 size-6 rounded-full border-2 border-white -translate-x-1/2 -translate-y-1/2"
                                    style={{left:100*pixel[0]/picture.size[0]+'%',top:100*pixel[1]/picture.size[1]+'%'}}>{mark(i)}</span>)}
                            </div>
                        </div>
                        <p className={hint+' mt-2'}>選兩個相距較遠的已知點。X 向觀眾視角右方，Z 向觀眾。建議用另一角作獨立檢核。</p>
                    </div>
                    <div className="space-y-3 min-w-0">
                        {deck && <button type="button" className={button} onClick={()=>{
                            setPending({...pending,y:deck.y,anchors:pending.anchors.map((a,i)=>({...a,world:deck.world[i]??a.world}))});
                        }}>沿用{deck.name}前緣左右角與後左角</button>}
                        {pending.anchors.map((a,i)=><div key={i} className="grid gap-1.5 grid-cols-[2.2rem_repeat(4,minmax(0,1fr))] items-end">
                            <button type="button" className={'h-10 rounded-md '+(i===picking?'bg-teal-700':'bg-slate-700')} onClick={()=>pick(i)}>{mark(i)}</button>
                            {(['pixel','world'] as const).map(k=>[0,1].map(axis=>
                                <Field key={k+axis} label={mark(i)+' '+(k==='pixel'?['U px','V px']:['X m','Z m'])[axis]}
                                    value={a[k][axis]} change={n=>{const p:Point2=[...a[k]];p[axis]=n;update(i,{[k]:p});}} />))}
                        </div>)}
                        <div className="flex gap-2 flex-wrap">
                            {pending.anchors.length<8 && <button type="button" className={button} onClick={()=>{
                                const n=pending.anchors.length;
                                setPending({...pending,anchors:[...pending.anchors,{pixel:[NaN,NaN],world:deck?.world[n]??[NaN,NaN]}]});pick(n);
                            }}>＋ 檢核點</button>}
                            {pending.anchors.length>2 && <button type="button" className={button}
                                onClick={()=>{setPending({...pending,anchors:pending.anchors.slice(0,-1)});pick(0);}}>移除末點</button>}
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="台面高度 Y (m)" value={pending.y} change={y=>setPending({...pending,y})} />
                            <label className={hint}>不透明度 {Math.round(100*pending.opacity)}%
                                <input className="w-full block my-2 accent-teal-300" type="range" min=".05" max="1" step=".01"
                                    value={pending.opacity} onChange={e=>setPending({...pending,opacity:e.currentTarget.valueAsNumber})} />
                            </label>
                        </div>
                        {fit && <p className="text-sm text-teal-200">{fit.width.toFixed(2)} × {fit.depth.toFixed(2)} m　{(fit.yaw*180/Math.PI).toFixed(2)}°
                            <br/>{fit.errors.length?'最大檢核誤差 '+fit.residual.toFixed(3)+' m':'僅兩點，未獨立檢核'}</p>}
                        {reason && <p className="text-xs text-amber-200">{reason}</p>}
                        {error && <p role="alert" className="text-xs text-amber-200">{error}</p>}
                        <button type="button" disabled={busy || !!reason || !fit} onClick={()=>void apply()}
                            className="bg-teal-300 text-slate-950 font-semibold rounded-lg w-full py-3 text-sm disabled:opacity-40">
                            {busy?'處理中…':draft?'套用對位並重算草稿':'套用對位並顯示疊圖'}
                        </button>
                    </div>
                </div>
            </>}
        </dialog>
    </section>;
}
