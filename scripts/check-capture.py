"""Exercise real LED capture and clipboard paths using only synthesized tracks in an isolated dev page."""
import json
import sys
import tempfile
from pathlib import Path
from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright, expect
from stage_movie import make_video

port = int(sys.argv[1]) if len(sys.argv)>1 else 3000
origin = f'http://127.0.0.1:{port}'
out = Path(sys.argv[2]) if len(sys.argv)>2 else Path('capture-results')
out.mkdir(parents=True, exist_ok=True)
state, local = make_video(origin)
fixture = """
'use client';
import {useEffect,useState} from 'react';
import {ClientStage} from '@/components/client/ClientStage';
export default function Fixture(){
    const [ready,setReady]=useState(false);
    useEffect(()=>{
        if(location.hostname==='127.0.0.1' && process.env.NODE_ENV==='development') setReady(true);
    },[]);
    return ready ? <ClientStage projectId="client" projectName="Test" demo dataReady/> : null;
}
"""
with tempfile.TemporaryDirectory(dir=Path('src/app').resolve(),prefix='test-stage-capture-') as generated:
    route=Path(generated)
    (route/'page.tsx').write_text(fixture,encoding='utf8')
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
        page=browser.new_page(viewport={'width':1200,'height':720})
        page.set_default_timeout(15000)
        page.route('**/*',local)
        page.add_init_script("localStorage.setItem('stage-preview-storage',JSON.stringify(" +
            json.dumps(dict(version=0,state=state)) + "));")
        page.add_init_script("""
            window.cameraRequests=0;
            window.screenRequests=0;
            window.acceptShare=false;
            window.videoElements=0;
            window.copied=0;
            window.gesture=false;
            const create=document.createElement.bind(document);
            document.createElement=(tag,...opts)=>{
                if(tag==='video') window.videoElements++;
                return create(tag,...opts);
            };
            const live=(webcam)=>{
                const c=document.createElement('canvas');
                c.width=384; c.height=192;
                const ctx=c.getContext('2d');
                const stream=c.captureStream(12);
                const track=stream.getVideoTracks()[0];
                window.activeTrack=track;
                function draw(){
                    ctx.fillStyle=webcam?'#ff00ff':'#ffff00';
                    ctx.fillRect(0,0,384,192);
                    if(!webcam) {
                        ctx.fillStyle='#00ffff';
                        ctx.fillRect(0,144,384,48);
                    }
                    if(track.readyState==='live') setTimeout(draw,80);
                }
                draw();
                return stream;
            };
            Object.defineProperty(navigator,'mediaDevices',{value:{
                getUserMedia:async()=>{window.cameraRequests++;return live(true);},
                getDisplayMedia:async()=>{
                    window.screenRequests++;
                    if(!window.acceptShare)throw new DOMException('cancel','NotAllowedError');
                    return live(false);
                },
                enumerateDevices:async()=>[{deviceId:'synthetic-input',kind:'videoinput',label:'Synthetic camera'}]
            }});
            document.addEventListener('click',()=>{
                window.gesture=true;setTimeout(()=>window.gesture=false,0);
            },true);
            Object.defineProperty(navigator,'clipboard',{value:{write:async items=>{
                if(!window.gesture)throw new Error('outside gesture');
                const png=await items[0].getType('image/png');
                window.copied=png.size;
            }}});
        """)
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)[:300]))
        page.on('console',lambda m: errors.append(m.text[:300]) if m.type=='error' else None)
        def title(label):return page.get_by_title(label,exact=True)
        def btn(label):return page.get_by_role('button',name=label,exact=True)
        def slider(label):return page.get_by_role('slider',name=label,exact=True)
        def shot(name):
            path=out/(name+'.png')
            page.wait_for_timeout(680)
            page.screenshot(path=path)
            img=Image.open(path).convert('RGB')
            colors=[tuple(int(c) for c in ImageStat.Stat(img.crop((x,300,x+20,335))).mean) for x in (445,732)]
            print(name,colors,flush=True)
            return colors
        try:
            for _ in range(8):
                page.wait_for_timeout(430)
                if page.goto(origin+'/'+route.name+'?share=1',timeout=60000).status==200:break
            page.add_style_tag(content='nextjs-portal{display:none!important}')
            clock=slider('影片進度')
            expect(clock).to_have_attribute('max','10',timeout=30000)
            page.wait_for_timeout(2500)
            clock.fill('7')
            expect(slider('升降測試')).to_have_value('2')
            initial=shot('initial')
            assert initial[0][1]>190 and initial[1][2]>190
            initial_count=page.evaluate('window.videoElements')
            btn('展開工具列').click()
            title('截圖到剪貼簿').click()
            page.wait_for_function('window.copied>1000')
            expect(page.get_by_text('已截圖到剪貼簿')).to_be_visible()
            title('開啟攝影機串流').click()
            expect(page.get_by_text('Synthetic camera')).to_be_visible()
            assert page.evaluate('window.cameraRequests')==0
            screen=page.get_by_text('螢幕 / 視窗擷取',exact=False)
            screen.click()
            expect(page.get_by_text('未分享螢幕，舞台維持原訊號')).to_be_visible()
            expect(clock).to_have_value('7')
            assert page.evaluate('window.videoElements')==initial_count
            page.evaluate('window.acceptShare=true')
            screen.click()
            expect(title('停止串流')).to_be_visible()
            assert page.evaluate('window.cameraRequests===0 && window.screenRequests===2')
            expect(clock).not_to_be_visible()
            raw=shot('screen')
            assert all(r>190 and g>190 and b<40 for r,g,b in raw),raw
            slider('螢幕擷取保留比例').fill('0.2')
            cropped=shot('cropped')
            assert all(r<40 and g>190 and b>190 for r,g,b in cropped),cropped
            btn('↩ 回到後台預設').click()
            title('停止串流').click()
            expect(clock).to_have_value('7')
            expect(btn('播放影片')).to_be_visible()
            assert page.evaluate('window.activeTrack.readyState')=='ended'
            assert shot('restored')==initial
            title('開啟攝影機串流').click()
            page.get_by_text('Synthetic camera').click()
            expect(title('停止串流')).to_be_visible()
            camera=shot('camera')
            assert all(r>190 and g<40 and b>190 for r,g,b in camera),camera
            page.evaluate("window.activeTrack.dispatchEvent(new Event('ended'))")
            expect(title('停止串流')).not_to_be_visible()
            expect(clock).to_have_value('7')
            expect(slider('升降測試')).to_have_value('2')
            assert page.evaluate('window.cameraRequests')==1
            assert page.evaluate('window.videoElements')==initial_count+2
            assert shot('restored-after-camera')==initial
            assert not errors, errors
            print('PASS gesture clipboard, canceled screen, crop/reset, camera, track end and return to paused Cue')
        except Exception:
            print(errors,flush=True)
            shot('failure')
            raise
        finally:
            browser.close()
