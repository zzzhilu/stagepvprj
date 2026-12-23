"""Local Chrome regression for house lights, TMC, mobile controls and LED blackout."""
import io
import os
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

port = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
out = Path(sys.argv[2]) if len(sys.argv) > 2 else None
if out:
    out.mkdir(parents=True, exist_ok=True)
origin = f'http://127.0.0.1:{port}'
cases = [
    ('desktop', 1440, 920, False, ''),
    ('webgl', 1160, 820, False, '&gpu=gl'),
    ('phone', 390, 844, True, '&gpu=gl'),
    ('tablet', 1024, 768, True, ''),
    ('landscape', 844, 390, True, '&gpu=gl'),
    ('small', 320, 568, True, '&gpu=gl'),
    ('short', 568, 320, True, '&gpu=gl'),
    ('compact', 375, 497, True, '&gpu=gl'),
    ('narrow', 915, 745, False, '&gpu=gl'),
]

def luminance(image):
    return round(ImageStat.Stat(image.convert('L')).mean[0], 2)

def changed(a, b, threshold=3):
    return sum(ImageChops.difference(a, b).convert('L').histogram()[threshold:])

with sync_playwright() as p:
    webkit = os.environ.get('STAGE_TEST_BROWSER') == 'webkit'
    browser = p.webkit.launch(headless=True) if webkit else p.chromium.launch(
        channel='chrome', headless=True, args=['--enable-unsafe-swiftshader'])
    for name, width, height, mobile, query in cases:
        if len(sys.argv) > 3 and name not in sys.argv[3:]:
            continue
        options = {}
        if mobile:
            profile = p.devices['iPad Pro 11' if name == 'tablet' else 'iPhone 13']
            options = {key:profile[key] for key in ('device_scale_factor','user_agent','is_mobile','has_touch')}
        page = browser.new_page(viewport={'width':width, 'height':height}, **options)
        page.set_default_timeout(20000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('requestfailed',lambda r: print('failed request',r.url[:120],r.failure,flush=True))
        page.route('**/*',lambda route: route.continue_() if route.request.url.startswith((origin+'/', 'blob:'+origin+'/')) else route.abort())
        page.goto(origin+'/v2?venue=tmc&view=rig'+query)
        def button(label):
            return page.get_by_role('button',name=label,exact=True)
        try:
            button('暫停').click()
        except Exception:
            print('startup',page.locator('body').inner_text()[:280],errors[:3],flush=True)
            raise
        page.wait_for_timeout(1300)
        backend = page.locator('header small').inner_text()
        if query: assert backend == 'WebGL 2'
        assert button('桁架').get_attribute('aria-pressed') == 'true'
        assert page.get_by_label('場館', exact=True).input_value() == 'tmc'
        assert page.locator('input[type=range]').input_value() == '0.3'
        def shot(tag):
            page.wait_for_timeout(350)
            rect = page.locator('canvas').first.bounding_box()
            image = Image.open(io.BytesIO(page.screenshot(scale='css'))).convert('RGB')
            if out:
                image.save(out / f'{name}-{tag}.png')
            x,y,w,h = [rect[k] for k in ('x','y','width','height')]
            # Ignore the top HUD and the preset buttons.
            return image.crop((int(x), int(y+min(94,h*.27)), int(x+w), int(y+h-min(85,h*.27))))
        rig = shot('rig')
        button('工作燈').click()
        lit = shot('rig-work')
        button('正面').click()
        shot('work')
        button('工作燈').click()
        front = shot('show')
        button('熄屏').click()
        dark = shot('off')
        button('開屏').click()
        resumed = shot('resumed')
        button('側看').click()
        shot('side')
        button('台上').click()
        shot('seats')
        button('台板').click()
        shot('deck')
        buf = io.BytesIO()
        Image.new('RGB',(64,32),'black').save(buf, format='PNG')
        page.locator('input[type=file]').set_input_files({'name':'black.png','mimeType':'image/png','buffer':buf.getvalue()})
        button('正面').click()
        black = shot('black')
        print(name,backend,'mean Y rig/work/show/off',list(map(luminance,[rig,lit,front,dark])),
              'on/off pixels',changed(front,dark),'black delta',changed(black,dark),
              'restore delta',changed(resumed,front),'errors',errors[:1],flush=True)
        assert not errors
        assert 0.1 < luminance(rig) < luminance(lit) and luminance(dark) < 10
        assert changed(front,dark) > front.width * front.height * .04
        assert changed(resumed,front) == 0 and changed(black,dark) == 0
        # Verify that every camera and media control fits, even with a filename.
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.locator('canvas').first.bounding_box()['width'] >= min(width,310)
        assert page.evaluate("""() => {
            const controls = [...document.querySelectorAll('fieldset button, fieldset select, fieldset label:has(input[type=file]), fieldset input[type=range]')];
            return controls.every((a,i) => controls.slice(i+1).every(b => {
                const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
                return x.bottom <= y.top+.5 || y.bottom <= x.top+.5 || x.right <= y.left+.5 || y.right <= x.left+.5;
            }));
        }""")
        for control in ['正面','台板','桁架','播放','熄屏','重設','工作燈']:
            box = button(control).bounding_box()
            assert box['x'] >= -0.5 and box['x']+box['width'] <= width+.5, (control,box)
            button(control).click(trial=True)
        page.close()
    browser.close()
