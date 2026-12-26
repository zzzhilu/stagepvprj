'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { LedLayoutRect } from '@/store/useStore';
import { arrangeLed, dragLed, type LedAction } from '@/lib/led-arrange';
import { applyView, bindOldRect, checkBoard, DEFAULT_SCREEN, screens, viewOf, type Resolution } from '@/lib/led-workspace';
import { ArenaExchange } from './ArenaExchange';
import { LedSurface } from './LedSurface';
import { LedReference, readReference } from './LedReference';
import { LedInspector } from './LedInspector';
import { useLedDraft } from './useLedDraft';
import { Field, Svg, TextField, Tool } from './LedTools';
import css from './workbench.module.css';

type Tab = 'list'|'props'|null;
type Dialog = 'import'|'export'|'help';
const matrix: [Exclude<LedAction,'tile'>,string][] = [
    ['left','靠左'],['centerX','水平置中'],['right','靠右'],
    ['top','靠上'],['centerY','垂直置中'],['bottom','靠下'],
    ['distributeX','水平等距'],['distributeY','垂直等距'],
];
const arrangements:[Exclude<LedAction,'tile'>,string][]=[['row','橫排'],['column','直排'],['wrap','分行']];
const moves:Record<string,[number,number]> = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};

export default function LedWorkbench({onClose}:{onClose:()=>void}) {
    const root=useRef<HTMLDialogElement>(null);
    const saveButton=useRef<HTMLButtonElement>(null);
    const [notice,notify]=useState('');
    const [dialog,show]=useState<Dialog>();
    const [tab,setTab]=useState<Tab>(null);
    const [choice,setChoice]=useState<string[]>([]);
    const [screen,setScreen]=useState<string|null>(null);
    const [snap,setSnap]=useState(true);
    const [grid,setGrid]=useState(0);
    const [lock,setLock]=useState(false);
    const [multi,setMulti]=useState(false);
    const [overflow,setOverflow]=useState(false);
    const [gap,setGap]=useState(0);
    const draft=useLedDraft(notify);
    const {layout,placed,missing,layouts,panels,names,change}=draft;
    const [refs,setRefs]=useState(()=>new Map<string,ReturnType<typeof readReference>>());
    const reference=useMemo(()=>refs.get(layout.id) ?? readReference(layout.id),[layout.id,refs]);
    const [query,search]=useState('');
    useEffect(()=>{
        const node=root.current;
        if(!node)return;
        node.showModal();
        node.focus({preventScroll:true});
        return ()=>node.close();
    },[]);
    useEffect(()=>{
        if(!notice)return;
        const timer=setTimeout(()=>notify(''),6500);
        return ()=>clearTimeout(timer);
    },[notice]);
    const outputs=useMemo(()=>screens(placed),[placed]);
    const screenId=screen===null ? null : (outputs.has(screen) ? screen : [...outputs.keys()][0]);
    const board=useMemo(()=>viewOf(placed,screenId),[placed,screenId]);
    const report=useMemo(()=>checkBoard(board),[board]);
    const surfaceIds=useMemo(()=>new Set(board.rects.map(r=>r.objectId)),[board.rects]);
    const selected=choice.filter(id=>surfaceIds.has(id));
    const locked=board.rects.filter(r=>screenId===null ? r.arena?.inputLocked : r.arena?.outputLocked).map(r=>r.objectId);
    const frozen=selected.some(id=>locked.includes(id));
    const guides=(screenId===null ? layout.guideLines : layout.outputGuides?.find(g=>g.screen===screenId)) ?? {x:[],y:[]};
    const panelList=panels.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()));
    const unassigned=panels.filter(p=>!layout.rects.some(r=>r.objectId===p.id));
    const valid=selected.length>0 && !frozen;
    function resetView() {
        setChoice([]);setScreen(null);setTab(null);search('');setMulti(false);
    }
    function close() {
        if(dialog) {show(undefined);return;}
        if(draft.leave())onClose();
    }
    function selectOne(id:string,toggle=false) {
        const actual=layout.rects.find(r=>r.objectId===id);
        if(screenId!==null && actual && !surfaceIds.has(id)) {
            setScreen(actual.arena?.screen || DEFAULT_SCREEN);setChoice([id]);
        } else setChoice(toggle ? (selected.includes(id) ? selected.filter(x=>x!==id) : [...selected,id]) : [id]);
    }
    function commit(rects:LedLayoutRect[]) {
        change(l=>applyView(l,screenId,rects,names));notify('');
    }
    function arrange(action:LedAction) {
        if(!valid)return;
        const result=arrangeLed(board,selected,action,{gap,allowOverflow:overflow});
        if(result.error)return notify(result.error);
        commit(result.rects);
    }
    function remove(ids=selected) {
        if(!ids.length)return;
        if(ids.length>1 && !window.confirm('從此排列移除 '+ids.length+' 片 LED？原舞台模型仍會保留。'))return;
        change(l=>({...l,rects:l.rects.filter(r=>!ids.includes(r.objectId))}));
        setChoice(selected.filter(id=>!ids.includes(id)));
    }
    function enabled(ids:string[],enable:boolean) {
        change(l=>({...l,rects:l.rects.map(r=>ids.includes(r.objectId)?{...r,enabled:enable}:r)}));
    }
    function add(ids:string[]) {
        const addable=ids.map(id=>unassigned.find(p=>p.id===id)).filter(p=>!!p);
        if(!addable.length)return;
        const columns=Math.ceil(Math.sqrt(panels.length));
        const rows=Math.ceil(panels.length/columns);
        const dx=Math.floor(layout.canvasWidth/columns),dy=Math.floor(layout.canvasHeight/rows);
        const next=addable.map(p=>({
            objectId:p.id,enabled:true,x:0,y:0,
            w:p.native?.w || Math.max(1,dx),h:p.native?.h || Math.max(1,dy),
        }));
        const joined={...placed,rects:[...placed.rects,...next]};
        const keys=next.map(r=>r.objectId);
        const result=arrangeLed(joined,keys,'wrap',{gap});
        change(l=>({...l,rects:[...l.rects,...result.rects.slice(placed.rects.length)]}));
        setChoice(keys);setScreen(null);setTab(null);
        if(result.error)notify('已依原生尺寸加入，畫布放不下全部。可擴大畫布再按「分行」，或用「鋪滿所選」。');
        else notify('已加入 '+keys.length+' 片。可拖曳微調或使用對齊工具。');
    }
    function fitAll() {
        const ids=selected.length?selected:board.rects.map(r=>r.objectId);
        if(!ids.length)return;
        if(locked.some(id=>ids.includes(id)))return notify('包含受保護的 Slice，請單獨選取可編輯項目。');
        const result=arrangeLed(board,ids,'tile',{gap});
        if(result.error)return notify(result.error);
        commit(result.rects);
        setChoice(ids);notify('已將 '+ids.length+' 片鋪滿畫布，原生解析度未變動。');
    }
    function setBoardSize(size:Resolution) {
        if(screenId===null) {
            change(l=>({...l,canvasWidth:size.w,canvasHeight:size.h}));
        } else {
            change(l=>({...l,rects:l.rects.map(r=>surfaceIds.has(r.objectId)?{
                ...r,arena:{name:names[r.objectId]||r.objectId,...r.arena,screen:screenId,screenWidth:size.w,screenHeight:size.h},
            }:r)}));
        }
    }
    function handleKey(e:KeyboardEvent<HTMLDialogElement>) {
        e.stopPropagation();
        if(e.key==='Escape') {
            if(!e.nativeEvent.isComposing){e.preventDefault();close();}
            return;
        }
        if(dialog || e.nativeEvent.isComposing)return;
        const control=e.ctrlKey||e.metaKey;
        const key=e.key.toLowerCase();
        if(e.target instanceof HTMLElement && e.target.closest('input,textarea,select')) {
            if(control && key==='s') {
                e.preventDefault();
                e.target.blur();
                // Let React commit the last value before invoking the current save handler.
                requestAnimationFrame(()=>saveButton.current?.click());
            }
            return;
        }
        if(control && ['a','s','z','y'].includes(key)) {
            e.preventDefault();
            if(key==='a')setChoice([...surfaceIds]);
            else if(key==='s')draft.save(false);
            else if(key==='y'||e.shiftKey)draft.redo();
            else draft.undo();
        } else if((e.key==='Delete'||e.key==='Backspace') && screenId===null && !e.repeat) {
            e.preventDefault();remove();
        } else if(valid && Object.hasOwn(moves,e.key)) {
            e.preventDefault();
            const [x,y]=moves[e.key],step=e.shiftKey?10:1;
            const result=dragLed(board,selected,'move',x*step,y*step,{snap:false,allowOverflow:overflow});
            if(result.error)notify(result.error);else commit(result.rects);
        }
    }
    return <dialog ref={root} className={css.window} aria-label="LED 排列編輯器" data-testid="led-workbench"
        onCancel={e=>{e.preventDefault();close();}} onKeyDown={handleKey} data-ui-element=""
        onClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
        <div className={css.body} data-tab={tab || ''} inert={!!dialog}>
            <header className={css.header}>
                <div className={css.brand}><Svg name="board" size={22}/><strong>LED 排列</strong></div>
                <div className={css.choose}>
                    <select value={layout.id} aria-label="選擇排列" data-testid="led-pick"
                        onChange={e=>{if(draft.choose(e.target.value))resetView();}}>
                        {!draft.base && <option value={layout.id}>{layout.name} · 新草稿</option>}
                        {layouts.map(l=><option key={l.id} value={l.id}>{l.id===layout.id?layout.name:l.name}
                            {l.id===draft.activeId?' · 使用中':''}</option>)}
                    </select>
                    {draft.dirty && <i title="未儲存的草稿" aria-label="未儲存的草稿"/>}
                </div>
                <Tool icon="plus" label="新增排列" test="led-new" onClick={()=>{if(draft.create(false))resetView();}}/>
                <Tool icon="copy" label="複製這個排列" test="led-duplicate" onClick={()=>{if(draft.create(true))resetView();}}/>
                <span className={css.divider}/>
                <Tool icon="undo" test="led-undo" label="復原 (Ctrl / ⌘ Z)" disabled={!draft.canUndo} onClick={draft.undo}/>
                <Tool icon="redo" test="led-redo" label="重做 (Shift + Ctrl / ⌘ Z)" disabled={!draft.canRedo} onClick={draft.redo}/>
                <span className={css.space}/>
                <Tool icon="up" label="匯入 Arena 7 XML" test="led-import" onClick={()=>show('import')}><span>匯入 XML</span></Tool>
                <Tool icon="down" label="匯出 Arena 7 XML" test="led-export" disabled={!placed.rects.length} onClick={()=>show('export')}><span>匯出</span></Tool>
                <Tool icon="help" label="操作指引" test="led-help" onClick={()=>show('help')}/>
                <span className={css.divider}/>
                <Tool buttonRef={saveButton} label="存入專案" test="led-save" icon="save" onClick={()=>draft.save(false)}><span>儲存</span></Tool>
                <Tool label="儲存並套用到舞台" test="led-apply" className={css.primary} onClick={()=>draft.save(true)}>儲存並套用</Tool>
                <Tool icon="close" test="led-close" label="關閉編輯器" onClick={close}/>
            </header>
            <div className={css.toolbar}>
                <Tool className={css.smallScreen} icon="panels" active={tab==='list'} label="LED 清單"
                    onClick={()=>setTab(tab==='list'?null:'list')}>螢幕</Tool>
                <div className={css.modes}>
                    <Tool test="led-input" active={screenId===null} label="輸入選取 Input Selection"
                        onClick={()=>setScreen(null)}>輸入<span>選取</span></Tool>
                    <Tool test="led-output" active={screenId!==null} label="輸出排列 Output Transformation"
                        onClick={()=>setScreen(selected.length?layout.rects.find(r=>r.objectId===selected[0])?.arena?.screen||DEFAULT_SCREEN:[...outputs.keys()][0])}>
                        輸出<span>排列</span>
                    </Tool>
                </div>
                {screenId!==null && <select className={css.screenSelect} aria-label="輸出螢幕" value={screenId}
                    onChange={e=>{setScreen(e.target.value);setChoice([]);}} data-testid="led-screen">
                    {[...outputs.keys()].map(name=><option key={name} value={name}>{name}</option>)}
                </select>}
                <span className={css.tip}>{screenId===null?'從影片取樣，控制舞台 LED 顯示。':'輸出座標用於 Arena，舞台取樣保持不變。'}</span>
                <span className={css.space}/>
                <Tool icon="snap" test="led-snap" label="磁吸邊緣與中心，按住 Alt 暫停" active={snap} onClick={()=>setSnap(!snap)}>
                    <span>磁吸</span>
                </Tool>
                <Tool active={multi} test="led-multi" label="點按多選" onClick={()=>setMulti(!multi)}>多選</Tool>
                <Tool icon="rules" className={css.smallScreen} active={tab==='props'} label="屬性與對齊"
                    onClick={()=>setTab(tab==='props'?null:'props')}>調整</Tool>
            </div>
            <div className={css.main}>
                <aside className={css.left}>
                    <section className={css.group}>
                        <h4>排列名稱 <small>{layout.id===draft.activeId?'正在使用':draft.base?'已存入':'草稿'}</small></h4>
                        <TextField key={layout.id} label="排列名稱" value={layout.name} test="led-name"
                            commit={name=>change(l=>({...l,name}))}/>
                        <label className={css.switch}>
                            <input type="checkbox" data-testid="led-allow-auto" checked={!layout.manualOnly}
                                onChange={e=>{const manualOnly=!e.target.checked;change(l=>({...l,manualOnly}));}}/>
                            允許檔名與尺寸自動套用
                        </label>
                        <h4>{screenId===null?'影片畫布':'輸出尺寸'}<small>px</small></h4>
                        <div className={css.fields} key={layout.id+'-'+screenId}>
                            <Field label="W" name="畫布寬度" test="led-width" value={board.canvasWidth} commit={w=>setBoardSize({w,h:board.canvasHeight})}/>
                            <Field label="H" name="畫布高度" test="led-height" value={board.canvasHeight} commit={h=>setBoardSize({w:board.canvasWidth,h})}/>
                        </div>
                        <select className={css.presets} value="" aria-label="套用畫布尺寸" onChange={e=>{
                            const [w,h]=e.target.value.split('x').map(Number);
                            if(w&&h)setBoardSize({w,h});
                        }}>
                            <option value="" disabled>常用尺寸</option>
                            {['1920x1080','1920x1200','1870x600','3840x2160','4096x2160','9344x3584'].map(v=>
                                <option key={v} value={v}>{v.replace('x',' × ')}</option>)}
                        </select>
                    </section>
                    <section className={css.layers}>
                        <h4>舞台 LED <small>{placed.rects.length} / {panels.length}</small></h4>
                        {!!missing.length && <details className={css.detached} data-testid="led-unlinked">
                            <summary>未對應的舊框 · {missing.length}</summary>
                            <p>原座標會保留，不參與排列與新虛擬輸出。可指定給尚未加入的 LED。</p>
                            {missing.map((m,i)=><div key={m.objectId}>
                                <strong>{m.w} × {m.h} px</strong><small>X {m.x}　Y {m.y}</small>
                                <div>
                                    <select value="" aria-label={'重新對應舊框 '+(i+1)} data-testid="led-rebind"
                                        disabled={!unassigned.length} onChange={e=>{
                                            const next=e.target.value;
                                            if(!next)return;
                                            change(l=>bindOldRect(l,m.objectId,next,names));
                                            setChoice([next]);setScreen(null);
                                            notify('已對應「'+names[next]+'」，請檢查取樣框的位置。');
                                        }}>
                                        <option value="" disabled>{unassigned.length?'選擇一面 LED':'無空閒 LED'}</option>
                                        {unassigned.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                                    </select>
                                    <Tool icon="bin" label={'移除舊框 '+(i+1)} onClick={()=>{
                                        if(window.confirm('從此排列移除這個未對應的舊框？'))remove([m.objectId]);
                                    }}/>
                                </div>
                            </div>)}
                        </details>}
                        <div className={css.buttons}>
                            <Tool icon="plus" label="依原生尺寸加入所有 LED" test="led-add-all" disabled={!unassigned.length}
                                onClick={()=>add(unassigned.map(p=>p.id))}>全部加入</Tool>
                            <Tool label="全選此畫布" test="led-select-all" disabled={!board.rects.length} onClick={()=>setChoice([...surfaceIds])}>全選</Tool>
                        </div>
                        {panels.length>7 && <input placeholder="搜尋螢幕" value={query} onChange={e=>search(e.target.value)}/>}
                        <div className={css.rows}>
                            {panelList.map(p=>{
                                const r=layout.rects.find(row=>row.objectId===p.id);
                                return <div key={p.id} className={css.layer} data-selected={selected.includes(p.id)}>
                                    <button title={p.name} data-testid="led-layer" data-id={p.id}
                                        onClick={e=>{if(r)selectOne(p.id,multi||e.shiftKey||e.metaKey||e.ctrlKey);else add([p.id]);}}>
                                        <strong>{p.name}</strong>
                                        <small>{r?r.w+' × '+r.h:p.native?p.native.w+' × '+p.native.h:'未設定原生尺寸'}</small>
                                    </button>
                                    {r?<Tool icon={r.enabled!==false?'eye':'off'} label={(r.enabled!==false?'停用 ':'啟用 ')+p.name}
                                        test="led-toggle" onClick={()=>enabled([p.id],r.enabled===false)}/>:
                                        <Tool icon="plus" label={'加入 '+p.name} onClick={()=>add([p.id])}/>}
                                </div>;
                            })}
                            {!panels.length && <p>請在舞台先加入 LED 模型。</p>}
                        </div>
                    </section>
                    <div className={css.manage}>
                        <Tool label="清空此排列" disabled={!placed.rects.length} onClick={()=>{
                            if(window.confirm('清空此排列的所有 LED？舞台模型'+(missing.length?'及未對應的舊框':'')+'都會保留。')) {
                                change(l=>({...l,rects:missing}));resetView();
                            }
                        }}>清空</Tool>
                        <Tool icon="bin" label="刪除排列" onClick={()=>{if(draft.remove())resetView();}}>刪除排列</Tool>
                    </div>
                </aside>
                <section className={css.canvas}>
                    <LedSurface key={JSON.stringify([layout.id,screenId])} layout={board} names={names}
                        selected={selected} onSelect={setChoice} onCommit={commit} onNotice={notify}
                        snap={snap} grid={grid} lockAspect={lock} allowOverflow={overflow}
                        guides={guides} onGuides={next=>change(l=>screenId===null?{...l,guideLines:next}:
                            {...l,outputGuides:[...(l.outputGuides||[]).filter(g=>g.screen!==screenId),{screen:screenId,...next}]})}
                        background={screenId===null?reference.image:undefined} opacity={reference.opacity}
                        locked={locked} multi={multi}/>
                    {!board.rects.length && <section className={css.start}>
                        <Svg name="board" size={27}/>
                        <strong>{panels.length?'從螢幕開始排版':'先將 LED 放上舞台'}</strong>
                        <p>{panels.length?'依原生尺寸排入畫布，或讀入 Arena 7 的預設檔。':'加入的 LED 會出現在這裡。'}</p>
                        {panels.length>0 && <button type="button" className={css.primary} data-testid="led-start"
                            onClick={()=>add(unassigned.map(p=>p.id))}>加入 {unassigned.length} 片 LED</button>}
                    </section>}
                    {notice && <button type="button" className={css.notice} role="status" onClick={()=>notify('')}>{notice}<Svg name="close" size={14}/></button>}
                </section>
                <aside className={css.right}>
                    <LedInspector draft={draft} board={board} selected={selected} screen={screenId} locked={frozen}
                        notify={notify} onScreen={setScreen} remove={()=>remove()} toggle={enable=>enabled(selected,enable)}
                        lock={lock} setLock={setLock} overflow={overflow} onCommit={commit}/>
                    <section className={css.group}>
                        <h4>對齊 <small>{selected.length>1?'選取範圍':'畫布'}</small></h4>
                        <div className={css.matrix}>{matrix.map(([icon,label])=>
                            <Tool icon={icon} key={icon} label={label} test={'led-'+icon} onClick={()=>arrange(icon)}
                                disabled={!valid || (icon.startsWith('distribute') && selected.length<3)}/>)}</div>
                        <h4>排列 <small>依選取順序</small></h4>
                        <div className={css.buttons}>{arrangements.map(([icon,label])=>
                            <Tool key={icon} icon={icon} label={label} test={'led-'+icon} onClick={()=>arrange(icon)} disabled={!valid}>{label}</Tool>)}</div>
                        <div className={css.gap}>
                            <Field label="間距" test="led-gap" min={0} value={gap} commit={setGap}/>
                            <Tool label={selected.length?'用選取的 LED 鋪滿畫布':'用全部 LED 鋪滿畫布'} test="led-tile"
                                onClick={fitAll} disabled={!board.rects.length}>{selected.length?'鋪滿所選':'全部鋪滿'}</Tool>
                        </div>
                    </section>
                    <section className={css.group}>
                        <h4>輔助線 <small>拖動尺規新增</small></h4>
                        <div className={css.gap}>
                            <Field label="網格" test="led-grid" value={grid} min={0} commit={setGrid}/>
                            <Tool label="清除本頁輔助線" disabled={!guides.x.length&&!guides.y.length}
                                onClick={()=>change(l=>screenId===null?{...l,guideLines:{x:[],y:[]}}:
                                    {...l,outputGuides:l.outputGuides?.filter(g=>g.screen!==screenId)})}>清除線</Tool>
                        </div>
                        <label className={css.switch}><input type="checkbox" checked={overflow} onChange={e=>setOverflow(e.target.checked)}/>允許超出畫布</label>
                    </section>
                    {screenId===null && <LedReference key={layout.id} id={layout.id} value={reference}
                        update={ref=>setRefs(old=>new Map(old).set(layout.id,ref))} notice={notify}/>}
                </aside>
                {tab && <button className={css.dismiss} onClick={()=>setTab(null)} aria-label="收回面板"/>}
            </div>
            <footer className={css.status}>
                <span>{report.enabled} 片開啟</span>
                {report.outside.length>0 && <button onClick={()=>setChoice(report.outside.map(r=>r.objectId))}>{report.outside.length} 片超界</button>}
                {report.overlaps.size>0 && <button onClick={()=>setChoice([...report.overlaps])}>{report.overlaps.size} 片重疊</button>}
                <span className={css.space}/>
                <span className={css.shortcut}>Shift 多選　·　方向鍵微調　·　Alt 暫停磁吸　·　拖曳尺規加線</span>
                <button onClick={()=>show('help')}>操作指引</button>
            </footer>
        </div>
        {dialog==='help' ? <div className={css.scrim}>
            <section className={css.exchange} aria-label="LED 操作指引">
                <header><h3>排好第一組 LED</h3><Tool icon="close" label="關閉操作指引" onClick={()=>show(undefined)}/></header>
                <h4>01　先設定畫布尺寸</h4>
                <p>以整支影片的像素寬高作為畫布，從左側加入螢幕。在「輸入選取」拖曳取樣框，未加入或停用的 LED 將保持黑屏。可上傳對位圖，它只存在本機。</p>
                <h4>02　快速對齊</h4>
                <p>拖空白處框選，或用 Shift 加選。觸控可先打開「多選」。使用「鋪滿所選」只會改動選取的螢幕，未選取時可用「全部鋪滿」。拖動時會靠齊外框、中心、輔助線和已設定的網格。Alt 暫停磁吸，方向鍵每次 1 px，Shift 加方向鍵 10 px。</p>
                <p>拖曳尺規新增輔助線，拖出畫布即可移除。網格為 0 時只吸附物件、畫布與輔助線。滾輪縮放，滑鼠中鍵或雙指平移。用 Ctrl 或 ⌘ 搭配 Z 復原、Shift＋Z 重做、S 儲存。</p>
                <h4>03　輸出到 Arena 7</h4>
                <p>「輸出排列」控制各輸出螢幕的 Slice。未獨立調整前，輸出會跟著輸入。匯入 XML 後先選每片的 LED。原檔只留在這次編輯，重開後可用「連回原檔」保留特殊設定。匯出的新檔使用虛擬螢幕，請先在 Arena 核對。</p>
                <h4>04　選擇使用方式</h4>
                <p>「儲存」保留目前排列選擇。「儲存並套用」會啟用這組排列。若不希望它被檔名或尺寸選中，取消「允許檔名與尺寸自動套用」。專案的尺寸配對開關在外層 LED 排列區。</p>
                <footer><button className={css.primary} onClick={()=>show(undefined)}>開始排版</button></footer>
            </section>
        </div> : dialog && <ArenaExchange mode={dialog} layout={placed} missing={missing.length} panels={panels} names={names}
            source={draft.source} onClose={()=>show(undefined)}
            onImport={(src,ids)=>{if(draft.createFrom(src,ids)){resetView();show(undefined);}}}
            onAttach={src=>{draft.attach(src);show(undefined);}}/>}
    </dialog>;
}
