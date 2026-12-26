'use client';

import type { LedLayout, LedLayoutRect } from '@/store/useStore';
import { box, DEFAULT_SCREEN, screens, type Resolution } from '@/lib/led-workspace';
import type { LedDraft } from './useLedDraft';
import { Field, TextField, Tool } from './LedTools';
import css from './workbench.module.css';

type Props = {
    draft: LedDraft;
    board: Pick<LedLayout,'canvasWidth'|'canvasHeight'|'rects'>;
    screen:string|null;
    selected:string[];
    locked:boolean;
    lock:boolean;
    overflow:boolean;
    setLock:(value:boolean)=>void;
    toggle:(enable:boolean)=>void;
    onCommit:(next:LedLayoutRect[])=>void;
    onScreen:(screen:string)=>void;
    remove:()=>void;
    notify:(s:string)=>void;
};

export function LedInspector({draft,board,screen,selected,locked,lock,setLock,toggle,onCommit,onScreen,remove,notify,overflow}:Props) {
    const {names,panels,change}=draft;
    const active=board.rects.filter(r=>selected.includes(r.objectId));
    const one=active.length===1?active[0]:undefined;
    const title=one ? names[one.objectId] : active.length ? '已選 '+active.length+' 片' : '選取 LED';
    const panel=one && panels.find(p=>p.id===one.objectId);
    const on=active.some(r=>r.enabled!==false);
    const outputs=screens(draft.placed);

    function modify(k:'x'|'y'|'w'|'h',v:number) {
        if(!one || locked)return;
        const next={...box(one),[k]:v};
        if(lock && k==='w')next.h=Math.max(1,Math.round(one.h*next.w/one.w));
        if(lock && k==='h')next.w=Math.max(1,Math.round(one.w*next.h/one.h));
        if(!overflow && (next.x<0||next.y<0||next.x+next.w>board.canvasWidth||next.y+next.h>board.canvasHeight)) {
            const left=one.x<0||one.y<0||one.x+one.w>board.canvasWidth||one.y+one.h>board.canvasHeight;
            if(!left)return notify('位置超出範圍。請先調整尺寸或開啟「允許超出畫布」。');
        }
        onCommit(board.rects.map(r=>r===one?{...r,...next}:r));
    }
    function setNative(k:'w'|'h',v:number) {
        if(!one || !panel)return;
        const native:Resolution={w:panel.native?.w||one.w,h:panel.native?.h||one.h,[k]:v};
        draft.resize(one.objectId,native);
    }
    function assign(target:string) {
        const size=outputs.get(target) ?? {w:board.canvasWidth,h:board.canvasHeight};
        change(l=>({...l,rects:l.rects.map(r=>!selected.includes(r.objectId) ? r : {...r,arena:{
            name:names[r.objectId]||r.objectId,...r.arena,screen:target,screenWidth:size.w,screenHeight:size.h,
            output:box(r.arena?.output||r),
        }})}));
        onScreen(target);
    }
    return <section className={css.group}>
        <h4><span title={title}>{title}</span>{one && <small>{one.enabled===false?'停用':'px'}</small>}</h4>
        {locked && <p className={css.warn}>包含 Arena 特殊設定，已鎖定此側座標。</p>}
        {!active.length && <p>點選螢幕調整像素位置，或拖曳空白區選取多片。</p>}
        {one && <div className={css.fields} key={one.objectId+screen}>
            {(['x','y','w','h'] as const).map(k=><Field key={k} label={k.toUpperCase()} value={one[k]}
                min={k==='x'||k==='y'?-1000000:1} max={k==='x'||k==='y'?1000000:32768} test={'led-'+k}
                disabled={locked} commit={v=>modify(k,v)}/>)}
        </div>}
        <label className={css.switch}><input type="checkbox" checked={lock}
            data-testid="led-lock-aspect" onChange={e=>setLock(e.target.checked)}/>鎖定長寬比</label>
        {screen===null && one && panel && <details className={css.details}>
            <summary>原生解析度　{panel.native?panel.native.w+' × '+panel.native.h:'未設定'}</summary>
            <div className={css.fields} key={panel.id}>
                <Field label="W" name="LED 原生寬度" test="led-native-w" value={panel.native?.w||one.w} commit={v=>setNative('w',v)}/>
                <Field label="H" name="LED 原生高度" test="led-native-h" value={panel.native?.h||one.h} commit={v=>setNative('h',v)}/>
            </div>
            <p>原生尺寸由各排列共用，供單面 LED 比對。</p>
            <div className={css.buttons}>
                <Tool label="取樣框設為原生尺寸" disabled={locked||!panel.native}
                    onClick={()=>onCommit(board.rects.map(r=>r===one?{...r,...panel.native}:r))}>還原原生尺寸</Tool>
                <Tool label="以目前框設定原生尺寸" onClick={()=>draft.resize(one.objectId,{w:one.w,h:one.h})}>採用目前</Tool>
            </div>
        </details>}
        {screen!==null && active.length>0 && <>
            {one && <>
                <h4>Slice 名稱</h4>
                <TextField key={one.objectId} label="Arena Slice 名稱" value={one.arena?.name || names[one.objectId] || one.objectId}
                    commit={name=>change(l=>({...l,rects:l.rects.map(r=>r.objectId===one.objectId?
                        {...r,arena:{...r.arena,name}}:r)}))}/>
            </>}
            <h4>移至輸出螢幕</h4>
            <select aria-label="移至輸出螢幕" data-testid="led-route" value={screen} disabled={locked}
                onChange={e=>{
                    if(e.target.selectedIndex===outputs.size) {
                        const name=window.prompt('新輸出螢幕名稱', 'Screen '+(outputs.size+1))?.trim();
                        if(!name)return;
                        if(outputs.has(name))return notify('螢幕名稱已存在。');
                        assign(name.slice(0,90));
                    } else assign(e.target.value);
                }}>
                {[...outputs.keys()].map(key=><option key={key} value={key}>{key}</option>)}
                <option value="">＋ 新增輸出螢幕</option>
            </select>
            <div className={css.buttons}>
                <Tool label="固定目前輸出位置" disabled={locked} onClick={()=>assign(screen || DEFAULT_SCREEN)}>固定輸出</Tool>
                <Tool label="將輸出設為輸入座標" disabled={locked} onClick={()=>{
                    change(l=>({...l,rects:l.rects.map(r=>selected.includes(r.objectId)?
                        {...r,arena:{name:names[r.objectId]||r.objectId,...r.arena,output:box(r)}}:r)}));
                }}>複製輸入</Tool>
            </div>
            <p>{active.every(r=>r.arena?.output)?'輸出已獨立，調整輸入不會移動它。':'未固定的位置會跟著輸入框。'}</p>
        </>}
        {!!active.length && <div className={css.buttons}>
            <Tool icon={on?'off':'eye'} label={on?'停用所選 LED':'啟用所選 LED'} onClick={()=>toggle(!on)}>{on?'停用':'啟用'}</Tool>
            {screen===null && <Tool icon="bin" label="從排列移除所選 LED" onClick={remove}>移除</Tool>}
        </div>}
    </section>;
}
