"""Disposable client edit fixture with no Firestore reads, writes, live session, or camera."""
from pathlib import Path
import os
import sys
import tempfile
from playwright.sync_api import sync_playwright, expect

port = int(sys.argv[1]) if len(sys.argv)>1 else 3000
origin = f'http://127.0.0.1:{port}'
out = Path(sys.argv[2]) if len(sys.argv)>2 else Path('edit-results')
out.mkdir(parents=True, exist_ok=True)

fixture="""
'use client';
import {useEffect,useState} from 'react';
import {ClientStage} from '@/components/client/ClientStage';
import {ClientEditGate} from '@/components/client/ClientEditGate';
import {ClientGDrivePanel} from '@/components/client/ClientGDrivePanel';
import {ClientPlaylistSidebar} from '@/components/client/ClientPlaylistSidebar';
import {ProjectService} from '@/lib/project-service';
import {clientExample} from '@/lib/client-example';
import {previewLocalScene} from '@/store/useStore';
import {restoreStageProject} from '@/lib/stage-project';
import {sha256Hex} from '@/lib/client-auth';

export default function Fixture(){
    const [ready,setReady]=useState(false);
    const [log,record]=useState<string[]>([]);
    useEffect(()=>{
        if(location.hostname!=='127.0.0.1'||process.env.NODE_ENV!=='development') return;
        const previous=ProjectService.updateProject;
        let disposed=false;
        let restore: (()=>void)|undefined;
        ProjectService.updateProject=async (id,patch)=>{
            record(rows=>[...rows,JSON.stringify({id,patch})]);
        };
        sha256Hex('example-editor').then(hash=>{
            if(disposed)return;
            const preset=clientExample(true);
            restore=previewLocalScene(restoreStageProject({...preset,views:[],cues:[],activeViewId:null,clientEditPasswordHash:hash},'client'));
            setReady(true);
        });
        return ()=>{disposed=true;restore?.();ProjectService.updateProject=previous;};
    },[]);
    return ready?<ClientStage projectId="client" projectName="Offline" dataReady demo
        playlist={<ClientPlaylistSidebar projectId="client" playFirst={false}/>}>
        <ClientEditGate projectId="client"/>
        <ClientGDrivePanel projectId="client"/>
        <output hidden>{JSON.stringify(log)}</output>
    </ClientStage>:null;
}
"""
with tempfile.TemporaryDirectory(dir=Path('src/app').resolve(),prefix='test-stage-edit-') as generated:
    route=Path(generated)
    (route/'page.tsx').write_text(fixture,encoding='utf8')
    with sync_playwright() as p:
        wk=os.environ.get('STAGE_TEST_BROWSER')=='webkit'
        browser=p.webkit.launch(headless=True) if wk else p.chromium.launch(
            channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
        for width,height in [(320,568),(568,320),(390,844),(1280,800)]:
            mobile=width<800
            page=browser.new_page(viewport={'width':width,'height':height},is_mobile=mobile,has_touch=mobile)
            page.set_default_timeout(10000)
            errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)[:340]))
            page.on('console',lambda m: errors.append(m.text[:340]) if m.type=='error' else None)
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') and
                not r.request.url.startswith(origin+'/api/') else r.abort())
            def btn(label):return page.get_by_role('button',name=label,exact=True)
            def title(label):return page.get_by_title(label,exact=True)
            def tap(locator):
                locator.tap() if mobile else locator.click()
            def snap(name):page.screenshot(path=out/(str(width)+'-'+name+'.png'))
            def check(target):
                b=target.bounding_box()
                assert b and min(b['x'],b['y'])>=-1 and b['x']+b['width']<=width+1 and b['y']+b['height']<=height+1,b
                assert target.evaluate("""e=>{
                    const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width*.5,r.y+r.height*.5);
                    return e===hit || e.contains(hit);
                }"""),(target,b)
            try:
                for _ in range(8):
                    page.wait_for_timeout(400)
                    if page.goto(origin+'/'+route.name+'?share=1',timeout=60000).status==200:break
                page.add_style_tag(content='nextjs-portal{display:none!important}')
                gate=title('客戶編輯(需密碼)')
                expect(gate).to_be_visible(timeout=20000)
                page.wait_for_timeout(2700)
                expect(title('展開面板')).to_have_count(0)
                tap(btn('展開工具列'))
                page.wait_for_timeout(480)
                check(title('收起播放列表'))
                tap(title('收起播放列表'))
                tap(btn('收合工具列'))
                tap(gate)
                field=page.get_by_placeholder('輸入編輯密碼')
                field.fill('example-editor')
                tap(btn('進入'))
                gear=title('退出編輯模式')
                cloud=title('連結我的雲端資料夾')
                expect(gear).to_be_visible()
                page.wait_for_timeout(440)
                for target in [gear,cloud,btn('直播'),btn('儲存'),title('切換 LED 排列(僅預覽,不影響存檔)')]:
                    check(target)
                tap(cloud)
                tap(btn('關閉連結雲端'))
                tap(title('收合機關面板'))
                tap(title('展開面板'))
                tap(title('以當前場景狀態新增 cue'))
                tap(title('以當前畫面新增視角'))
                expect(btn('Cue 1')).to_be_visible()
                expect(title('雙擊改名 · View 1')).to_be_visible()
                btn('Cue 1').dblclick()
                text=page.get_by_role('textbox',name='Cue 名稱')
                text.fill('台口')
                text.press('Enter')
                expect(btn('台口')).to_be_visible()
                assert page.locator('output').text_content()=='[]'
                tap(btn('儲存'))
                expect(page.get_by_text('已儲存',exact=False)).to_be_visible()
                result=page.locator('output').evaluate("e=>JSON.parse(e.textContent).map(x=>JSON.parse(x))")
                assert len(result)==1 and result[0]['id']=='client'
                patch=result[0]['patch']
                assert sorted(patch)==['cues','views'] and patch['cues'][0]['name']=='台口'
                assert len(patch['views'])==1 and patch['views'][0]['camera']['fov']>0
                snap('saved')
                tap(title('以當前場景狀態新增 cue'))
                expect(page.get_by_text('尚未儲存',exact=False)).to_be_visible()
                tap(title('展開播放列表'))
                page.wait_for_timeout(480)
                check(title('收起播放列表'))
                check(cloud)
                snap('playlist')
                tap(title('收起播放列表'))
                tap(gear)
                expect(gate).to_be_visible()
                expect(btn('儲存')).to_have_count(0)
                assert not errors,errors
                print('PASS',width,'playlist, empty scene, first Cue and view, partial save, dirty state and exit',flush=True)
            except Exception:
                print('ERROR',width,errors,flush=True)
                snap('failure')
                raise
            finally:page.close()
        browser.close()
