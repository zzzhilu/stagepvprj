"""Exercise the existing editor panels locally on a temporary Next dev route."""
import json
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

origin = f'http://127.0.0.1:{int(sys.argv[1])}'
out = Path(sys.argv[2])
out.mkdir(parents=True,exist_ok=True)
fixture = """
'use client';
import {useState,useEffect} from 'react';
import {QuickAddPanel} from '@/components/admin/QuickAddPanel';
import {MaterialPanel} from '@/components/admin/MaterialPanel';
import {previewLocalScene,useStore} from '@/store/useStore';
import {restoreStageProject} from '@/lib/stage-project';
import {clientExample} from '@/lib/client-example';

export default function Fixture(){
    const [ready,setReady]=useState(false);
    const objects=useStore(s=>s.stageObjects);
    useEffect(()=>{
        if (location.hostname!=='127.0.0.1' || process.env.NODE_ENV!=='development') return;
        const demo=clientExample(false);
        demo.stageObjects=demo.stageObjects.filter(o=>o.type!=='venues');
        const close=previewLocalScene(restoreStageProject(demo,'admin'));
        const frame=requestAnimationFrame(()=>setReady(true));
        return ()=>{cancelAnimationFrame(frame);close();};
    },[]);
    const current=objects.at(-1);
    return ready?<main style={{display:'flex',height:'100vh',background:'#13141b',color:'white'}}>
        <section style={{width:360,overflow:'auto'}}><QuickAddPanel/></section>
        <section style={{width:320,overflow:'auto',padding:15}}>
          {current?.type==='venues' && <MaterialPanel object={current}/>}
        </section>
        <output hidden>{JSON.stringify(objects)}</output>
    </main>:null;
}
"""
with tempfile.TemporaryDirectory(dir=Path('src/app').resolve(),prefix='test-venue-') as generated:
    route = Path(generated)
    (route/'page.tsx').write_text(fixture,encoding='utf8')
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',headless=True)
        page=browser.new_page(viewport={'width':820,'height':840})
        page.set_default_timeout(15000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        page.goto(origin+'/'+route.name)
        page.add_style_tag(content='nextjs-portal{display:none!important}')
        def objects():
            return json.loads(page.locator('output[hidden]').text_content())
        before=objects()
        expect(page.get_by_text('3D Stage Preview',exact=True)).to_be_hidden()
        for venue,label,layout in [('dome','臺北大巨蛋','standing'),('arena','臺北小巨蛋','center')]:
            page.get_by_role('button',name=label).click()
            plan=page.get_by_label('舞台配置')
            expect(plan).to_have_value('end')
            assert objects()[:-1]==before
            current=objects()[-1]
            assert current['model_path']=='__proc__:taipei-'+venue and current['receiveLed']
            assert current['venueFinish']=='graphite'
            plan.select_option(layout)
            expect(plan).to_have_value(layout)
            page.screenshot(path=out/(venue+'-editor.png'))
            for s in ['參考舞台','站席分區圍欄' if venue=='dome' else '示意排椅','屋架、吊掛','示意線陣列']:
                box=page.get_by_role('checkbox',name=s)
                expect(box).to_be_checked()
                box.uncheck()
            edited=objects()[-1]
            assert all(not edited[k] for k in ['venueStage','venueFloor','venueOverhead','venuePA'])
            assert edited['venueLayout']==layout and edited['instances']==current['instances']
            assert edited['id']==current['id'] and objects()[:-1]==before
            before=objects()
            print(venue,layout,'OK',len(json.dumps(edited,ensure_ascii=False,separators=(',',':')).encode('utf8')),'bytes')
        page.get_by_role('button',name='北流').click()
        expect(page.get_by_label('舞台配置')).to_have_count(0)
        expect(page.get_by_role('checkbox',name='母桁架與觀眾區鋼構')).to_be_checked()
        assert objects()[:-1]==before
        assert not errors,errors
        browser.close()
