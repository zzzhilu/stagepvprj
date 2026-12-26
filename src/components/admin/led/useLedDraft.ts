'use client';

import { useMemo, useState } from 'react';
import { useStore, type LedLayout } from '@/store/useStore';
import {
    freshId, importLayout, panelsOf, splitLinked, uniqueLayoutName, validDimension,
    type ArenaSource, type Resolution,
} from '@/lib/led-workspace';

type Sheet = { layout:LedLayout; native:Record<string,Resolution> };
type History = { now:Sheet; undo:Sheet[]; redo:Sheet[] };

function blank(layouts:LedLayout[],width=1920,height=1080): LedLayout {
    return {id:freshId(),name:uniqueLayoutName('排列 '+(layouts.length+1),layouts),
        canvasWidth:width,canvasHeight:height,rects:[]};
}
function initial():LedLayout | undefined {
    const {ledLayouts,activeLedLayoutId}=useStore.getState();
    return ledLayouts.find(l=>l.id===activeLedLayoutId) || ledLayouts[0];
}

export function useLedDraft(notify:(s:string)=>void) {
    const storeLayouts=useStore(s=>s.ledLayouts);
    const objects=useStore(s=>s.stageObjects);
    const activeId=useStore(s=>s.activeLedLayoutId);
    const [base,setBase]=useState(initial);
    const [unlinkedAtOpen]=useState(()=>{
        const known=new Set(panelsOf(objects).map(p=>p.id));
        return new Set(storeLayouts.flatMap(l=>l.rects.filter(r=>!known.has(r.objectId))));
    });
    const [history,setHistory]=useState<History>(()=>({
        now:{layout:base || blank(storeLayouts),native:{}},undo:[],redo:[],
    }));
    const [saved,setSaved]=useState<Sheet | null>(history.now);
    const [sources,setSources]=useState<Map<string,ArenaSource>>(()=>new Map());
    const {layout,native}=history.now;
    const dirty=history.now!==saved;
    const source=sources.get(layout.id);
    const panels=useMemo(()=>panelsOf(objects).map(p=>native[p.id]?{...p,native:native[p.id]}:p),[objects,native]);
    const names=useMemo(()=>Object.fromEntries(panels.map(p=>[p.id,p.name])),[panels]);

    const {placed,missing}=useMemo(()=>splitLinked(layout,names),[layout,names]);

    function patch(fn:(s:Sheet)=>Sheet) {
        setHistory(prev=>{
            const now=fn(prev.now);
            return now===prev.now ? prev : {now,undo:[...prev.undo.slice(-59),prev.now],redo:[]};
        });
    }
    function change(fn:(layout:LedLayout)=>LedLayout) {
        patch(s=>({ ...s,layout:fn(s.layout) }));
    }
    function resize(id:string,size:Resolution) {
        patch(s=>({...s,native:{...s.native,[id]:size}}));
    }
    function undo() {
        setHistory(h=>h.undo.length ? {undo:h.undo.slice(0,-1),now:h.undo[h.undo.length-1],redo:[h.now,...h.redo]} : h);
    }
    function redo() {
        setHistory(h=>h.redo.length ? {undo:[...h.undo,h.now],now:h.redo[0],redo:h.redo.slice(1)} : h);
    }
    function leave() {
        return !dirty || window.confirm('這份排列還有未套用的變更。確定捨棄？');
    }
    function reset(next:LedLayout,existing:boolean,unwritten=false) {
        const now={layout:next,native:{}};
        setHistory({now,undo:[],redo:[]});
        setBase(existing ? next : undefined);
        setSaved(unwritten ? null : now);
        notify('');
    }
    function attach(data:ArenaSource,id=layout.id) {
        // Original documents stay in memory while the workbench is open.
        setSources(old=>new Map(old).set(id,data));
        notify('已連回原檔，可匯出保留路由的副本。');
    }
    function createFrom(data:ArenaSource,ids:string[]) {
        if (!leave()) return false;
        try {
            const name=uniqueLayoutName(data.parsed.name || data.filename.replace(/\.xml$/i,''),storeLayouts);
            const next=importLayout(data,ids,freshId(),name);
            reset(next,false,true);
            attach(data,next.id);
            notify('已匯入新草稿。確認對位後再存入專案。');
            return true;
        } catch(e) {
            notify(e instanceof Error ? e.message : '無法建立排列。');return false;
        }
    }
    function choose(id:string) {
        const next=storeLayouts.find(l=>l.id===id);
        if (!next || id===layout.id || !leave()) return false;
        reset(next,true);
        return true;
    }
    function create(duplicate:boolean) {
        if (!duplicate && !leave()) return false;
        if (duplicate) {
            const next={...layout,id:freshId(),name:uniqueLayoutName(layout.name+' 副本',storeLayouts),manualOnly:true};
            reset(next,false,true);
            if (source) attach(source,next.id);
            if (Object.keys(native).length) patch(s=>({...s,native}));
        } else reset(blank(storeLayouts,layout.canvasWidth,layout.canvasHeight),false,true);
        return true;
    }

    function remove() {
        const s=useStore.getState();
        if (!base) {
            if (!leave()) return false;
        } else {
            const used=s.gdriveVideos.filter(v=>v.layoutId===layout.id);
            const msg='確定刪除「'+base.name+'」？'+(used.length ?
                '原本綁定的 '+used.length+' 支影片將回到預設 UV。':'');
            if(!window.confirm(msg))return false;
            if (s.ledLayouts.find(l=>l.id===layout.id)!==base) { notify('排列已有其他更新，請重新開啟。');return false; }
            useStore.setState({
                ledLayouts:s.ledLayouts.filter(l=>l.id!==layout.id),
                activeLedLayoutId:s.activeLedLayoutId===layout.id?null:s.activeLedLayoutId,
                ...(s.clientLayoutOverride===layout.id && {clientLayoutOverride:null}),
                ...(used.length>0 && {gdriveVideos:s.gdriveVideos.map(v=>v.layoutId===layout.id?{...v,layoutId:'__default__'}:v)}),
            });
        }
        const next=initial();
        reset(next || blank([]),!!next);
        return true;
    }

    function save(activate:boolean) {
        const s=useStore.getState();
        const prior=s.ledLayouts.find(l=>l.id===layout.id);
        if (base!==prior) return notify('排列在編輯期間已更新，請重新開啟或另存副本。');
        if (!layout.name.trim() || s.ledLayouts.some(l=>l.id!==layout.id &&
            l.name.trim().toLowerCase()===layout.name.trim().toLowerCase())) return notify('排列名稱空白或重複，請換一個名稱。');
        if (!validDimension(layout.canvasWidth)||!validDimension(layout.canvasHeight)) return notify('請確認畫布尺寸。');
        if (new Set(layout.rects.map(r=>r.objectId)).size!==layout.rects.length ||
            layout.rects.some(r=>!validDimension(r.w)||!validDimension(r.h)||!Number.isFinite(r.x)||!Number.isFinite(r.y))) {
            return notify('有重複對應或無效的 LED 尺寸，尚未套用。');
        }
        const currentIds=new Set(panelsOf(s.stageObjects).map(p=>p.id));
        if (layout.rects.some(r=>!currentIds.has(r.objectId) && !unlinkedAtOpen.has(r))) {
            return notify('編輯期間有 LED 離開舞台，請重新開啟再對應。');
        }
        if ((activate || layout.id===s.activeLedLayoutId) && !placed.rects.some(r=>r.enabled!==false) &&
            !window.confirm('此排列中沒有開啟的 LED，套用後會全黑。確定繼續？')) return;
        const next=prior ? s.ledLayouts.map(l=>l.id===layout.id?layout:l) : [...s.ledLayouts,layout];
        const size=new TextEncoder().encode(JSON.stringify(next)).byteLength;
        if (size>700*1024 && size>new TextEncoder().encode(JSON.stringify(s.ledLayouts)).byteLength) {
            return notify('排列資料過大。請先匯出 XML 並減少片數，再存入專案。');
        }
        useStore.setState({
            ledLayouts:next,
            ...(Object.keys(native).length>0 && {stageObjects:s.stageObjects.map(o=>native[o.id]?{...o,ledResolution:native[o.id]}:o)}),
            ...(activate && {activeLedLayoutId:layout.id,clientLayoutOverride:undefined,clientSingleLedLayout:null}),
        });
        reset(layout,true);
        notify(activate ? '已套用到舞台，專案會自動儲存。' : '已交給專案自動儲存，保留目前選用的排列。');
    }
    return {layout,placed,missing,panels,names,activeId,layouts:storeLayouts,base,source,dirty,
        canUndo:!!history.undo.length,canRedo:!!history.redo.length,
        change,resize,undo,redo,choose,create,remove,createFrom,attach,leave,save};
}

export type LedDraft = ReturnType<typeof useLedDraft>;
