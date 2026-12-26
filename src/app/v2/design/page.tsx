'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PlanAlignment } from '@/components/admin/PlanAlignment';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ADMIN_AUTH_KEY, adminAuthHeaders } from '@/lib/admin-client';
import { compileDesign, DESIGN_FILE_LIMIT, type CompiledDesign } from '@/lib/design/compile';
import example from '@/lib/design/arena.design.json';
import ledExample from '@/lib/design/led.design.json';
import { singleLedId, singleLedLayout } from '@/lib/led-auto';
import { beginStageSession, restoreStageProject } from '@/lib/stage-project';
import { WORK_LIGHTS } from '@/lib/stage-lighting';
import { previewLocalScene, useStore } from '@/store/useStore';

const Scene = dynamic(() => import('@/components/canvas/Scene'), {
    ssr:false,
    loading:()=> <p className="p-5 text-slate-400">準備 3D 舞台…</p>,
});
const secondary = 'rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm px-3 py-2 min-h-10 disabled:opacity-50';
const primary = 'rounded-lg bg-teal-300 hover:bg-teal-200 text-slate-950 px-4 min-h-11 font-semibold text-sm disabled:opacity-40';
const label = 'text-xs text-slate-400';
const samples = { band:JSON.stringify(example), led:JSON.stringify(ledExample) };
type Sample = keyof typeof samples;
function load(text: string) {
    const design = compileDesign(text);
    return {...design,text};
}
type Draft = ReturnType<typeof load>;
const message = (e:unknown) => e instanceof Error ? e.message : '無法解析檔案。';
function download(draft:Draft,name:string) {
    const data=JSON.parse(draft.text.replace(/^\uFEFF/,''));
    data.name=name.trim();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a = document.createElement('a');
    a.href=url;
    a.download='stagepv.design.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function Preview({design}:{design:CompiledDesign}) {
    const cueId=useStore(s=>s.activeCueId);
    const camera=useStore(s=>s.activeViewId);
    const work=useStore(s=>s.ambientIntensity===WORK_LIGHTS.ambientIntensity);
    const led=useStore(s=>s.activeContentId);
    const project=design.project;
    const uv=useStore(s=>s.clientLayoutOverride??s.activeLedLayoutId);
    const screens=project.stageObjects.filter(o=>o.ledResolution && o.instances.length===1);
    return <section className="min-w-0 flex flex-col gap-3 lg:h-full lg:min-h-0">
        <div className="relative isolate overflow-hidden rounded-2xl border border-white/10 bg-black h-[41dvh] min-h-56 lg:flex-1 lg:min-h-0">
            <ErrorBoundary><Scene /></ErrorBoundary>
            <div className="pointer-events-none absolute left-3 bottom-3 rounded-full bg-black/60 text-slate-200 px-3 py-1 text-xs">
                {design.venueName} {design.layoutName} · {work?'工作燈':'暗場 HDRI'}
            </div>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
            <label className="min-w-0 flex items-center gap-2 text-xs text-slate-400">鏡位
                <select aria-label="鏡位" value={camera??''} className={secondary+' max-w-44 [color-scheme:dark]'} disabled={!project.views.length}
                    onChange={e=>useStore.getState().setActiveView(e.currentTarget.value)}>
                    {!project.views.length && <option value="">自由視角</option>}
                    {project.views.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
            </label>
            {(project.ledLayouts?.length??0)>0 && screens.length>0 &&
                (screens.length>1 || (project.ledLayouts?.length??0)>1) && <label className="min-w-0 flex items-center gap-2 text-xs text-slate-400">
                試看 UV
                <select aria-label="試看 LED 排列" value={uv??''} className={secondary+' min-w-0 max-w-64 [color-scheme:dark]'}
                    onChange={e=>{
                        const id=e.currentTarget.value;
                        const single=singleLedLayout(id,project.stageObjects);
                        if (!single&&!project.ledLayouts?.some(l=>l.id===id))return;
                        // Temporary preview only. The draft and any future project keep the first layout.
                        useStore.setState({clientLayoutOverride:id,clientSingleLedLayout:single});
                    }}>
                    <optgroup label="影片排列">
                        {project.ledLayouts?.map(l=><option key={l.id} value={l.id}>{l.name} · {l.canvasWidth} × {l.canvasHeight}</option>)}
                    </optgroup>
                    <optgroup label="單面檢查">
                        {screens.map(o=><option key={o.id} value={singleLedId(o.id)}>單屏 · {o.name||o.id}</option>)}
                    </optgroup>
                </select>
            </label>}
            <button className={secondary} onClick={()=>useStore.setState(work?{
                ambientIntensity:project.ambientIntensity,directionalIntensity:project.directionalIntensity,envIntensity:project.envIntensity,
            }:WORK_LIGHTS)}>{work?'回到暗場':'開工作燈'}</button>
            {project.activeContentId && <button className={secondary}
                onClick={()=>useStore.setState({activeContentId:led?null:project.activeContentId})}>
                {led?'關測試圖':'開測試圖'}
            </button>}
        </div>
        {!!project.cues?.length && <div className="flex overflow-x-auto gap-2 pb-1" aria-label="切換 Cue">
            {project.cues.map(c=><button key={c.id} aria-pressed={cueId===c.id}
                className={secondary+' shrink-0 aria-pressed:bg-teal-300 aria-pressed:text-slate-950'}
                onClick={()=>useStore.getState().applyCue(c.id)}>{c.name}</button>)}
        </div>}
    </section>;
}

// Only the confirmed create action touches the project service. Navigation,
// camera, work light and Cue auditions run against a temporary local store.
export default function DesignPage() {
    const router=useRouter();
    const [draft,setDraft]=useState(()=>load(samples.band));
    const [name,setName]=useState(draft.project.name);
    const [ready,setReady]=useState(false);
    const [admin,setAdmin]=useState(false);
    const [error,setError]=useState('');
    const [fileError,setFileError]=useState('');
    const [busy,setBusy]=useState(false);
    const [isSample,setSample]=useState<Sample|null>('band');
    const [version,setVersion]=useState(0);
    const [confirm,setConfirm]=useState(false);
    const [created,setCreated]=useState('');
    const file=useRef<HTMLInputElement>(null);
    const saving=useRef(false);
    const latest=useRef({request:0});

    useEffect(()=>{
        const tracker=latest.current;
        const session=beginStageSession();
        const variant=new URLSearchParams(location.search).get('sample')==='led' ? 'led' : 'band';
        const initial=load(samples[variant]);
        const close=previewLocalScene(restoreStageProject(initial.project,'client'));
        const id=requestAnimationFrame(()=>{
            setDraft(initial);
            setName(initial.project.name);
            setSample(variant);
            setReady(true);
            setAdmin(!!sessionStorage.getItem(ADMIN_AUTH_KEY));
        });
        return ()=>{ tracker.request++; cancelAnimationFrame(id); close(); session.close(); };
    },[]);

    function replace(next:Draft,reset:boolean) {
        useStore.setState(restoreStageProject(next.project,'client'));
        setDraft(next);
        if (reset) {
            setVersion(v=>v+1);
            setName(next.project.name);
        }
        setConfirm(false);
        setError('');
        setFileError('');
    }

    function showSample(which:Sample) {
        replace(load(samples[which]),true);
        setSample(which);
        const url=new URL(location.href);
        if (which==='led')url.searchParams.set('sample','led');
        else url.searchParams.delete('sample');
        history.replaceState(history.state,'',url);
    }

    async function choose(input:File) {
        const request=++latest.current.request;
        setBusy(true);
        setConfirm(false);
        try {
            if(input.size>DESIGN_FILE_LIMIT) throw new Error('請選取 1.5 MB 以內的設計 JSON。');
            const text=await input.text();
            if(request!==latest.current.request) return;
            replace(load(text),true);
            setSample(null);
        } catch(e) {
            if(request===latest.current.request) setFileError(message(e)+' 畫面仍為前一份草稿。');
        } finally {
            if(request===latest.current.request) setBusy(false);
        }
    }

    async function create() {
        if (saving.current || busy || created || fileError || !name.trim() || !confirm) return;
        saving.current=true;
        setBusy(true);
        setError('');
        try {
            const response=await fetch('/api/admin-auth',{headers:adminAuthHeaders(),cache:'no-store'});
            if(!response.ok || !(await response.json()).ok) {
                setAdmin(false);
                throw new Error('請先下載草稿，回首頁登入後再匯入。');
            }
            const {ProjectService}=await import('@/lib/project-service');
            const id=await ProjectService.saveProject({...draft.project,name:name.trim()});
            setCreated(id);
            router.push('/free-test/'+id);
        } catch(e) {
            setError(e instanceof Error && e.message.startsWith('請先下載')?e.message:'建立未確認。請先到專案管理查看，避免重複建立。');
            saving.current=false;
            setConfirm(false);
            setBusy(false);
        }
    }

    const p=draft.project;
    return <main className="h-dvh overflow-auto text-slate-100 bg-[#090d14]">
        <div className="max-w-[1600px] mx-auto p-3 sm:p-6 grid gap-4 lg:h-full lg:grid-rows-[auto_minmax(0,1fr)]">
            <header className="flex justify-between items-center flex-wrap gap-3">
                <div className="flex gap-3 items-center">
                    <Link href="/" prefetch={false} className="text-lg font-bold">Stage<span className="text-violet-400">PV</span></Link>
                    <h1 className="text-sm text-slate-300 border-l border-slate-700 pl-3">AI 草稿預覽</h1>
                </div>
                <div className="flex gap-2 items-center flex-wrap">
                    {isSample!=='band' && <button className={secondary} disabled={!ready||busy} onClick={()=>showSample('band')}>樂團換位示範</button>}
                    {isSample!=='led' && <button className={secondary} disabled={!ready||busy} onClick={()=>showSample('led')}>五面 LED 示範</button>}
                    <button className={secondary} disabled={!name.trim() || busy} onClick={()=>download(draft,name)}>下載草稿</button>
                    <input type="file" ref={file} hidden aria-label="匯入 AI 草稿" accept=".json,application/json"
                        onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void choose(f);}} />
                    <button className={primary} disabled={!ready || busy} onClick={()=>file.current?.click()}>開啟草稿 JSON</button>
                </div>
            </header>
            <div className="min-w-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem] gap-4 lg:min-h-0">
                {ready ? <Preview key={version} design={draft} /> : <div aria-busy="true" />}
                <aside className="min-w-0 min-h-0 lg:overflow-auto bg-[#111824] rounded-2xl border border-white/10 px-4 py-5 space-y-5">
                    <div>
                        <p className="text-xs text-teal-200">{isSample==='led'?'五面 LED 示範 · 假設尺寸':isSample?'小巨蛋示範 · 假設尺寸':'本機草稿'}　/　尚未上傳</p>
                        <label className="block mt-3 text-sm text-slate-300">專案名稱
                            <input className="block w-full text-base mt-1 rounded-lg bg-slate-950 border border-slate-700 p-2 text-slate-50"
                                maxLength={100} disabled={busy} value={name} onChange={e=>{setName(e.currentTarget.value);setConfirm(false);}} />
                        </label>
                        {fileError && <p className="text-sm text-amber-200 mt-3" role="alert">{fileError}</p>}
                    </div>
                    <dl className="grid grid-cols-3 gap-3">
                        {[
                            ['舞台物件',p.stageObjects.length],['換位追蹤',draft.tracked.length],['站位組',draft.formationCount],
                            ['機關',p.rigs?.length],['Cue',p.cues?.length],['資料量',(draft.bytes/1000).toFixed(1)+' KB'],
                        ].map(([title,n])=><div key={title} className="min-w-0">
                            <dt className={label}>{title}</dt><dd className="mt-0.5 tabular-nums">{n}</dd>
                        </div>)}
                    </dl>
                    <div className="border-t border-white/10 pt-4">
                        <PlanAlignment key={version} draft registration={p.floorRegistration??null} commit={plan=>{
                            const json=JSON.parse(draft.text.replace(/^\uFEFF/,''));
                            replace(load(JSON.stringify({...json,plan})),false);
                        }} />
                        {draft.fit && <p className="text-xs text-teal-200 mt-2">每像素 {(draft.fit.ratio*1000).toFixed(2)} mm
                            {draft.fit.errors.length>0 && ' · 最大誤差 '+draft.fit.residual.toFixed(3)+' m'}</p>}
                    </div>
                    {(p.ledLayouts?.length??0)>1 && <div className="border-t border-white/10 pt-4">
                        <h2 className="text-sm text-teal-200">LED 排列 · {p.ledLayouts?.length} 組</h2>
                        <p className={label+' leading-relaxed mt-2'}>可在舞台下方切換排列或單屏試看。建案保留所有排列，以「{p.ledLayouts?.[0].name}」開場。Drive 自動配對預設關閉。</p>
                    </div>}
                    {!!draft.warnings.length && <div className="border-t border-white/10 pt-4">
                        <h2 className="text-amber-100 text-sm">交接前核對</h2>
                        <ul className="list-disc pl-4 space-y-1 text-sm text-slate-300 mt-2">
                            {draft.warnings.map((w,i)=><li className="break-words" key={i}>{w}</li>)}
                        </ul>
                    </div>}
                    <div className="border-t border-white/10 pt-4 space-y-3">
                        <p className={label+' leading-relaxed'}>只建立新專案。保留草稿的初始站位、鏡位與演出暗場。試看的燈光與原圖不會一併上傳。</p>
                        {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
                        {created ? <Link href={'/free-test/'+created}>開啟已建立的專案</Link> : !admin ?
                            <Link className="block text-sm text-teal-200" href="/" prefetch={false}>請先下載草稿，回首頁登入後即可建案</Link>
                            : confirm ? <div className="space-y-2">
                                <p className="text-sm break-words">建立「{name.trim()}」並進入編輯後台？</p>
                                <div className="flex gap-2">
                                    <button className={secondary} disabled={busy} onClick={()=>setConfirm(false)}>取消</button>
                                    <button className={primary+' flex-1'} disabled={busy} onClick={()=>void create()}>{busy?'建立中…':'確認建立'}</button>
                                </div>
                            </div> : <button className={primary+' w-full'} disabled={!name.trim() || busy || !!fileError} onClick={()=>setConfirm(true)}>建立新專案</button>}
                    </div>
                </aside>
            </div>
        </div>
    </main>;
}
