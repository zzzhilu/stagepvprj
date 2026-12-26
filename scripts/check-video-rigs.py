"""An offline, silent, ten-second movie. Drive the real /simulation controls and sample the rendered stage."""
import json
import os
import sys
from stage_movie import make_video
from pathlib import Path
from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright, expect

port=int(sys.argv[1]) if len(sys.argv)>1 else 3000
out=Path(sys.argv[2]) if len(sys.argv)>2 else Path('video-results')
out.mkdir(parents=True, exist_ok=True)
origin=f'http://127.0.0.1:{port}'
state,local=make_video(origin)

with sync_playwright() as p:
    wk=os.environ.get('STAGE_TEST_BROWSER')=='webkit'
    browser=p.webkit.launch(headless=True) if wk else p.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
    page=browser.new_page(viewport={'width':1200,'height':720})
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)[:240]))
    page.on('console',lambda m:errors.append(m.text[:240]) if m.type=='error' else None)
    page.route('**/*',local)
    page.add_init_script("localStorage.setItem('stage-preview-storage',JSON.stringify("+json.dumps(dict(version=0,state=state))+"));")
    # Count actual presentations of the main framebuffer separately from probes / post FX.
    page.add_init_script("""
        window.paintCount=0;
        window.decodedCount=0;
        const proto=WebGL2RenderingContext.prototype;
        const clear=proto.clear;
        proto.clear=function(mask) {
            if ((mask & this.COLOR_BUFFER_BIT) && this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)===null)
                window.paintCount++;
            clear.call(this,mask);
        };
        const v=HTMLVideoElement.prototype, rvfc=v.requestVideoFrameCallback;
        if(rvfc) {
            v.requestVideoFrameCallback=function(next){
                return rvfc.call(this,(t,meta)=>{ window.decodedCount++; next(t,meta); });
            };
        }
    """)
    if os.environ.get('STAGE_LEGACY_VIDEO'):
        page.add_init_script('delete HTMLVideoElement.prototype.requestVideoFrameCallback;')
    if os.environ.get("STAGE_TRACE_VIDEO"):
        page.add_init_script("""
            const create=document.createElement.bind(document);
            document.createElement=(...args)=>{
                const el=create(...args);
                if(args[0]==='video') {
                    for(const ev of ['loadedmetadata','loadeddata','canplay','canplaythrough','play','pause','seeking','seeked','ended','timeupdate','error'])
                        el.addEventListener(ev,()=>console.log('trace',ev,el.currentTime,el.paused,el.readyState));
                }
                return el;
            };
            const origGL=WebGL2RenderingContext.prototype.texImage2D;
            let remaining=15;
            WebGL2RenderingContext.prototype.texImage2D=function(...args){
                const video=args.at(-1);
                origGL.apply(this,args);
                if(video instanceof HTMLVideoElement && --remaining>=0)
                    console.log('trace texImage2D',video.currentTime,video.readyState,video.videoWidth,this.getError());
            };
            document.addEventListener('input',e=>console.log('trace',e.target.ariaLabel,e.target.value),true);
        """)
        page.on('console',lambda msg:print(msg.text,flush=True) if msg.text.startswith('trace') else None)
    page.set_default_timeout(20000)
    def shot(label):
        path=out/(label+'.png')
        page.wait_for_timeout(480)
        page.screenshot(path=path)
        img=Image.open(path).convert('RGB')
        colors=[tuple(int(c) for c in ImageStat.Stat(img.crop((x,300,x+20,335))).mean) for x in [445,732]]
        return colors
    def button(label):
        return page.get_by_role('button',name=label,exact=True)
    def slider(label):
        return page.get_by_role('slider',name=label,exact=True)
    try:
        page.goto(origin+'/simulation',wait_until='domcontentloaded',timeout=50000)
        page.add_style_tag(content='nextjs-portal{display:none!important}')
        clock=slider('影片進度')
        lift=slider('升降測試')
        expect(clock).to_have_attribute('max','10',timeout=30000)
        expect(button('播放影片')).to_be_visible()
        page.wait_for_timeout(1350)
        expect(clock).to_have_value('0')
        first=shot('start')
        assert first[0][0]>185 and first[1][2]>185 and first[0][2]<35,first
        button('播放影片').click()
        page.wait_for_timeout(400)
        before=page.evaluate('[window.paintCount,window.decodedCount]')
        page.wait_for_timeout(1200)
        now=page.evaluate('[window.paintCount,window.decodedCount]')
        button('暫停影片').click()
        paints,decoded=[n-b for n,b in zip(now,before)]
        print('1.2s, 12 fps, still cues',paints,'canvas clears and',decoded,'decoder callbacks',flush=True)
        assert paints>0
        if decoded and not os.environ.get('STAGE_PROFILE_BASELINE'):
            assert paints<=decoded+5, (paints,decoded)
        clock.fill('5')
        expect(lift).to_have_value('1')
        # Pause and immediately scrub. A delayed media pause can otherwise
        # advance a 5 s seek to 5.016 s and round the lift to 1.05 m.
        for _ in range(4):
            clock.fill('1')
            expect(lift).to_have_value('0')
            button('播放影片').click()
            page.wait_for_timeout(140)
            button('暫停影片').click()
            clock.fill('5')
            page.wait_for_timeout(300)
            expect(lift).to_have_value('1')
            expect(clock).to_have_value('5')
        clock.fill('7')
        expect(lift).to_have_value('2')
        after=shot('seek')
        assert after[0][1]>185 and after[1][2]>185 and after[0][0]<35,after
        clock.fill('1')
        expect(lift).to_have_value('0')
        expect(button('播放影片')).to_be_visible()
        lift.fill('1.55')
        page.wait_for_timeout(300)
        expect(lift).to_have_value('1.55')
        clock.fill('3.6')
        expect(lift).to_have_value('0')
        button('播放影片').click()
        page.wait_for_timeout(1450)
        button('暫停影片').click()
        page.wait_for_timeout(420)
        frozen=clock.input_value()
        actual=lift.input_value()
        page.wait_for_timeout(650)
        expect(clock).to_have_value(frozen)
        expect(lift).to_have_value(actual)
        assert float(frozen)>4 and float(actual)>0, (frozen,actual)
        clock.fill('0')
        expect(clock).to_have_value('0')
        expect(lift).to_have_value('0')
        def reachable(loc):
            box=loc.bounding_box()
            b=page.viewport_size
            assert box and min(box['x'],box['y'])>=-1 and box['x']+box['width']<=b['width']+1 and box['y']+box['height']<=b['height']+1,(box,b)
            assert loc.evaluate("""e=>{
                const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width*.5,r.y+r.height*.5);
                return e===hit || e.contains(hit);
            }"""),(loc,box,b)
        for w,h in [(1200,720),(390,844),(320,568),(844,390),(568,320),(1024,768)]:
            page.set_viewport_size({'width':w,'height':h})
            page.wait_for_timeout(980)
            page.screenshot(path=out/('video-'+str(w)+'.png'))
            for loc in [clock,button('播放影片'),button('收合播放列'),lift,button('低位')]:reachable(loc)
            button('收合播放列').click()
            page.wait_for_timeout(370)
            reachable(button('展開播放列'))
            button('展開播放列').click()
            expect(clock).to_be_visible()
        assert not errors, errors
        print('PASS shared movie, independent UVs, paused load, seek, fade, drag, pause and rewind', first,after,frozen,actual,flush=True)
    except Exception:
        print('Failed video test',errors,flush=True)
        shot('failure')
        raise
    finally:browser.close()
