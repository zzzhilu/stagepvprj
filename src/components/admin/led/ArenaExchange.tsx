'use client';

import { useRef, useState } from 'react';
import type { LedLayout } from '@/store/useStore';
import { ARENA_XML_MAX_BYTES, exportArenaXml, parseArenaXml } from '@/lib/arena';
import { mapArena, toArena, type ArenaSource, type LedPanel, type Mapping } from '@/lib/led-workspace';
import { Svg, Tool } from './LedTools';
import ui from './workbench.module.css';

type Props = {
    mode:'import'|'export';
    panels:LedPanel[];
    missing:number;
    layout:LedLayout;
    names:Record<string,string>;
    source?:ArenaSource;
    onImport:(source:ArenaSource,ids:string[])=>void;
    onAttach:(source:ArenaSource)=>void;
    onClose:()=>void;
};

function download(xml:string, name:string) {
    const url=URL.createObjectURL(new Blob([xml],{type:'application/xml;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;
    link.download=name.replace(/[\\/:*?"<>|]/g,'_').slice(0,96)+'.xml';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function ArenaExchange({mode,panels,layout,names,missing,source,onImport,onAttach,onClose}:Props) {
    const importing=mode==='import';
    const [pending,setPending]=useState<ArenaSource>();
    const [mapping,setMapping]=useState<Mapping>({ids:[],reasons:[]});
    const [error,setError]=useState('');
    const [reading,setReading]=useState(false);
    const [verified,setVerified]=useState('');
    const [drop,setDrop]=useState(false);
    const file=useRef<HTMLInputElement>(null);
    const count=mapping.ids.filter(Boolean).length;
    const duplicate=new Set(mapping.ids.filter(Boolean)).size!==count;
    const entries=pending?.parsed.slices ?? [];
    const canAttach=pending && layout.rects.length>0 && pending.parsed.canvasWidth===layout.canvasWidth &&
        pending.parsed.canvasHeight===layout.canvasHeight && layout.rects.every(r=>r.arena?.sourceId &&
            entries.some(s=>s.sourceId===r.arena?.sourceId && s.screen===r.arena?.screen));

    async function load(input?:File) {
        if(!input || reading)return;
        setReading(true);setPending(undefined);setError('');setMapping({ids:[],reasons:[]});
        try {
            if(input.size>ARENA_XML_MAX_BYTES)throw new Error('請選擇 8 MB 以內的 Advanced Output XML。');
            const xml=await input.text();
            const parsed=parseArenaXml(xml);
            setPending({xml,parsed,filename:input.name});
            setMapping(mapArena(parsed.slices,panels));
        } catch(e){setError(e instanceof Error ? e.message : '檔案讀取失敗。');}
        finally {setReading(false);}
    }
    function assign(i:number,id:string) {
        const ids=mapping.ids.slice(),reasons=mapping.reasons.slice();
        ids[i]=id;reasons[i]=id?'手動':'未對應';
        setMapping({ids,reasons});
    }
    function write(copy:boolean) {
        setError('');setVerified('');
        try {
            const base=copy?source:undefined;
            const data=toArena(layout,names,base);
            const xml=exportArenaXml(data,base?.xml);
            const check=parseArenaXml(xml);
            if(check.canvasWidth!==data.canvasWidth || check.canvasHeight!==data.canvasHeight ||
               check.slices.length!==data.slices.length) throw new Error('輸出回讀結果不一致，已取消下載。');
            const offsets=new Map<string,number[]>();
            for(const s of check.slices) {
                const key=s.screen || '';
                if(!offsets.has(key))offsets.set(key,[]);
                offsets.get(key)!.push(check.slices.indexOf(s));
            }
            for(const slice of data.slices) {
                const index=offsets.get(slice.screen || '')?.shift();
                const actual=index===undefined?undefined:check.slices[index];
                if(!actual || actual.enabled!==slice.enabled || actual.name!==slice.name ||
                    (['x','y','w','h'] as const).some(k=>Math.abs(actual[k]-slice[k])>.005 ||
                    (slice.output && (!actual.output || Math.abs(actual.output[k]-slice.output[k])>.005)))) {
                    throw new Error('輸出的 Slice 無法通過回讀比對，請檢查名稱和座標。');
                }
            }
            download(xml,layout.name+(copy?' - Arena 副本':' - Virtual'));
            setVerified('已核對 '+check.slices.length+' 片的輸入、輸出與開關狀態。請在 Arena 預覽後再送正式輸出。');
        }catch(e){setError(e instanceof Error?e.message:'無法匯出 XML。');}
    }
    return <div className={ui.scrim}>
        <section role="dialog" aria-modal="true" aria-label={importing?'匯入 Arena':'匯出 Arena'} className={ui.exchange}>
            <header>
                <div><small>ARENA 7　/　ADVANCED OUTPUT</small><h3>{importing?'匯入螢幕預設':'匯出螢幕預設'}</h3></div>
                <Tool icon="close" label="關閉預設視窗" test="arena-close" onClick={onClose}/>
            </header>
            {importing ? <>
                <input hidden type="file" accept=".xml,text/xml,application/xml" ref={file} data-testid="arena-file"
                    onChange={e=>{void load(e.target.files?.[0]);e.target.value='';}}/>
                <button type="button" className={ui.dropzone} data-hover={drop} disabled={reading}
                    onDragOver={e=>{e.preventDefault();setDrop(true);}} onDragLeave={()=>setDrop(false)}
                    onDrop={e=>{e.preventDefault();setDrop(false);void load(e.dataTransfer.files[0]);}}
                    onClick={()=>file.current?.click()}>
                    <Svg name="up" size={20}/>
                    {reading?'正在讀取…':pending?pending.filename:'拖入 Advanced Output .xml 或按此選擇'}
                </button>
                {!pending && <p>在 Arena 的 Advanced Output 儲存預設後選擇 XML。檔案只在這個分頁處理，確認對應前不會變更專案。</p>}
                {pending && <>
                    <p className={ui.fileInfo}>Arena {pending.parsed.version}　·　{pending.parsed.canvasWidth} × {pending.parsed.canvasHeight} px　·　已對應 {count} / {entries.length} 片</p>
                    {!!pending.parsed.warnings.length && <details className={ui.warn} open={!entries.length}>
                        <summary>有 {pending.parsed.warnings.length} 項限制，查看保留原設定的項目</summary>
                        {pending.parsed.warnings.map((s,i)=><p key={i}>{s}</p>)}
                    </details>}
                    {!!entries.length && <>
                        <div className={ui.mappingTools}>
                            <button onClick={()=>setMapping(mapArena(entries,panels))}>依名稱與尺寸</button>
                            <button onClick={()=>setMapping({ids:entries.map((_,i)=>panels[i]?.id||''),
                                reasons:entries.map((_,i)=>panels[i]?'依序':'未對應')})}>依清單順序</button>
                            <button onClick={()=>setMapping({ids:entries.map(()=>''),reasons:entries.map(()=>'未對應')})}>清除對應</button>
                        </div>
                        <div className={ui.mapping}>
                            {entries.map((s,i)=><div key={s.sourceId || i}>
                                <div><strong title={s.name}>{s.name}</strong>
                                    <small>{s.screen} · {Math.round(s.w)} × {Math.round(s.h)} {!s.enabled?'· 停用':''}</small></div>
                                <span>{mapping.reasons[i]}</span>
                                <select aria-label={'對應 '+s.name} data-testid="arena-match" value={mapping.ids[i]}
                                    onChange={e=>assign(i,e.target.value)}>
                                    <option value="">略過此片</option>
                                    {panels.map((p,j)=><option key={p.id} value={p.id}>{j+1} · {p.name}</option>)}
                                </select>
                            </div>)}
                        </div>
                        <p>每片 LED 對應一個 Slice。僅對應的部分會建立為新排列，未對應的圖層留在原檔副本中。匯入後預設僅供手動選用。</p>
                        {!panels.length && <p className={ui.warn}>請先在舞台加入 LED，再對應切片。</p>}
                        {duplicate && <p className={ui.warn}>同一面 LED 被指定了兩次，請保留其中一片。</p>}
                    </>}
                </>}
            </> : <>
                <p>{layout.name}　·　{layout.canvasWidth} × {layout.canvasHeight} px　·　{layout.rects.length} 片</p>
                {missing>0 && <p className={ui.warn}>另有 {missing} 個未對應的舊框，仍保留在專案。新虛擬輸出只使用已對應的 LED。</p>}
                {source && <section className={ui.choice}>
                    <h4>原設定的副本</h4>
                    <p>以 {source.filename} 為底，保留原本裝置路由、未綁定的 Slice 和特殊變形。在 Arena 載入前請先核對輸出裝置。</p>
                    <Tool label="下載原檔副本" test="arena-copy" icon="down" onClick={()=>write(true)}>下載原檔副本</Tool>
                </section>}
                <section className={ui.choice}>
                    <h4>新的虛擬輸出</h4>
                    <p>按目前排列建立矩形 Slice 和 Virtual Output。只包含已對應的螢幕，不含原檔裝置綁定、曲面或遮罩。</p>
                    <Tool label="下載虛擬輸出 XML" test="arena-new" icon="down" onClick={()=>write(false)}
                        disabled={!layout.rects.length}>下載虛擬輸出 XML</Tool>
                </section>
                {!source && layout.rects.some(r=>r.arena?.sourceId) && <p>需要保留特殊路由？重新匯入同一份 XML，選「連回原檔」即可。</p>}
            </>}
            {error && <p role="alert" className={ui.warn}>{error}</p>}
            {verified && <p role="status" className={ui.verified}>{verified}</p>}
            <footer><button type="button" onClick={onClose}>{importing?'取消':'關閉'}</button>
                {canAttach && <button onClick={()=>pending && onAttach(pending)} data-testid="arena-attach">連回原檔</button>}
                {importing && <button type="button" data-testid="arena-apply" disabled={!count || duplicate || reading}
                    onClick={()=>pending && onImport(pending,mapping.ids)} className={ui.primary}>建立新排列</button>}
            </footer>
        </section>
    </div>;
}
