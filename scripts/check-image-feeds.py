"""Exercise the real, offline two-panel GIF/PNG path and a two-sided scrim."""
import io
import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright

port = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path('image-results')
out.mkdir(parents=True, exist_ok=True)
origin = f'http://127.0.0.1:{port}'


def media(animated):
    frames = []
    for color in ['red', 'lime', 'red']:
        frame = Image.new('RGB', (384, 192), 'blue')
        frame.paste(color, (0, 0, 192, 192))
        frames.append(frame)
    stream = io.BytesIO()
    if animated:
        frames[0].save(stream, format='GIF', save_all=True, append_images=frames[1:],
                       duration=380, disposal=[1, 3, 1], loop=0, optimize=True)
    else:
        frames[0].save(stream, format='PNG')
    return stream.getvalue()


def model(key, x):
    return dict(id=key, type='moving_LED', model_path='/stage-demo/tile.gltf',
                material_id='emissive', instances=[dict(pos=[x, 4, -10], rot=[0, 0, 0], scale=[8, 8, 1])])


def test(browser, mode):
    animated = mode in ('auto', 'fallback')
    fixture = '/fixture.' + ('gif' if animated else 'png')
    content = media(animated)
    state = dict(
        stageObjects=[model('left', -4), model('right', 4)],
        contentTextures=[dict(id='asset', name='fixture', type='gif' if animated else 'image', file_path=fixture)],
        activeContentId='asset',
        views=[dict(id='front', name='front', order=0, camera=dict(position=[0, 4, 10], target=[0, 4, -10], fov=44))],
        activeViewId='front',
        ledLayouts=[dict(id='uv', name='crop', canvasWidth=384, canvasHeight=192, rects=[
            dict(objectId=k, x=i*192, y=0, w=192, h=192, enabled=True) for i, k in enumerate(['left', 'right'])])],
        activeLedLayoutId='uv', videoPlaying=False)
    if mode.startswith('scrim'):
        state['stageObjects'].append(dict(id='scrim', type='prop', model_path='__projection_screen__',
            material_id='projection_screen', curvature=0.02, instances=[dict(pos=[0, 8, -8],
            rot=[0, 3.141592653589793 if mode.endswith('back') else 0, 0], scale=[10, 8, 1])]))
    errors, loads = [], []

    def local(route):
        url = route.request.url
        if url == origin + fixture:
            loads.append(url)
            route.fulfill(content_type='image/gif' if animated else 'image/png', body=content)
        elif url.startswith(origin + '/'):
            route.continue_()
        else:
            route.abort()

    page = browser.new_page(viewport={'width': 1200, 'height': 720})
    page.on('pageerror', lambda e: errors.append(str(e)[:500]))
    page.on('console', lambda m: errors.append(m.text[:500]) if m.type == 'error' or
            ('GIF' in m.text and m.type == 'warning') or 'INVALID_' in m.text else None)
    page.route('**/*', local)
    page.add_init_script("localStorage.setItem('stage-preview-storage',JSON.stringify(" +
                         json.dumps(dict(version=0, state=state)) + "));")
    if mode == 'fallback':
        page.add_init_script("Object.defineProperty(window,'ImageDecoder',{value:undefined});")
    page.add_init_script("""
        window.decoderCount = 0;
        if (window.ImageDecoder) {
            window.ImageDecoder = class extends window.ImageDecoder {
                constructor(...args) { super(...args); window.decoderCount++; }
            }
        }
    """)
    page.goto(origin + '/simulation', wait_until='domcontentloaded', timeout=60000)
    page.add_style_tag(content='nextjs-portal{display:none!important}')
    page.locator('canvas[data-engine]').first.wait_for(timeout=30000)
    page.wait_for_timeout(1500)
    results = []
    for i in range(40):
        screen = page.screenshot()
        img = Image.open(io.BytesIO(screen)).convert('RGB')
        left, right = [tuple(int(c) for c in ImageStat.Stat(img.crop((x, 300, x+20, 335))).mean)
                       for x in (445, 732)]
        outer = [tuple(int(c) for c in ImageStat.Stat(img.crop((x, 300, x+20, 335))).mean)
                 for x in (280, 890)]
        if i == 0:
            (out / (mode + '.png')).write_bytes(screen)
        if mode.startswith('scrim'):
            # Both sides of the scrim must transmit the matching LED while adding visible grain.
            if (outer[0][0] > 250 and outer[1][2] > 250 and
                    100 < left[0] < outer[0][0] - 5 and 100 < right[2] < outer[1][2] - 5 and
                    0 < left[1] < 35 and 0 < right[1] < 35):
                results.append('transmitted')
                (out / (mode + '.png')).write_bytes(screen)
                break
        elif outer[0][0]+outer[0][1] > 250 and outer[1][2] > 250 and right[2] > 185 and right[0] < 35 and right[1] < 35:
            color = 'red' if left[0] > 185 and left[1] < 35 else 'green' if left[1] > 185 and left[0] < 35 else ''
            if color and (not results or color != results[-1]):
                results.append(color)
                (out / (mode + '-' + color + '.png')).write_bytes(screen)
            if (animated and len(results) >= 3) or (not animated and results == ['red']):
                break
        if errors:
            break
        page.wait_for_timeout(90)
    decoders = page.evaluate('window.decoderCount')
    has_native = page.evaluate("typeof window.ImageDecoder !== 'undefined'")
    print(mode, results, 'requests', len(loads), 'decoders', decoders, left, right, outer, errors[:3], flush=True)
    page.close()
    assert not errors and len(loads) == 1
    assert decoders == int(animated and has_native)
    if animated:
        assert len(results) >= 3 and set(results) == {'red', 'green'}
    elif mode.startswith('scrim'):
        assert results == ['transmitted']
    else:
        assert results == ['red']


with sync_playwright() as p:
    wk = os.environ.get('STAGE_TEST_BROWSER') == 'webkit'
    browser = p.webkit.launch(headless=True) if wk else p.chromium.launch(
        channel='chrome', headless=True, args=['--enable-unsafe-swiftshader'])
    for mode in sys.argv[3:] or ['auto', 'fallback', 'png', 'scrim-front', 'scrim-back']:
        test(browser, mode)
    browser.close()
