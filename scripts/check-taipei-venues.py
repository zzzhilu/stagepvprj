"""Local production browser acceptance. Run with a port, output folder and optional profiles.
STAGE_TEST_BROWSER=webkit uses Playwright WebKit. It is not a physical-device test.
STAGE_TEST_LIMITED_GL=1 exercises devices without renderable floating point textures.
"""
from pathlib import Path
import io
import os
import sys
from urllib.parse import urlsplit
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright, expect

port = int(sys.argv[1])
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
origin = f'http://127.0.0.1:{port}'
counts = {
    'dome': {'end':47632, 'standing':40172, 'near':43644, 'center':51348, 'theatre':44004},
    'arena': {'end':12295, 'center':12463},
}
profiles = {
    'desktop':(1440,900,False), 'phone':(390,844,True), 'tablet':(1024,768,True),
    'landscape':(844,390,True), 'narrow':(320,568,True), 'short':(568,320,True),
    'webgl':(1200,800,False)
}

def changed(a,b):
    return sum(ImageChops.difference(a,b).convert('L').histogram()[3:])

def test_profile(p,browser,profile):
    width,height,touch=profiles[profile]
    options={}
    if touch:
        device=p.devices['iPad Pro 11' if profile=='tablet' else 'iPhone 13']
        options={key:device[key] for key in ('is_mobile','has_touch','device_scale_factor','user_agent')}
    page=browser.new_page(viewport={'width':width,'height':height}, **options)
    limited=os.environ.get('STAGE_TEST_LIMITED_GL')=='1'
    if limited:
        page.add_init_script("""
            const allowed=n=>!/^EXT_(color_buffer_(half_)?float|float_blend)$/i.test(n);
            const p=WebGL2RenderingContext.prototype;
            const get=p.getExtension,list=p.getSupportedExtensions;
            p.getExtension=function(n){return allowed(n)?get.call(this,n):null};
            p.getSupportedExtensions=function(){return list.call(this)?.filter(allowed)??null};
        """)
    page.set_default_timeout(20000)
    errors=[]
    requests=[]
    page.on('console',lambda m: errors.append(m.text[:450]) if m.type=='error' else None)
    page.on('pageerror',lambda m: errors.append(str(m)[:450]))
    # User-provided test images become blob URLs. Count only HTTP transfers.
    page.on('request',lambda r:requests.append(urlsplit(r.url).path)
            if r.url.startswith(('http://','https://')) else None)
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith((origin+'/', 'blob:'+origin+'/')) else r.abort())
    def button(name):
        return page.get_by_role('button',name=name,exact=True)
    def tap(name):
        b=button(name)
        if touch: b.tap()
        else: b.click()
    def shot(tag):
        page.wait_for_timeout(490)
        raw=page.screenshot(path=out/(profile+'-'+tag+'.png'),scale='css')
        image=Image.open(io.BytesIO(raw)).convert('RGB')
        r=page.locator('canvas').first.bounding_box()
        w,h=r['width'],r['height']
        return image.crop((int(r['x']),int(r['y']+min(h*.32,130)),int(r['x']+w),int(r['y']+h-min(82,h*.27))))
    def check_controls():
        for label in ['正面','側看','台上','台板','桁架','全場','工作燈']:
            b=button(label).bounding_box()
            assert b and min(b['x'],b['y'])>=-1 and b['x']+b['width']<=width+1 and b['y']+b['height']<=height+1,(profile,label,b)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        for label in ['場館','舞台配置','場館材質']:
            node=page.get_by_label(label,exact=True)
            assert node.evaluate('e=>{let b=e.getBoundingClientRect();return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===e}'),(profile,label)
    force='&gpu=gl' if limited or profile in ('webgl','phone','short') else ''
    def check_spill(label):
        tap('台板')
        slider=page.get_by_role('slider')
        receiver=page.get_by_role('checkbox',name='道具受光')
        slider.fill('1.8')
        def sample(color):
            data=io.BytesIO()
            Image.new('RGB',(128,64),color).save(data,format='PNG')
            page.locator('input[type=file]').set_input_files({
                'name':color+'.png','mimeType':'image/png','buffer':data.getvalue()})
            page.get_by_text(color+'.png',exact=True).wait_for()
            return shot(label+'-'+color)
        red=sample('red')
        blue=sample('blue')
        r,g,b=ImageStat.Stat(red).mean
        assert r>b+1 and r>g+1,(label,'red spill',r,g,b)
        r,g,b=ImageStat.Stat(blue).mean
        assert b>r+1 and b>g+1,(label,'blue spill',r,g,b)
        receiver.uncheck()
        off=shot(label+'-prop-off')
        amount=changed(blue,off)/(off.width*off.height)
        assert 0.0002<amount<0.45,(label,'prop switch',amount)
        check_controls()
        receiver.check()
        tap('重設')
        slider.fill('0.3')
        print(profile,label,'prop pixels changed %',round(100*amount,3),flush=True)
    page.goto(origin+'/v2?venue=taipei-dome&view=overview'+force)
    page.add_style_tag(content='nextjs-portal{display:none!important}')
    tap('暫停')
    page.wait_for_timeout(550)
    backend=page.locator('header small').inner_text()
    if force: assert backend=='WebGL 2',backend
    expect(button('全場')).to_have_attribute('aria-pressed','true')
    venue=page.get_by_label('場館',exact=True)
    layout=page.get_by_label('舞台配置',exact=True)
    begin=len(requests)
    for site,cases in counts.items():
        venue.select_option('taipei-'+site)
        for key,total in cases.items():
            layout.select_option(key)
            label=site+'-'+key
            expect(layout).to_have_value(key)
            expect(page.locator('h1 + p')).to_contain_text(f'{total:,}')
            href=page.get_by_role('link',name='客戶視角',exact=False).get_attribute('href')
            assert href.endswith(f'venue=taipei-{site}&layout={key}')
            assert 'layout='+key in page.url
            check_controls()
            tap('全場')
            tap('工作燈')
            work=shot(label+'-overview')
            assert ImageStat.Stat(work.convert('L')).stddev[0]>4,(label,'uniform work view')
            tap('工作燈')
            if profile=='desktop' or key=='end':
                dark=shot(label+'-dark')
                assert changed(work,dark)>.16*work.width*work.height,(label,'no light change',errors)
                tap('正面')
                lit=shot(label+'-front')
                tap('熄屏')
                off=shot(label+'-off')
                assert changed(lit,off)>.002*lit.width*lit.height,(label,'no blackout',errors)
                tap('開屏')
            if profile=='desktop' or key=='end' or (key=='center' and profile=='tablet'):
                tap('台上')
                tap('工作燈')
                after=shot(label+'-audience')
                tap('桁架')
                shot(label+'-rig')
                tap('台上')
                again=shot(label+'-return')
                assert changed(after,again)<.01*after.width*after.height,(label,'stale instance transforms')
                tap('工作燈')
                tap('側看')
                shot(label+'-side')
            if key=='center' and profile in ('desktop','webgl','phone','narrow'):
                check_spill(label)
            assert not errors,(profile,label,errors[:3])
            print(profile,backend,label,total,flush=True)
    page.get_by_label('場館材質',exact=True).select_option('walnut')
    expect(layout).to_have_value('center')
    tap('全場')
    venue.select_option('tmc')
    expect(layout).to_have_count(0)
    expect(button('正面')).to_have_attribute('aria-pressed','true')
    expect(page.locator('h1 + p')).to_contain_text('3,858')
    if limited:
        lit=shot('tmc-on')
        tap('熄屏')
        off=shot('tmc-off')
        assert changed(lit,off)>.01*lit.width*lit.height,('tmc','no visible LED change',errors)
        tap('工作燈')
        work=shot('tmc-work')
        assert changed(work,off)>.05*work.width*work.height,('tmc','no work light',errors)
    else:
        page.wait_for_timeout(550)
    forbidden=[r for r in requests if r.lower().endswith(('.glb','.gltf','.dwg','.xlsx','.pdf','.obj','.fbx','.hdr','.exr'))]
    assert not forbidden,forbidden
    code=[r for r in requests[begin:] if r.lower().endswith(('.js','.css','.wasm'))]
    if not os.getenv('STAGE_TEST_DEV'):
        assert not code,code
        assert set(requests[begin:]).issubset({'/icon.svg','/apple-icon'}),requests[begin:]
    print(profile,'requests on switch',sorted(set(requests[begin:])),flush=True)
    assert not errors,errors
    page.close()

with sync_playwright() as p:
    webkit=os.environ.get('STAGE_TEST_BROWSER')=='webkit'
    browser=p.webkit.launch(headless=True) if webkit else p.chromium.launch(
        channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
    for profile in sys.argv[3:] or profiles:
        test_profile(p,browser,profile)
    browser.close()
