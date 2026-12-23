"""Local edge-detail, colour direction, video and idle tests. Requires Pillow, PyAV and Playwright."""
import io
import os
import sys
from pathlib import Path
import av
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

origin = 'http://127.0.0.1:' + (sys.argv[1] if len(sys.argv)>1 else '3000')
folder = Path(sys.argv[2]) if len(sys.argv)>2 else None
if folder: folder.mkdir(parents=True,exist_ok=True)

def image(edge):
    im = Image.new('RGB',(256,128),'black')
    if edge:
        im.paste('red',(0,0,128,16))
        im.paste('blue',(128,0,256,16))
    data = io.BytesIO()
    im.save(data, format='PNG')
    return dict(name='edge.png' if edge else 'black.png',mimeType='image/png',buffer=data.getvalue())

def movie(gray=False):
    data = io.BytesIO()
    with av.open(data,mode='w',format='mp4') as out:
        stream = out.add_stream('libx264',rate=12)
        stream.width, stream.height = 256,128
        stream.pix_fmt = 'yuv420p'
        for i in range(48):
            color = '#7c7c7c' if gray else ('#08ff01' if i < 12 else '#1007ff')
            frame = av.VideoFrame.from_image(Image.new('RGB',(256,128),color))
            for packet in stream.encode(frame): out.mux(packet)
        for packet in stream.encode(): out.mux(packet)
    return dict(name='gray.mp4' if gray else 'pulse.mp4',mimeType='video/mp4',buffer=data.getvalue())

def can_decode(page, payload):
    # Some Playwright ports advertise H.264 even without a media backend.
    # Verify a plain video element using the very same file, outside StagePV.
    import base64
    return page.evaluate("""async base64 => {
        const video = document.createElement('video');
        const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], {type:'video/mp4'}));
        video.muted=true; video.playsInline=true; video.src=url;
        try { await video.play(); return true; }
        catch(e) { if (e.name !== 'NotSupportedError') throw e; return false; }
        finally { video.pause(); URL.revokeObjectURL(url); }
    }""", base64.b64encode(payload['buffer']).decode('ascii'))

def mean(im,rect):
    return [round(n,2) for n in ImageStat.Stat(im.crop(tuple(int(n*(im.width if i%2==0 else im.height))
        for i,n in enumerate(rect)))).mean]

with sync_playwright() as p:
    webkit = os.environ.get('STAGE_TEST_BROWSER') == 'webkit'
    browser = p.webkit.launch() if webkit else p.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
    for suffix in (['?gpu=gl'] if webkit else ['', '?gpu=gl']):
        page = browser.new_page(viewport={'width':1200,'height':850})
        page.set_default_timeout(15000)
        errors = []
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith((origin+'/','blob:'+origin+'/')) else r.abort())
        page.goto(origin+'/v2'+suffix)
        def btn(name): return page.get_by_role('button',name=name,exact=True)
        btn('暫停').click()
        backend = page.locator('header small').inner_text()
        if suffix: assert backend=='WebGL 2'
        page.wait_for_timeout(800)
        def load(payload):
            page.locator('input[type=file]').set_input_files(payload)
            page.get_by_text(payload['name'],exact=True).wait_for()
        def shot(label):
            page.wait_for_timeout(420)
            im=Image.open(io.BytesIO(page.locator('canvas').first.screenshot())).convert('RGB')
            if folder: im.save(folder/(backend.replace(' ','')+'-'+label+'.png'))
            return im
        load(image(False))
        black=shot('black')
        load(image(True))
        edge=shot('edge')
        diff=ImageChops.difference(black,edge)
        left,right=mean(diff,(.06,.38,.13,.55)),mean(diff,(.87,.38,.94,.55))
        print(backend,'top stripe spill L/R',left,right,'errors',errors[:1],flush=True)
        assert left[0]>left[2]+2 and right[2]>right[0]+2
        assert not errors
        pulse=movie()
        if can_decode(page,pulse):
            load(movie(True))
            gray=shot('gray')
            y=mean(gray,(.43,.44,.57,.6))
            print(backend,'gray card',y,flush=True)
            assert all(119<=n<=129 for n in y)
            load(pulse)
            green=shot('paused')
            btn('播放').click()
            page.wait_for_timeout(1000)
            btn('暫停').click()
            blue=shot('current')
            screen=(.43,.44,.57,.6)
            wall=(.06,.38,.13,.55)
            a,b,c,d=mean(green,screen),mean(blue,screen),mean(green,wall),mean(blue,wall)
            print(backend,'video screen',a,b,'wall',c,d,'errors',errors[:2],flush=True)
            assert a[1]>210 and b[2]>210 and c[1]>c[2]+5 and d[2]>d[1]+5
            btn('熄屏').click()
            hidden=shot('hidden')
            assert max(mean(hidden,screen))<1
            btn('開屏').click()
            restored=shot('restored')
            assert mean(restored,screen)==b
            load(image(True))
            after=shot('post-video')
            assert mean(after,wall)==mean(edge,wall)
        else:
            assert webkit, 'Expected H.264 support on local Chrome'
            page.locator('input[type=file]').set_input_files(pulse)
            page.get_by_text('無法播放此檔案',exact=False).wait_for()
            page.get_by_text('edge.png',exact=True).wait_for()
            btn('關閉').click()
            retained=shot('retained')
            assert mean(retained,(.43,.28,.57,.34)) == mean(edge,(.43,.28,.57,.34))
            print('Native video decoder unavailable. Verified error and previous image retained.',flush=True)
        btn('重設').click()
        reset=shot('reset')
        assert max(mean(reset,(.43,.44,.57,.6)))>80
        assert not errors,errors[:2]
        page.close()
    browser.close()
