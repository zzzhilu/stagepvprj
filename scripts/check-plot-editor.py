"""Use the production editor and share routes against a temporary loopback-only demo service."""
from pathlib import Path
import os,sys,tempfile,json
from playwright.sync_api import sync_playwright,expect

port=int(sys.argv[1])
out=Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=True)
origin=f'http://127.0.0.1:{port}'
fixture="""
'use client';
import {useState,useEffect} from 'react';
import Editor from '@/app/free-test/[id]/page';
import {useStore} from '@/store/useStore';
import {ProjectService} from '@/lib/project-service';
import {clientExample} from '@/lib/client-example';
import {plotExample} from '@/lib/plot/example';
import {plotSpace} from '@/lib/plot/space';

export default function Fixture(){
 const [ready,show]=useState(false);
 const [saved,save]=useState('');
 const facts=useStore(s=>JSON.stringify({
    mode:s.mode,active:s.activeCueId,count:s.stageObjects.length,last:s.stageObjects.at(-1),
    vocal:plotSpace(s).world(s.stageObjects.find(o=>o.model_path==='__kit__:singer')?.id??'')?.pos,
    drums:plotSpace(s).world(s.stageObjects.find(o=>o.model_path==='__kit__:drummer')?.id??'')?.pos,
    sax:plotSpace(s).world(s.stageObjects.find(o=>o.model_path==='__kit__:sax')?.id??'')?.pos,
    violin:plotSpace(s).world(s.stageObjects.find(o=>o.model_path==='__kit__:violin')?.id??'')?.pos,
    world:plotSpace(s).world(s.stageObjects.at(-1)?.id??''),gizmo:s.gizmoEnabled,rig:s.rigValues,
 }));
 useEffect(()=>{
  if(location.hostname!=='127.0.0.1'||process.env.NODE_ENV!=='development')return;
  const previous={...ProjectService};
  const params=new URLSearchParams(location.search);
  const data=params.has('orchestra')?plotExample(false,'orchestra'):params.has('band')?plotExample():clientExample(false);
  ProjectService.loadProject=async()=>data;
  ProjectService.updateProject=async (id,patch)=>{
    Object.assign(data,patch);save(JSON.stringify({id,patch}));
  };
  const frame=requestAnimationFrame(()=>show(true));
  return ()=>{cancelAnimationFrame(frame);Object.assign(ProjectService,previous);};
 },[]);
 return ready?<><Editor/><output hidden data-state={facts} data-save={saved}/></>:null;
}
"""
with tempfile.TemporaryDirectory(dir=Path('src/app').resolve(),prefix='test-plot-') as route:
    base=Path(route)
    folder=base/'[id]';folder.mkdir()
    (folder/'page.tsx').write_text(fixture,encoding='utf8')
    with sync_playwright() as p:
        wk=os.getenv('STAGE_TEST_BROWSER')=='webkit'
        b=p.webkit.launch(headless=True) if wk else p.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
        for label in sys.argv[3:] or ['desktop','phone']:
            mobile=label=='phone'
            page=b.new_page(viewport={'width':390,'height':844} if mobile else {'width':1500,'height':910},has_touch=mobile,is_mobile=mobile)
            page.set_default_timeout(13000)
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)[:300]))
            page.on('console',lambda m:errors.append(m.text[:280]) if m.type=='error' else None)
            page.on('dialog',lambda d:d.accept())
            def intercept(r):
                u=r.request.url
                if u==origin+'/api/admin-auth':return r.fulfill(json={'ok':True,'token':'test'*8})
                if u.startswith(origin+'/') and not u.startswith(origin+'/api/'):return r.continue_()
                if u.startswith(('blob:','data:')):return r.continue_()
                r.abort()
            page.route('**/*',intercept)
            def btn(text,exact=True):return page.get_by_role('button',name=text,exact=exact).first
            def tap(element):
                if mobile:element.tap()
                else:element.click()
            def press(s):tap(btn(s))
            def shot(n):
                page.wait_for_timeout(490)
                page.screenshot(path=out/(label+'-'+n+'.png'),scale='css')
            def state():
                return json.loads(page.locator('output[data-state]').get_attribute('data-state'))
            def visit(search):
                for _ in range(8):
                    page.wait_for_timeout(250)
                    if page.goto(origin+'/'+base.name+'/sample'+search,timeout=60000,wait_until='domcontentloaded').status==200:break
                page.add_style_tag(content='nextjs-portal{display:none!important}')
            try:
                page.goto(origin+'/v2/plot',wait_until='domcontentloaded',timeout=60000)
                expect(btn('匯出')).to_be_visible(timeout=30000)
                with page.expect_download() as d:press('匯出')
                band=d.value.path().read_bytes()
                visit('')
                page.get_by_placeholder('請輸入密碼...').fill('example-password')
                press('確認')
                expect(btn('舞台擺位 · 人物與器材')).to_be_visible(timeout=30000)
                page.wait_for_timeout(3200)
                shot('editor')
                assert state()['mode']=='admin'
                press('舞台擺位 · 人物與器材')
                expect(btn('俯視')).to_be_visible()
                press('俯視')
                shot('plot')
                page.get_by_label('放置表面',exact=True).select_option('lift')
                press('吉他手')
                page.wait_for_timeout(480)
                canvas=page.locator('canvas[data-engine]').first
                r=canvas.bounding_box()
                scale=min(r['width']/(35.4*1.12),r['height']/(20.9*1.12))
                x=r['x']+r['width']*.5+scale*1.3
                y=r['y']+r['height']*.5+scale*7.55
                if mobile:page.touchscreen.tap(x,y)
                else:page.mouse.click(x,y)
                page.wait_for_timeout(450)
                info=state()
                assert info['last'].get('parentId')=='lift' and info['last']['deckMount'],info
                assert abs(info['world']['pos'][1]-1.81)<.001
                shot('mounted')
                press('Cue');tap(btn('升起',False))
                page.wait_for_timeout(1300)
                assert abs(state()['world']['pos'][1]-4.16)<.001,state()
                shot('raised')
                press('復原')
                assert abs(state()['world']['pos'][1]-1.81)<.001,state()
                press('重做')
                assert abs(state()['world']['pos'][1]-4.16)<.001,state()
                press('已放 12')
                press('解除')
                assert not state()['last'].get('parentId') and abs(state()['world']['pos'][1]-4.16)<.001,state()
                press('復原')
                assert state()['last']['deckMount'] and abs(state()['world']['pos'][1]-4.16)<.001,state()
                press('完成擺位')
                expect(btn('舞台擺位 · 人物與器材')).to_be_visible()
                page.wait_for_timeout(2400)
                payload=json.loads(page.locator('output[data-state]').get_attribute('data-save'))
                assert payload['id']=='sample' and payload['patch']['stageObjects'][-1]['deckMount'],payload.keys()
                assert not any(key in payload['patch'] for key in ['ambientIntensity','ledSpillIntensity','rigValues','views','activeViewId'])
                press('收合');shot('after');press('展開後台')
                press('在舞台上擺位')
                shot('reopened')
                assert state()['last']['name']=='吉他手'
                count=state()['count']
                press('模型庫')
                with page.expect_download() as dl:press('匯出擺位檔')
                file=dl.value.path().read_bytes()
                record=json.loads(file)
                assert len(record['stageObjects'])==1 and record['stageObjects'][0]['model_path']=='__kit__:guitar'
                assert not record['stageObjects'][0].get('parentId')
                page.get_by_label('選擇擺位檔',exact=True).set_input_files({'name':'band.json','mimeType':'application/json','buffer':file})
                page.wait_for_timeout(400)
                assert state()['count']==count+1 and state()['last']['name']=='吉他手 · 2',state()
                assert abs(state()['world']['pos'][1]-4.16)<.001,state()
                press('復原')
                assert state()['count']==count and state()['last']['deckMount'],state()
                press('模型庫')
                tap(page.get_by_role('checkbox',name='匯入時沿用目前台面'))
                amount=page.get_by_role('textbox',name='向前 m',exact=True)
                amount.fill('2.55');amount.press('Enter')
                page.get_by_label('選擇擺位檔',exact=True).set_input_files({'name':'rehearsal.json','mimeType':'application/json','buffer':band})
                page.wait_for_timeout(400)
                assert state()['count']==count+15 and abs(state()['vocal'][1]-1.25)<.001,state()
                assert abs(state()['drums'][1]-1.8)<.001,state()
                press('Cue');tap(btn('副歌',False))
                assert all(abs(v-target)<1e-5 for v,target in zip(state()['vocal'],[-1.78,1.25,-11.27])),state()
                shot('band')
                press('俯視');shot('plan')
                press('復原');press('復原')
                assert state()['count']==count and state()['last']['deckMount'],state()
                press('模型庫');press('管弦')
                assert btn('載入管弦排練範例').count()==0
                for name in ['坐姿小提琴手','薩克斯風手']:
                    page.get_by_label('放置表面',exact=True).select_option('lift')
                    press(name);tap(btn('置中放到',False))
                    assert state()['last']['name']==name and state()['last']['parentId']=='lift'
                    assert state()['last']['receiveLed'] and not state()['last']['cueTransform']
                    assert abs(state()['world']['pos'][1]-4.16)<.001,state()
                    press('復原');press('模型庫')
                assert state()['count']==count
                press('完成擺位')
                visit('?share=1&band=1')
                expect(btn('副歌')).to_be_visible(timeout=25000)
                page.wait_for_timeout(2800)
                assert state()['mode']=='client'
                assert btn('舞台擺位 · 人物與器材').count()==0
                press('副歌')
                shot('share')
                assert state()['active']=='plot-1'
                assert not page.locator('output[data-state]').get_attribute('data-save')
                visit('?share=1&orchestra=1')
                expect(btn('薩克斯風獨奏')).to_be_visible(timeout=25000)
                expect(page.get_by_text('3D Stage Preview',exact=True)).to_be_hidden(timeout=12000)
                seat=state()['violin']
                assert state()['mode']=='client' and state()['count']==17
                press('薩克斯風獨奏')
                page.wait_for_timeout(1700)
                assert state()['active']=='orchestra-1' and state()['violin']==seat
                assert all(abs(v-target)<1e-5 for v,target in zip(state()['sax'],[-1.92,0.95,-1.15])),state()
                shot('orchestra')
                assert not page.locator('output[data-state]').get_attribute('data-save')
                assert not errors,errors
                print(label,'PASS editor, raised rig +2.35m, mount persisted, no light or view writes, client Cue preview',flush=True)
            except Exception:
                shot('failed')
                print(label,errors[:4],page.locator('body').inner_text()[:620],flush=True)
                raise
            finally:page.close()
        b.close()
