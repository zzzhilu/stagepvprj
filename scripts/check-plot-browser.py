"""Run against the sandbox scene. No project ID, real browser session or cloud service."""
import json, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

port=int(sys.argv[1])
out=Path(sys.argv[2])
out.mkdir(parents=True,exist_ok=True)
profiles={'desktop':(1440,900),'small':(1280,720),'tablet':(1024,768),'phone':(390,844),
          'landscape':(844,390),'narrow':(320,568),'short':(568,320)}
url=os.getenv('STAGE_PLOT_URL',f'http://127.0.0.1:{port}/v2/plot')

def test(browser,profile):
    width,height=profiles[profile]
    touch=profile not in ['desktop','small']
    page=browser.new_page(viewport={'width':width,'height':height},has_touch=touch,is_mobile=touch)
    page.set_default_timeout(8500)
    messages=[]
    profile_frames=os.getenv('STAGE_PLOT_PROFILE')=='1'
    if profile_frames:
        # Count drawing, not merely animation callbacks scheduled by React or
        # the page. A sleeping canvas must still glide on the first manual Cue.
        page.add_init_script("""(()=>{
            window.stageFrames=0;
            const proto=WebGL2RenderingContext.prototype;
            const clear=proto.clear;
            proto.clear=function(...args){
                window.stageFrames++;
                return clear.apply(this,args);
            };
        })()""")
    page.on('pageerror',lambda e:messages.append(str(e)[:240]))
    page.on('console',lambda m:messages.append(m.text[:240]) if m.type=='error' else None)
    page.on('dialog',lambda d:d.accept())
    page.on('download',lambda d:None)
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith((url.split('/v2/plot')[0], 'blob:', 'data:')) else r.abort())
    page.goto(url,wait_until='domcontentloaded',timeout=50000)
    page.add_style_tag(content='nextjs-portal{display:none!important}')
    def button(label):return page.get_by_role('button',name=label,exact=True).first
    def tap(element):
        if touch:element.tap()
        else:element.click()
    def press(label):
        tap(button(label))
    def field(label,n):
        el=page.get_by_role('textbox',name=label,exact=True)
        el.fill(str(n));el.press('Enter')
    def shot(key):
        page.wait_for_timeout(320)
        page.screenshot(path=out/f'{profile}-{key}.png',scale='css')
    def scene():
        with page.expect_download() as data:press('匯出')
        return json.loads(data.value.path().read_text(encoding='utf-8'))
    def get(data,name):
        return next(o for o in data['stageObjects'] if o['name']==name)
    def obj(name):return get(scene(),name)
    def modelCount(n):expect(button('已放 '+str(n))).to_be_visible()
    def coord(x,z):
        b=canvas.bounding_box()
        unit=min(b['width']/(13.5*1.12),b['height']/(8*1.12))
        return (b['x']+b['width']/2+unit*x,b['y']+b['height']/2+unit*z)
    def drop(x=0,z=0):
        page.wait_for_timeout(160)
        xx,yy=coord(x,z)
        if touch:page.touchscreen.tap(xx,yy)
        else:page.mouse.click(xx,yy)
    def check():
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        for label in ['俯視','工作燈','模型庫','Cue','匯出','收起面板']:
            assert button(label).evaluate('e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}'),label
    try:
        canvas=page.locator('canvas[data-engine]').first
        expect(canvas).to_be_visible(timeout=30000)
        page.wait_for_timeout(1300)
        check()
        modelCount(16)
        shot('angle')
        press('俯視')
        shot('top')
        tap(button('選取 主唱'))
        expect(page.get_by_label('物件名稱',exact=True)).to_have_value('主唱')
        press('Cue')
        if profile_frames:
            page.wait_for_timeout(650)
            sleeping=page.evaluate('stageFrames')
            page.wait_for_timeout(1250)
            assert sleeping>0 and page.evaluate('stageFrames')==sleeping
        tap(page.get_by_role('button',name='副歌',exact=False))
        if profile_frames:
            page.wait_for_timeout(2400)
            still=page.evaluate('stageFrames')
            page.wait_for_timeout(1250)
            assert still-sleeping>2 and page.evaluate('stageFrames')==still
            print(profile,'PASS glide after idle and no idle repaints',still-sleeping,'Cue frames',flush=True)
        else:page.wait_for_timeout(850)
        shot('cue')
        data=scene()
        assert get(data,'主唱')['instances'][0]['pos']==[-1.78,0,2.73]
        assert get(data,'鼓手＋鼓組')['instances'][0]['pos']==[0,0,0]
        press('空台');modelCount(1)
        press('俯視')
        page.wait_for_timeout(450)
        press('台板')
        tap(page.get_by_role('button',name='3 × 2 m',exact=False))
        drop();modelCount(2)
        riser=obj('台板')
        main=obj('主舞台')['id']
        assert riser['deckMount'] and riser['parentId']==main and riser['instances'][0]['pos']==[0,0,0],riser
        press('模型庫');press('人物');press('鼓手＋鼓組')
        drop();modelCount(3)
        drummer=obj('鼓手＋鼓組')
        assert drummer['parentId']==riser['id'] and drummer['deckMount'] and not drummer['cueTransform']
        assert abs(drummer['instances'][0]['pos'][1])<.001
        shot('mounted')
        press('模型庫');press('器材');press('吉他音箱');drop(-3,1.45)
        modelCount(4)
        assert obj('吉他音箱')['parentId']==main
        press('複製擺放');drop(3,1.4)
        modelCount(5)
        press('復原');modelCount(4)
        press('重做');modelCount(5)
        press('模型庫');press('人物')
        tap(page.get_by_role('checkbox',name='跟隨 Cue 走位'))
        press('主唱')
        drop(0,2.25)
        modelCount(6)
        field('左右 X',-1.25)
        field('朝向 °',30)
        assert obj('主唱')['instances'][0]['pos'][0]==-1.25
        if page.evaluate("matchMedia('(pointer:coarse)').matches"):
            press('左右 X 切換正負')
            assert obj('主唱')['instances'][0]['pos'][0]==1.25
            press('左右 X 切換正負')
        press('Cue');field('新 Cue 名稱','獨唱')
        first=scene()['cues'][0]
        assert len(first['transforms'])==1,first
        press('已放 6')
        field('左右 X',1.5)
        press('Cue');field('新 Cue 名稱','合唱')
        tap(page.get_by_role('button',name='獨唱',exact=False))
        assert obj('主唱')['instances'][0]['pos'][0]==-1.25
        tap(page.get_by_role('checkbox',name='主唱'))
        tap(page.get_by_role('button',name='合唱',exact=False))
        assert obj('主唱')['instances'][0]['pos'][0]==-1.25
        tap(page.get_by_role('checkbox',name='主唱'))
        tap(page.get_by_role('button',name='合唱',exact=False))
        assert obj('主唱')['instances'][0]['pos'][0]==1.5
        press('已放 6')
        press('重新擺放');drop(-.5,1.9)
        assert abs(obj('主唱')['instances'][0]['pos'][0]+.5)<.12
        press('Cue');press('更新站位')
        assert abs(scene()['cues'][1]['transforms'][0]['pos'][0]+.5)<.12
        press('模型庫')
        tap(page.get_by_role('checkbox',name='連續放置'))
        press('舞者・伸展');drop(-2,2.4);drop(2,2.4)
        modelCount(8);press('取消')
        x,y=coord(2,2.4);x1,y1=coord(3.2,2.55)
        page.mouse.move(x,y);page.mouse.down();page.mouse.move(x1,y1,steps=8);page.mouse.up()
        last=scene()['stageObjects'][-1]
        assert abs(last['instances'][0]['pos'][0]-3.2)<.17,last
        press('近看')
        shot('detail')
        press('移除此物件');modelCount(7);press('復原');modelCount(8)
        press('收起面板')
        shot('collapse');press('展開面板')
        data=scene()
        press('空台');modelCount(1)
        page.get_by_label('選擇擺位檔',exact=True).set_input_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(data).encode()})
        modelCount(8)
        restored=scene()
        assert restored==data,(restored['cues'],data['cues'])
        press('復原');modelCount(1)
        press('重做');modelCount(8)
        press('空台');press('樂器');press('雙層電子琴');press('置中放到「主舞台」')
        modelCount(2)
        field('左右 X',1.25)
        field('朝向 °',-28)
        press('模型庫');press('電子琴手');press('對齊雙層電子琴')
        modelCount(3)
        pair=scene()
        player=get(pair,'電子琴手')['instances'][0]
        keys=get(pair,'雙層電子琴')['instances'][0]
        for kind in ('pos','rot','scale'):
            assert all(abs(a-b)<1e-7 for a,b in zip(player[kind],keys[kind])),(kind,player,keys)
        assert get(pair,'電子琴手')['parentId']==get(pair,'雙層電子琴')['parentId']
        press('近看')
        shot('pair')
        press('範例')
        page.wait_for_timeout(700);modelCount(16)
        press('正面');shot('front')
        check()
        press('空台');press('管弦')
        for name in ['薩克斯風手','坐姿小提琴手','大提琴手','長笛手','指揮']:
            expect(button(name)).to_be_visible()
        press('坐姿小提琴手');press('置中放到「主舞台」')
        modelCount(2)
        player=obj('坐姿小提琴手')
        assert player['deckMount'] and not player['cueTransform'] and player['receiveLed']
        press('近看');shot('violin')
        press('模型庫');press('載入管弦排練範例')
        modelCount(17);shot('orchestra')
        # A mobile shelf previously stayed scrolled down to the example button.
        for name in ['薩克斯風手','坐姿小提琴手']:
            assert button(name).evaluate('e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}'),(profile,name)
        initial=scene()
        assert [len(c['transforms']) for c in initial['cues']]==[1,1,1]
        press('Cue');tap(page.get_by_role('button',name='薩克斯風獨奏',exact=False))
        page.wait_for_timeout(900)
        solo=scene()
        assert get(solo,'薩克斯風手')['instances'][0]['pos']==[-1.92,0,2.85]
        assert get(solo,'第一小提琴')==get(initial,'第一小提琴')
        tap(page.get_by_role('button',name='回席',exact=False))
        page.wait_for_timeout(900)
        assert scene()==initial
        press('空台')
        page.get_by_label('選擇擺位檔',exact=True).set_input_files({'name':'orchestra.json','mimeType':'application/json','buffer':json.dumps(initial).encode()})
        modelCount(17)
        assert scene()==initial
        assert not messages,messages
        print(profile, 'PASS all placement, editing, drag, tracking, undo and recall checks',flush=True)
    except Exception:
        shot('failed')
        print(profile, messages, page.locator('body').inner_text()[:530],flush=True)
        raise
    finally:page.close()

with sync_playwright() as p:
    browser=p.webkit.launch(headless=True) if os.getenv('STAGE_TEST_BROWSER')=='webkit' else p.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
    for name in sys.argv[3:] or ['desktop','phone','tablet','landscape']:test(browser,name)
    browser.close()
