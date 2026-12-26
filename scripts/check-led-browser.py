"""Run from project root with Python Playwright and local Chrome. No network or account."""
import os
import pathlib
import subprocess
from playwright.sync_api import sync_playwright

root = pathlib.Path.cwd()
files = {}
for name in ('led-field', 'shader-patch', 'planar-reflection'):
    files['/' + name] = subprocess.check_output([
        'node', '-e', """const ts=require('typescript');
        process.stdout.write(ts.transpileModule(require('fs').readFileSync(process.argv[1],'utf8'),
          {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText)""",
        str(root / 'src/lib' / (name + '.ts'))
    ])
for name in ('three.module.js', 'three.core.js'):
    files['/' + name] = (root / 'node_modules/three/build' / name).read_bytes()

def route(request):
    key = request.request.url.split('test.invalid')[-1]
    if key == '/':
        request.fulfill(content_type='text/html', body='<script type="importmap">{"imports":{"three":"/three.module.js"}}</script>')
    elif key in files:
        request.fulfill(content_type='application/javascript', body=files[key])
    else:
        request.abort()

with sync_playwright() as p:
    browser = p.webkit.launch(headless=True) if os.environ.get('STAGE_TEST_BROWSER')=='webkit' else p.chromium.launch(
        channel='chrome', headless=True, args=['--enable-unsafe-swiftshader'])
    page = browser.new_page()
    page.route('**/*', route)
    page.on('console', lambda msg: print(msg.text[:1500]) if msg.type == 'error' else None)
    page.goto('https://test.invalid/')
    result = page.evaluate("""async () => {
        const T = await import('three');
        const {LedField} = await import('/led-field');
        const {setPlanarReflection} = await import('/planar-reflection');
        const gl = new T.WebGLRenderer();
        gl.setSize(128,64);
        const field = new LedField();
        const src = new T.DataTexture(new Uint8Array([255,0,0,255,0,0,255,255]),2,1);
        src.needsUpdate=true;
        const group = new T.Group();
        group.position.z=1;
        const bounds=new T.Box3(new T.Vector3(-4,-2,0),new T.Vector3(4,2,0));
        field.sources.add({map:src,group,bounds});
        const mat=new T.MeshPhysicalMaterial();
        setPlanarReflection(mat,true);
        let release=field.bind(mat);
        const scene=new T.Scene();
        scene.add(new T.Mesh(new T.PlaneGeometry(8,4),mat));
        const cam=new T.OrthographicCamera(-4,4,2,-2,.1,10);
        cam.position.z=4;
        const target=new T.WebGLRenderTarget(128,64);
        gl.setRenderTarget(target);
        function sample(power) {
            field.update(gl,power);
            if(gl.getRenderTarget()!==target || !gl.autoClear) throw Error('renderer state');
            gl.render(scene,cam);
            return [24,104].map(x=>{
                const px=new Uint8Array(4);
                gl.readRenderTargetPixels(target,x,32,1,1,px);
                return Array.from(px).slice(0,3);
            });
        }
        let passes=0;
        const render=gl.render.bind(gl);
        gl.render=(what,camera)=>{ if(what!==scene) passes++; return render(what,camera); };
        const on=sample(1),off=sample(0);
        const lowPower=sample(.08);
        release();
        release=field.bind(mat,.25);
        const lowResponse=sample(.32);
        if(JSON.stringify(lowPower)!==JSON.stringify(lowResponse)) throw Error('receiver gain mismatch');
        if(!lowResponse[0][0] || lowResponse[0][0]>=on[0][0]) throw Error('gain has no effect');
        release();
        release=field.bind(mat);
        if(JSON.stringify(on)!==JSON.stringify(sample(1))) throw Error('gain reset failed');
        // The ninth pixel should match the former per-fragment bilinear
        // quarter/three-quarter average, to within target quantisation.
        const row = new Uint8Array(9*4);
        gl.readRenderTargetPixels(field.target,0,0,9,1,row);
        for(let c=0;c<3;c++) {
            const actual=row[32+c];
            const prior=(row[4+c]+row[8+c]+row[20+c]+row[24+c])/4;
            if(Math.abs(actual-prior)>1) throw Error('cached wide colour '+actual+' != '+prior);
        }
        for(let i=0; i<60; i++) {group.position.x=i*.01;field.update(gl,1);}
        if(passes!==1) throw Error('still LED sampled '+passes+' times');
        group.position.x=0;
        src.offset.x=.5;src.repeat.x=.5;
        const crop=sample(1);
        if(passes!==2) throw Error('UV change ignored');
        src.image.data.set([0,255,0,255],4);
        src.needsUpdate=true;
        const newFrame=sample(1);
        if(passes!==3 || newFrame.some(px=>px[1]<=px[2])) throw Error('stale frame');
        group.visible=false;
        const hidden=sample(1);
        group.visible=true;
        field.sources.clear();
        const panel = (red,green,blue) => {
            const map = new T.DataTexture(new Uint8Array([red,green,blue,255]),1,1);
            map.needsUpdate=true;
            const group = new T.Group();
            group.position.z=1;
            field.sources.add({map,group,bounds});
            return group;
        };
        for (let i=0;i<4;i++) panel(0,0,0);
        const fifth = panel(0,0,255);
        const last = panel(255,0,0);
        const fifthOnly=sample(1);
        if(passes!==8) throw Error('expected five new rows, got '+(passes-3));
        fifth.visible=false;
        const replacement=sample(1);
        if(passes!==9) throw Error('only the replaced row should change');
        fifth.visible=true;
        last.scale.set(3,3,1);
        const big=sample(1);
        if(big.some(p=>p[0]<=p[2])) throw Error('last large wall lost behind early strips');
        last.visible=false;
        const small=sample(1);
        if(small.some(p=>p[2]<=p[0])) throw Error('hidden wall still contributing');
        release();
        return {on,off,crop,hidden,newFrame,passes,fifthOnly,replacement,disabled:sample(1)};
    }""")
    print(result)
    a,b = result['on']
    assert a[0] > a[2] and b[2] > b[0]
    assert all(rgb[2] > rgb[0] for rgb in result['crop'])
    assert all(rgb[2]>25 and rgb[0]==0 for rgb in result['fifthOnly'])
    assert all(rgb[0]>25 and rgb[2]==0 for rgb in result['replacement'])
    for k in ['off','hidden','disabled']:
        assert result[k] == [[0,0,0],[0,0,0]]
    browser.close()
