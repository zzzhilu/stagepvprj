"""Compare actual local production requests, not the source file sizes.
Run against next start. All browsers use fresh contexts and loopback only.
"""
import gzip
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

port = int(sys.argv[1])
report = Path(sys.argv[2])
origin = f'http://127.0.0.1:{port}'
targets = sys.argv[3:] or ['v2?venue=tmc', 'v2?venue=taipei-dome', 'v2?venue=taipei-arena',
                            'v2/client?venue=tmc', 'v2/client?venue=taipei-dome']
records = {}
with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True, args=['--enable-unsafe-swiftshader'])
    for path in targets:
        page = browser.new_page(viewport={'width':1280,'height':820})
        page.route('**/*', lambda r: r.continue_() if r.request.url.startswith((origin+'/', 'blob:'+origin+'/')) else r.abort())
        replies = []
        network = []
        page.on('request', lambda r: network.append(r.url)
                if r.url.startswith(('https://','http://')) else None)
        page.on('response', lambda r: replies.append(r) if r.status == 200 else None)
        page.goto(origin+'/'+path)
        page.wait_for_selector('canvas', timeout=30000)
        if 'client' not in path and 'plot' not in path:
            page.get_by_role('button', name='暫停', exact=True).click()
        if 'plot' in path:
            for name in ['管弦','樂器','器材','台板','人物','俯視','正面']:
                page.get_by_role('button', name=name, exact=True).first.click()
        page.wait_for_timeout(2400)
        for url in network:
            u = urlsplit(url)
            if u.path == '/stage-demo/tile.gltf' and 'client' in path:
                continue
            if u.path.lower().endswith(('.dwg','.pdf','.xlsx','.glb','.gltf','.obj','.fbx','.hdr','.exr','.wasm')):
                raise AssertionError(u.path)
        sizes = []
        for r in replies:
            u = urlsplit(r.url)
            if u.netloc != urlsplit(origin).netloc:
                continue
            # Count only scripts and styles in the comparison. Data URI,
            # fonts, demo media and initial HTML are listed separately.
            body = r.body()
            sizes.append([u.path, len(body), len(gzip.compress(body, compresslevel=9, mtime=0)),
                          r.request.sizes()['responseBodySize'], r.headers.get('content-encoding','')])
        code = [v for v in sizes if v[0].endswith(('.js','.css'))]
        assert len(code)>2
        results = {'codeRequests':len(code),'codeRaw':sum(v[1] for v in code),
                   'codeGzip9':sum(v[2] for v in code),'codeReceived':sum(v[3] for v in code),
                   'bodiesReceived':sum(v[3] for v in sizes)}
        print(path, results, flush=True)
        records[path] = {**results,'assets':sizes}
        page.close()
    browser.close()
report.parent.mkdir(exist_ok=True,parents=True)
report.write_text(json.dumps(records, indent=2), encoding='utf8')
