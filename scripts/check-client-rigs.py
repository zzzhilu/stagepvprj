"""Offline browser regression of the real ClientStage. Synthetic files and media devices only."""
import io
import os
import sys
from pathlib import Path
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright, expect

port = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path('client-results')
out.mkdir(parents=True, exist_ok=True)
origin = f'http://127.0.0.1:{port}'
# Optional matching fixture for the two concert presets. The default
# continues to exercise the complete TMC flow, including point targets.
venue = os.environ.get('STAGE_TEST_VENUE')
layout = os.environ.get('STAGE_TEST_LAYOUT', 'end')
path = '/v2/client'
if venue:
    assert venue in ('taipei-dome','taipei-arena')
    assert layout in (('end','center') if venue=='taipei-arena' else ('end','standing','near','center','theatre'))
    path += '?venue='+venue+'&layout='+layout
cases = [
    ('desktop',1280,800,False), ('phone',390,844,True), ('tablet',1024,768,True),
    ('landscape',844,390,True), ('small',320,568,True), ('short',568,320,True),
]
def changed(a,b):
    return sum(ImageChops.difference(a,b).convert('L').histogram()[8:])
def route_offline(route):
    url=route.request.url
    if url.startswith((origin+'/', 'blob:'+origin+'/')):
        route.continue_()
    elif url.split('?')[0].endswith('.hdr'):
        # A neutral 2x2 Radiance test fixture. The live preset normally comes from a CDN.
        route.fulfill(content_type='application/octet-stream',
            headers={'Cross-Origin-Resource-Policy':'cross-origin','Access-Control-Allow-Origin':'*'},
            body=b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 2\n'+bytes([140,145,154,127])*4)
    else:
        route.abort()

with sync_playwright() as p:
    webkit=os.environ.get('STAGE_TEST_BROWSER')=='webkit'
    browser=p.webkit.launch(headless=True) if webkit else p.chromium.launch(
        headless=True,channel='chrome',args=['--enable-unsafe-swiftshader'])
    expect.set_options(timeout=15000)
    for name,w,h,mobile in cases:
        if len(sys.argv)>3 and name not in sys.argv[3:]:
            continue
        options={}
        if mobile:
            profile=p.devices['iPad Pro 11' if name=='tablet' else 'iPhone 13']
            options={key:profile[key] for key in ('is_mobile','has_touch','user_agent','device_scale_factor')}
        page=browser.new_page(viewport={'width':w,'height':h}, **options)
        errors=[]
        page.set_default_timeout(18000)
        page.on('pageerror',lambda e:errors.append(str(e)[:350]))
        page.on('console',lambda m: errors.append(m.text[:350]) if m.type=='error' else None)
        page.route('**/*',route_offline)
        # This disposable browser must never use the system clipboard or any physical camera.
        page.add_init_script("""
            Object.defineProperty(navigator,'clipboard',{value:undefined});
            Object.defineProperty(navigator,'mediaDevices',{value:{
                getUserMedia:async()=>({getTracks:()=>[]}),
                enumerateDevices:async()=>[{deviceId:'fixture',kind:'videoinput',label:'Synthetic camera'}]
            }});
        """)
        page.add_init_script("""
            window.draws=0;
            for(const method of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
                const proto=WebGL2RenderingContext.prototype, original=proto[method];
                proto[method]=function(...args) {window.draws++;original.apply(this,args);}
            }
        """)
        def brightest():
            return page.locator('canvas[data-engine]').first.evaluate("""el=>{
                const c=document.createElement('canvas');
                c.width=64;c.height=64;
                const ctx=c.getContext('2d');
                ctx.drawImage(el,0,0,64,64);
                return Math.max(...ctx.getImageData(0,0,64,64).data.filter((_,i)=>i%4!==3));
            }""")
        if os.environ.get('STAGE_TRACE_GL'):
            page.on('console', lambda m: print(m.text[:2000],flush=True) if m.text.startswith('GL trace') else None)
            page.add_init_script("""
                for (const method of ['drawElements','drawElementsInstanced','drawArrays']) {
                    const proto=WebGL2RenderingContext.prototype;
                    const draw=proto[method];
                    let logs=0;
                    proto[method]=function(...args) {
                        draw.apply(this,args);
                        if(logs<2 && this.getError()) {
                            const active=this.getParameter(this.CURRENT_PROGRAM);
                            const frag=this.getAttachedShaders(active).map(f=>this.getShaderSource(f)).join(' ').match(/SHADER_NAME [^\\n]+/g);
                            console.log('GL trace '+method+' '+args+' '+frag+' '+(new Error().stack));
                            logs++;
                        }
                    }
                }
            """)
        def settle(ms=420):
            page.wait_for_timeout(ms)
        def tap(loc):
            if mobile: loc.tap()
            else: loc.click()
        def point(x,y):
            (page.touchscreen.tap if mobile else page.mouse.click)(int(x*w),int(y*h))
        def title(s):return page.get_by_title(s,exact=True)
        def button(s):return page.get_by_role('button',name=s,exact=True)
        def slider(s):return page.get_by_role('slider',name=s,exact=True)
        def rail(s):return page.locator('.stage-tools').get_by_title(s,exact=True)
        def inside(loc):
            box=loc.bounding_box()
            assert box and min(box['x'],box['y'])>=-1 and box['x']+box['width']<=w+1 and box['y']+box['height']<=h+1,(name,box)
        def snap(s):
            raw=page.screenshot(path=out/(name+'-'+s+'.png'),scale='css')
            return Image.open(io.BytesIO(raw)).convert('RGB')
        try:
            page.goto(origin+path,wait_until='domcontentloaded',timeout=55000)
            page.add_style_tag(content='nextjs-portal{display:none!important}')
            expect(page.locator('canvas[data-engine]').first).to_be_visible(timeout=40000)
            expect(slider('升降台高度')).to_have_value('0')
            settle(2450)
            inside(button('展開工具列'))
            inside(title('收合機關面板'))
            inside(title('展開面板'))
            if name=='phone':
                metrics=page.locator('.stage-rig-list').evaluate('e=>[e.scrollHeight,e.clientHeight]')
                assert metrics[0] <= metrics[1]+1,('last rig clipped',metrics)
            snap('entry')
            tap(button('展開工具列'))
            settle()
            rail_buttons=page.locator('.stage-tool-buttons button.group')
            assert rail_buttons.count()==8
            for n in range(8):inside(rail_buttons.nth(n))
            tap(title('展開面板'))
            settle()
            inside(title('收合面板'))
            inside(title('收合機關面板'))
            inside(page.locator('.stage-rig-card'))
            snap('open')
            if h<=540:
                for label in ['正面','側面','吊掛','觀眾席']:
                    inside(title(label))
            tap(button('升起'))
            expect(slider('升降台高度')).to_have_value('2.35')
            expect(slider('升降台旋轉')).to_have_value('-24')
            tap(button('對開'))
            expect(slider('LED 左右對開')).to_have_value('4')
            expect(slider('升降台高度')).to_have_value('0.6')
            if venue:
                tap(button('收合工具列'))
                tap(title('收合機關面板'))
                settle(900)
                doors=snap('doors')
                tap(button('開場'))
                settle(900)
                front=snap('front')
                assert changed(front,doors)>w*h*.001,(venue,layout,'unchanged rig pose')
                for key,label in [('side','側面'),('grid','吊掛'),('audience','觀眾席'),('overview','全場')]:
                    tap(title(label))
                    settle(1450)
                    view=snap(key)
                    assert changed(front,view)>w*h*.008,(venue,layout,key,'camera')
                tap(title('收合面板'))
                tap(title('切換 LED 排列(僅預覽,不影響存檔)'))
                tap(button('預設 UV'))
                tap(button('四面拼接' if layout=='center' else '雙屏拼接'))
                tap(title('切換 LED 排列(僅預覽,不影響存檔)'))
                settle(800)
                before=page.evaluate('window.draws')
                settle(800)
                assert page.evaluate('window.draws')==before,('idle draws',venue,layout)
                assert not errors,errors[:3]
                print('PASS',name,venue,layout,'8 tools, 5 views, 3 cues, LED layout, idle',flush=True)
                continue
            tap(title('收合面板'))
            tap(button('收合工具列'))
            settle()
            tap(button('全部重置'))
            expect(slider('LED 左右對開')).to_have_value('0')
            numeric=button('升降台旋轉 數值')
            if mobile: tap(numeric)
            else: numeric.dblclick()
            edit=page.get_by_role('textbox',name='升降台旋轉 數值')
            edit.fill('11.25')
            tap(button('切換正負號'))
            expect(edit).to_have_value('-11.25')
            edit.press('Enter')
            expect(button('升降台旋轉 數值')).to_have_text('-11.25°')
            if not mobile:
                button('升降台旋轉 數值').dblclick()
                edit.fill('40')
                edit.press('Escape')
                expect(button('升降台旋轉 數值')).to_have_text('-11.25°')
            tap(button('全部重置'))
            tap(title('收合機關面板'))
            settle()
            a=snap('stage')
            tap(title('展開面板'))
            tap(button('對開'))
            settle(1400)
            tap(title('收合面板'))
            settle()
            b=snap('doors')
            diff=changed(a,b)
            assert diff>0.015*w*h,('no door change',diff,errors)
            tap(title('展開機關面板'))
            tap(button('中央景片'))
            expect(button('中央景片')).to_have_attribute('aria-pressed','false')
            tap(title('收合機關面板'))
            settle()
            c=snap('hidden')
            assert changed(b,c)>30,('no visibility change',changed(b,c),errors)
            tap(title('展開機關面板'))
            tap(button('全部重置'))
            tap(title('收合機關面板'))
            tap(button('展開工具列'))
            tap(rail('開啟精簡渲染'))
            expect(rail('關閉精簡渲染')).to_be_visible()
            tap(rail('關閉精簡渲染'))
            tap(rail('進入漫遊模式（WASD移動）'))
            tap(rail('退出漫遊模式'))
            tap(rail('開啟測量模式'))
            settle(400)
            banner=page.locator('.stage-mode-note')
            inside(banner)
            box=banner.bounding_box()
            assert abs(box['x']+box['width']/2-w/2)<2,('off-center banner',box)
            if name in ('desktop','phone','tablet'):
                point(.685,.49)
                tap(rail('放置紙片小人'))
                tap(rail('開啟測量模式'))
                point(.685,.49)
                expect(title('刪除此測量')).to_have_count(0)
                point(.763 if mobile and w<500 else .702,.49)
                expect(title('刪除此測量')).to_be_visible()
                if name=='phone':
                    panel=page.locator('.stage-measurements').bounding_box()
                    assert panel['y']+panel['height']<h*.42,('measurement panel covers stage',panel)
                snap('measurement')
                tap(title('刪除此測量'))
                expect(title('刪除此測量')).to_have_count(0)
                point(.685,.48)
                point(.763 if mobile and w<500 else .702,.48)
                tap(page.locator('.stage-measurements button').last)
                expect(title('刪除此測量')).to_have_count(0)
            tap(rail('放置紙片小人'))
            expect(rail('開啟測量模式')).to_be_visible()
            if name in ('desktop','phone','tablet'):
                point(.50,.49)
                expect(rail('清除全部小人 (1)')).to_be_visible()
                point(.56,.50)
                tap(rail('清除全部小人 (2)'))
                expect(rail('清除全部小人 (2)')).to_have_count(0)
            tap(rail('關閉紙片小人模式'))
            tap(rail('開啟攝影機串流'))
            expect(page.get_by_text('Synthetic camera',exact=True)).to_be_visible()
            tap(rail('開啟攝影機串流'))
            tap(rail('開啟繪圖模式'))
            inside(title('關閉繪圖 (保留內容)'))
            if name=='desktop':
                page.mouse.move(w*.48,h*.45)
                page.mouse.down()
                page.mouse.move(w*.56,h*.56,steps=4)
                page.mouse.up()
                with page.expect_download() as event:
                    tap(rail('截圖到剪貼簿'))
                expect(page.get_by_text('已下載 PNG 截圖')).to_be_visible()
                image=Image.open(event.value.path())
                assert image.width>=w and image.height>=h and image.convert('L').getextrema()[1]>160
                assert image.getpixel((int(image.width*.52),int(image.height*.505)))[0]>150
            tap(title('關閉繪圖 (保留內容)'))
            tap(button('收合工具列'))
            tap(title('切換 LED 排列(僅預覽,不影響存檔)'))
            tap(button('預設 UV'))
            tap(button('雙屏拼接'))
            tap(title('切換 LED 排列(僅預覽,不影響存檔)'))
            tap(title('展開面板'))
            tap(title('吊掛'))
            settle(1450)
            tap(title('收合面板'))
            settle()
            grid=snap('overhead')
            assert changed(a,grid)>w*h*.03
            if name in ('desktop','phone'):
                tap(button('展開工具列'))
                tap(rail('開啟完美渲染'))
                expect(rail('關閉完美渲染')).to_be_visible()
                settle(2400)
                snap('perfect')
                assert brightest()>15,('black perfect render',errors)
                before=page.evaluate('window.draws')
                settle(1200)
                idle=page.evaluate('window.draws')-before
                assert idle==0,('static scene still draws',idle)
                tap(title('展開面板'))
                tap(title('正面'))
                tap(title('收合面板'))
                settle(2200)
                assert brightest()>130,('missing LED after view switch',errors)
                snap('perfect-stage')
                tap(title('展開機關面板'))
                slider('LED 左右對開').fill('4')
                expect(slider('LED 左右對開')).to_have_value('4')
                tap(title('收合機關面板'))
                settle(800)
                assert page.evaluate('window.draws')>before
                snap('perfect-doors')
                print('PASS',name,'perfect idle draws over 1.2s:',idle,flush=True)
                tap(rail('關閉完美渲染'))
                expect(rail('開啟完美渲染')).to_be_visible()
                settle(1700)
                assert brightest()>130,('black on return to normal',errors)
                expect(rail('開啟完美渲染')).to_be_visible()
            assert not errors,errors[:3]
            print('PASS',name,'8 tools, 4 rigs, mirrors, views, Cues, layout, changed pixels',diff,changed(b,c),flush=True)
        except Exception:
            print('FAIL',name,'errors:',errors[:4],flush=True)
            snap('failure')
            raise
        finally: page.close()
    browser.close()
