"""Local /simulation smoke test. Uses a disposable Chrome profile and synthetic LED data."""
import base64
import io
import json
import struct
import sys
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

port = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
origin = f'http://127.0.0.1:{port}'
points = [-8,-3,0, 8,-3,0, 8,3,0, -8,-3,0, 8,3,0, -8,3,0]
uv = [0,0,1,0,1,1,0,0,1,1,0,1]
data = struct.pack('<48f', *points, *uv, *([0,0,1]*6))
uri = 'data:application/octet-stream;base64,' + base64.b64encode(data).decode()
model = dict(asset=dict(version='2.0'),scene=0,scenes=[dict(nodes=[0])],
    nodes=[dict(mesh=0,name='Panel')],meshes=[dict(primitives=[
        dict(attributes=dict(POSITION=0,TEXCOORD_0=1,NORMAL=2))])],
    buffers=[dict(uri=uri,byteLength=len(data))],
    bufferViews=[dict(buffer=0,byteOffset=o,byteLength=l) for o,l in [(0,72),(72,48),(120,72)]],
    accessors=[dict(bufferView=0,componentType=5126,count=6,type='VEC3',min=[-8,-3,0],max=[8,3,0]),
        dict(bufferView=1,componentType=5126,count=6,type='VEC2'),
        dict(bufferView=2,componentType=5126,count=6,type='VEC3')])
img = Image.new('RGB',(128,64),'red')
img.paste('blue',(64,0,128,64))
pixels=io.BytesIO()
img.save(pixels,format='PNG')

def item(key,path,kind,mat,pos,scale=(1,1,1)):
    return dict(id=key,type=kind,model_path=path,material_id=mat,
                instances=[dict(pos=pos,rot=[0,0,0],scale=scale)])

with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
    samples=[]
    for variant in ['classic','graphite','lit','tmc-original','tmc-rig','tmc-work','tmc-zero']:
        page=browser.new_page(viewport={'width':900,'height':600})
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.on('console',lambda msg: errors.append(msg.text) if msg.type=='error' else None)
        stage=[item('venue','__proc__:tour-hall','venues','matteGray',[0,0,0]),
               item('box','__box__','prop','matteGray',[3,2,-3],[2,2,2]),
               item('led','/fixture.gltf','static_LED','emissive',[0,4.1,-8])]
        if variant!='classic':stage[0]['venueFinish']='graphite'
        if variant=='lit':
            stage[0]['receiveLed']=stage[1]['receiveLed']=True
        state=dict(stageObjects=stage,contentTextures=[dict(id='test',type='image',
            file_path='/fixture.png',name='split')],activeContentId='test')
        if variant.startswith('tmc-'):
            stage=[item('venue','__proc__:tmc','venues','matteGray',[0,0,0])]
            stage[0].update(venueFinish='pearl', receiveLed=True)
            if variant!='tmc-original':
                stage[0].update(venueOverhead=True,venuePA=True)
            state=dict(stageObjects=stage,activeViewId='rig',views=[dict(id='rig', name='rig',
                camera=dict(position=[0,2.2,-3.8],target=[0,23.75,-15.5],fov=58))])
            if variant=='tmc-work':
                state.update(ambientIntensity=2.55,directionalIntensity=3.2,envIntensity=1)
            if variant=='tmc-zero':
                state.update(ambientIntensity=0,directionalIntensity=0,envIntensity=0)
        page.add_init_script("localStorage.setItem('stage-preview-storage', JSON.stringify("+
            json.dumps(dict(version=0,state=state))+"));")
        def intercept(route):
            url=route.request.url
            if url==origin+'/fixture.gltf':route.fulfill(json=model)
            elif url==origin+'/fixture.png':route.fulfill(body=pixels.getvalue(),content_type='image/png')
            elif url.startswith(origin+'/'):route.continue_()
            else:route.abort()
        page.route('**/*',intercept)
        page.goto(origin+'/simulation')
        page.locator('canvas').first.wait_for(timeout=15000)
        page.wait_for_timeout(3500)
        shot=page.screenshot()
        samples.append(Image.open(io.BytesIO(shot)).convert('RGB'))
        if len(sys.argv)>2:samples[-1].save(sys.argv[2]+variant+'.png')
        print('style', variant, 'errors',errors[:3])
        assert not errors
        page.close()
    assert ImageChops.difference(*samples[:2]).getbbox()
    diff=ImageChops.difference(*samples[1:3]).crop((150,230,750,455))
    changed=sum(diff.convert('L').histogram()[9:])
    print('Changed stage pixels:',changed)
    assert changed>1000
    original,rig,work,zero=[im.crop((165,155,735,413)).convert('L') for im in samples[3:]]
    assert sum(ImageChops.difference(original,rig).histogram()[6:]) > 1000
    brightness=[ImageStat.Stat(im).mean[0] for im in (zero,rig,work)]
    print('Editor TMC mean Y (zero, concert, work):',brightness)
    assert brightness[0] < 0.2 and brightness[0] < brightness[1] < 10 < brightness[2]
    browser.close()
