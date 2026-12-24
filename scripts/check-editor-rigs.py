"""Mount actual RigEditor/CueManager against a local, temporary fixture on an existing Next dev server.
No project service, tokens, remote objects, saved projects or user browser sessions are used.
"""
import json
import os
from pathlib import Path
import sys
import tempfile
from playwright.sync_api import sync_playwright, expect

port=int(sys.argv[1]) if len(sys.argv)>1 else 3000
origin=f'http://127.0.0.1:{port}'
out=Path(sys.argv[2]) if len(sys.argv)>2 else Path('rig-editor-results')
out.mkdir(parents=True,exist_ok=True)
fixture="""
'use client';
import {useEffect,useState} from 'react';
import {RigEditor} from '@/components/admin/RigEditor';
import CueManager from '@/components/admin/CueManager';
import {previewLocalScene,useStore} from '@/store/useStore';
import {clientExample} from '@/lib/client-example';
import {restoreStageProject} from '@/lib/stage-project';

function Controls(){
    const facts=useStore(s=>JSON.stringify({
        rigs:s.rigs.map(r=>r.name), selected:s.selectedNullId, gizmo:s.gizmoEnabled,
        nulls:s.nulls.map(n=>n.name), parent:s.stageObjects[0]?.parentId,mirror:s.stageObjects[0]?.rigMirror,
        cues:s.cues.map(c=>c.name),active:s.activeCueId
    }));
    return <main style={{overflow:'auto',display:'flex',gap:16,color:'white',padding:15}}>
        <section style={{width:360,maxWidth:'95vw'}}><RigEditor/></section>
        <aside style={{width:320}}><CueManager/></aside>
        <output style={{position:'fixed',top:0,right:0,width:180,whiteSpace:'pre-wrap'}}>{facts}</output>
    </main>
}
export default function Fixture(){
    const [ready,setReady]=useState(false);
    useEffect(()=>{
        if (location.hostname!=='127.0.0.1' || process.env.NODE_ENV!=='development') return;
        const project=clientExample(false);
        const copy=project.stageObjects.find(o=>o.id==='totem')!;
        project.stageObjects=[{...copy,id:'prop:01',instances:[...copy.instances,...copy.instances]}];
        project.rigs=[];
        project.nulls=[];
        const close=previewLocalScene(restoreStageProject(project,'admin'));
        const frame=requestAnimationFrame(()=>setReady(true));
        return ()=>{cancelAnimationFrame(frame);close();};
    },[]);
    return ready?<Controls/>:null;
}
"""
with tempfile.TemporaryDirectory(dir=Path('src/app').resolve(),prefix='test-stage-controls-') as generated:
    route=Path(generated)
    (route/'page.tsx').write_text(fixture,encoding='utf8')
    with sync_playwright() as p:
        browser=p.webkit.launch(headless=True) if os.environ.get('STAGE_TEST_BROWSER')=='webkit' else p.chromium.launch(channel='chrome',headless=True)
        page=browser.new_page(viewport={'width':1080,'height':900})
        page.set_default_timeout(10000)
        errors=[]
        page.on('console',lambda m:errors.append(m.text[:260]) if m.type=='error' else None)
        page.on('pageerror',lambda e:errors.append(str(e)[:260]))
        page.on('dialog',lambda d:d.accept())
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        try:
            for attempt in range(8):
                page.wait_for_timeout(450)
                if page.goto(origin+'/'+route.name,timeout=60000).status==200:break
            page.add_style_tag(content='nextjs-portal{display:none!important}')
            expect(page.locator('output')).to_be_visible(timeout=20000)
            editor=page.locator('section')
            def facts():return json.loads(page.locator('output').inner_text())
            def btn(text):return editor.get_by_role('button',name=text,exact=True)
            def value(text):return editor.get_by_role('textbox',name=text,exact=True)
            def apply(loc,v,key='Enter'):
                loc.fill(v)
                loc.press(key)
            def add(name,target):
                btn('+ 新增機關').click()
                editor.get_by_placeholder('機關名稱',exact=False).fill(name)
                editor.get_by_label('新機關目標').select_option(target)
                btn('位移').click()
                apply(value('新機關下限'),'-0.75')
                apply(value('新機關上限'),'3.25')
                apply(value('新機關預設'),'1.5')
                btn('建立機關').click()
            btn('Null').click()
            btn('+ 新增 Null(軸心節點)').click()
            editor.get_by_title('在場景中選取並拖曳調整位置').click()
            assert facts()['gizmo'] and facts()['selected']
            pivot=facts()['selected']
            btn('掛載').click()
            editor.locator('select').first.select_option(pivot)
            btn('×-1').click()
            assert facts()['parent']==pivot and facts()['mirror']
            btn('機關').click()
            add('左門','null:'+pivot)
            add('右門','object:prop:01:1')
            assert facts()['rigs']==['左門','右門']
            apply(value('左門 上限'),'2.0bad')
            expect(value('左門 上限')).to_have_value('3.25')
            apply(value('左門 下限'),'4')
            expect(value('左門 下限')).to_have_value('-0.75')
            apply(value('左門 預設'),'2','Escape')
            expect(value('左門 預設')).to_have_value('1.5')
            apply(value('左門 上限'),'１．２５')
            expect(value('左門 預設')).to_have_value('1.25')
            slider=editor.get_by_role('slider',name='左門')
            slider.press('Home')
            expect(slider).to_have_value('-0.75')
            assert facts()['rigs']==['左門','右門']
            handles=editor.get_by_title('拖拉排序')
            handles.nth(1).drag_to(handles.nth(0))
            assert facts()['rigs']==['右門','左門'],facts()
            delete=editor.get_by_title('長按刪除').first
            delete.hover()
            page.mouse.down()
            page.wait_for_timeout(100)
            page.mouse.move(555,44)
            page.mouse.up()
            page.wait_for_timeout(900)
            assert facts()['rigs']==['右門','左門']
            delete.hover()
            page.mouse.down()
            page.wait_for_timeout(920)
            page.mouse.up()
            assert facts()['rigs']==['左門'],facts()
            page.screenshot(path=out/'editor.png')
            btn('Null').click()
            btn('刪除').click()
            assert not facts()['nulls'] and not facts()['rigs'] and not facts()['parent']
            auto=page.get_by_text('自動播放',exact=False)
            auto.click()
            page.get_by_text('對開',exact=True).click()
            assert facts()['active']=='open'
            expect(auto).to_be_visible()
            auto.click()
            page.locator('aside').get_by_role('button',name='刪除').last.click()
            expect(auto).to_be_visible()
            assert facts()['cues']==['開場','升起']
            assert not errors,errors
            print('PASS actual editor: Null, pick, mirror, instance #2, limits, IME, Escape, slider, reorder, cancelled/held delete, Cue override and delete')
        except Exception:
            print('FAIL',errors[:3],flush=True)
            page.screenshot(path=out/'failure.png')
            raise
        finally: browser.close()
