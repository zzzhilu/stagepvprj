"""One-off Apple Safari acceptance test for public StagePV examples only.

Run on macOS with Remote Automation enabled. No accounts, credentials, project
documents, cookies from a normal browsing session or captured images are used.
The stdout report only contains numeric measurements and test outcomes.
"""
import argparse
import base64
import json
import socket
import subprocess
import struct
import tempfile
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request

HOST = 'https://stagepv.toolbox.zzzhi.art'
# Use an independent 2D sample of the WebGL backbuffer (preserved by StagePV).
# A canvas element alone doesn't prove that a real frame made it to the GPU.
SAMPLE = """
const canvas = document.querySelector('canvas[data-engine]');
const test = document.createElement('canvas');
const info = {
    page: location.pathname, ready: document.readyState,
    css: [innerWidth, innerHeight], scale: devicePixelRatio,
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    error: !!document.querySelector('[role=alert]') ||
        /Something went wrong|Application error/.test(document.body.innerText),
    cues: document.querySelectorAll('button[title^="Cue "]').length,
    rig: !!document.querySelector('[title*="機關面板"]'),
    design: !!document.querySelector('input[aria-label="匯入 AI 草稿"]'),
    controls: document.querySelectorAll('button').length,
    canvas: !!canvas
};
if (!canvas) {
    return info;
}
const gl = canvas.getContext('webgl2');
info.webgl = !!gl && !gl.isContextLost();
if (!info.webgl) return info;
info.preserved = !!gl?.getContextAttributes()?.preserveDrawingBuffer;
info.buffer = [canvas.width,canvas.height];
const rect=canvas.getBoundingClientRect();
info.viewport=[rect.left/innerWidth,rect.top/innerHeight,rect.width/innerWidth,rect.height/innerHeight];
test.width=64; test.height=40;
const ctx = test.getContext('2d');
try {
    ctx.drawImage(canvas,0,0,64,40);
    const a=ctx.getImageData(0,0,64,40).data;
    let lit=0, max=0, sum=0;
    for (let i=0; i<a.length; i+=4) {
        const v=Math.max(a[i],a[i+1],a[i+2]);
        sum+=v;max=Math.max(max,v);if(v>12)lit++;
    }
    info.bright=lit;
    info.peak=max;
    info.total=sum;
} catch(err) {
    info.readError=err.name;
    try {
        const row=new Uint8Array(gl.drawingBufferWidth*4);
        let lit=0,max=0,sum=0;
        for(let j=0;j<40;j++){
            gl.readPixels(0,Math.floor(gl.drawingBufferHeight*(j+.5)/40),gl.drawingBufferWidth,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
            for(let i=0;i<64;i++){
                const k=4*Math.floor(gl.drawingBufferWidth*(i+.5)/64);
                const v=Math.max(row[k],row[k+1],row[k+2]);
                sum+=v;max=Math.max(max,v);if (v>12)lit++;
            }
        }
        info.bright=lit;info.peak=max;info.total=sum;
    }catch(ignored) {}
}
return info;
"""

def trace(label, data):
    print(label, json.dumps(data, ensure_ascii=True), flush=True)

class WebDriver:
    def __init__(self, platform, device_id):
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            port=s.getsockname()[1]
        self.base='http://localhost:' + str(port)
        self.process=subprocess.Popen(['/usr/bin/safaridriver','-p',str(port)])
        self.session=None
        try:
            started=time.monotonic()
            while time.monotonic()-started<100:
                if self.process.poll() is not None:
                    raise RuntimeError('SafariDriver exited before startup, status '+str(self.process.returncode))
                try:
                    with socket.create_connection(('localhost',port), timeout=1):
                        pass
                    break
                except OSError:
                    time.sleep(.5)
            else:
                raise RuntimeError('SafariDriver did not start within 100 seconds')
            trace('Driver ready in seconds',round(time.monotonic()-started,1))
            caps={'browserName':'Safari','platformName':'macOS' if platform=='mac' else 'iOS'}
            if platform != 'mac':
                caps.update({'safari:useSimulator': True,'safari:deviceType': platform})
                if device_id:
                    caps['safari:deviceUDID']=device_id
            session=self.call('/session',{'capabilities':{'alwaysMatch':caps}},timeout=120)
            self.session='/session/'+session['sessionId']
            keys=['browserName','browserVersion','platformName','safari:platformVersion','safari:deviceName','safari:useSimulator']
            trace('Apple Safari', {x:session['capabilities'].get(x) for x in keys})
            self.call('/timeouts',{'pageLoad':80000,'script':25000})
        except Exception:
            self.close()
            raise

    def call(self, path, data=None, method=None, timeout=90):
        target=self.base+(self.session or '')+path
        req=urllib.request.Request(target, data=None if data is None else json.dumps(data).encode(),
                                   headers={'Content-Type':'application/json'}, method=method)
        try:
            with urllib.request.urlopen(req,timeout=timeout) as res:
                body=res.read()
                return json.loads(body)['value'] if body else None
        except urllib.error.HTTPError as exc:
            data=json.loads(exc.read()).get('value',{})
            raise RuntimeError((data.get('error','driver')+' '+data.get('message',''))[:380]) from None

    def js(self, code):
        return self.call('/execute/sync',{'script':code,'args':[]})

    def close(self):
        if self.session:
            try:
                self.call('',method='DELETE',timeout=8)
            except Exception:
                pass
        if self.process.poll() is None:
            self.process.terminate()
            self.process.wait(timeout=10)

def simulator(device):
    # Boot a supported simulator already bundled with this Xcode installation.
    listing=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','available','-j']))['devices']
    options=[(runtime, row) for runtime,devices in listing.items() if '.iOS-' in runtime
             for row in devices if row.get('isAvailable') and row['name'].startswith(device)]
    if not options:
        raise RuntimeError('No compatible iOS Simulator runtime installed')
    runtime,row=max(options,key=lambda v:(v[0],v[1]['name'].startswith(('iPhone 16','iPad Pro','iPhone 17'))))
    trace('Simulator', [runtime.rsplit('.',1)[-1],row['name']])
    if row['state']!='Booted':
        subprocess.run(['xcrun','simctl','bootstatus',row['udid'],'-b'],check=True,timeout=260,
                       stdout=subprocess.DEVNULL)
    trace('Simulator booted',row['name'])
    return row['udid']

def simulator_visual(device_id, draft):
    """Fallback for hosts where the iOS WebDriver socket is unavailable.

    The demo LED has a cyan left half and orange right half against a dark
    stage. Verify both spatial signatures in two frames. A visual-only result
    is reported separately and never counts as an interactive test pass.
    """
    with tempfile.TemporaryDirectory() as temp:
        image=Path(temp)/'scene.png'
        bmp=Path(temp)/'scene.bmp'
        for route in ['/v2/client']+(['/v2/design'] if draft else []):
            subprocess.run(['xcrun','simctl','openurl',device_id,HOST+route],check=True,timeout=50)
            results=[]
            for delay in (15,12,18):
                time.sleep(delay)
                subprocess.run(['xcrun','simctl','io',device_id,'screenshot',str(image)],check=True,timeout=30)
                subprocess.run(['sips','-s','format','bmp','--resampleWidth','200',str(image),
                                '--out',str(bmp)],check=True,stdout=subprocess.DEVNULL,timeout=30)
                data=bmp.read_bytes()
                start=struct.unpack_from('<I',data,10)[0]
                w,h=struct.unpack_from('<ii',data,18)
                bpp=struct.unpack_from('<H',data,28)[0]//8
                if w!=200 or bpp not in (3,4):
                    raise RuntimeError('Unexpected simulator screenshot format')
                cool, warm, black = 0,0,0
                for y in range(abs(h)//8,abs(h)*7//8):
                    for x in range(w):
                        i=start+y*((w*bpp+3)//4*4)+x*bpp
                        blue,green,red=data[i:i+3]
                        if x<w*.55 and blue>150 and blue-red>80 and green>70:
                            cool+=1
                        if x>w*.45 and red>155 and red-blue>80 and green>52:
                            warm+=1
                        if max(red,green,blue)<48:
                            black+=1
                good=cool>45 and warm>45 and black>w*abs(h)*.15
                trace('Simulator visual',{'path':route,'cool':cool,'warm':warm,'dark':black,'stage':good})
                results.append(good)
                if results[-2:]==[True,True]:
                    break

def scene_pixels(driver):
    # Safari's isolated WebDriver world may reject drawImage on a page-owned
    # WebGL canvas. Check the composited screenshot independently.
    state=driver.js(SAMPLE)
    if not (state.get('canvas') and state.get('webgl')):
        return state
    try:
        with tempfile.TemporaryDirectory() as temp:
            raw=Path(temp)/'s.png'
            bmp=Path(temp)/'s.bmp'
            raw.write_bytes(base64.b64decode(driver.call('/screenshot')))
            subprocess.run(['sips','-s','format','bmp','--resampleWidth','320',str(raw),'--out',str(bmp)],
                           stdout=subprocess.DEVNULL,timeout=20,check=True)
            data=bmp.read_bytes()
        start=struct.unpack_from('<I',data,10)[0]
        w,h=struct.unpack_from('<ii',data,18)
        bpp=struct.unpack_from('<H',data,28)[0]//8
        if w!=320 or bpp not in (3,4):
            raise RuntimeError('Unknown screenshot format')
        x,y,width,height=state['viewport']
        samples=[]
        warm=cool=0
        for j in range(40):
            t=int((y+height*(j+.5)/40)*abs(h))
            if t<0 or t>=abs(h):
                continue
            if h>0: t=h-1-t
            for i in range(64):
                ix=int((x+width*(i+.5)/64)*w)
                if ix<0 or ix>=w:
                    continue
                offset=start+t*((w*bpp+3)//4*4)+ix*bpp
                b,g,r=data[offset:offset+3]
                if b>140 and b-r>68 and g>54:
                    cool+=1
                if r>140 and r-b>68 and g>44:
                    warm+=1
                samples.append(max(r,g,b))
        if samples:
            state.update(visible=[cool,warm],screenTotal=sum(samples),visibleSamples=len(samples))
            if state.get('readError') or not state.get('total'):
                state.update(total=sum(samples),peak=max(samples),bright=sum(v>12 for v in samples))
    except Exception as error:
        trace('Screenshot error',str(error)[:150])
    return state

def sample(driver, path):
    driver.call('/url',{'url':HOST+path})
    first=time.monotonic()
    while True:
        state=driver.js(SAMPLE)
        if path.startswith('/v2/plot') and state['canvas'] and state.get('webgl') and not state.get('preserved') and state['controls']>5:
            # The placement canvas releases its backbuffer after each frame.
            # Count this as a controls / WebGL check, not a pixel comparison.
            time.sleep(2)
            state=scene_pixels(driver)
            trace('Plot controls',state)
            if state['error'] or state['overflow']:
                raise RuntimeError('Placement interface error')
            return
        if state.get('webgl') and (state.get('peak',0)>40 or time.monotonic()-first>5):
            time.sleep(2)
            state=scene_pixels(driver)
            if state.get('visible') and min(state['visible'])<3 and time.monotonic()-first<38:
                continue
            break
        if time.monotonic()-first>42:
            break
        time.sleep(1.25)
    trace('Scene',state)
    if not state['canvas'] or not state.get('webgl') or state.get('bright',0)<=20 or state['error'] or state['overflow'] or (state.get('visible') and min(state['visible'])<3):
        raise RuntimeError('The stage did not pass the visible WebGL frame checks')
    if path.startswith('/v2/client'):
        if state['cues']==0:
            driver.js("""document.querySelector('.stage-views [title="展開面板"]')?.click()""")
            time.sleep(.55)
            state=scene_pixels(driver)
            trace('Expanded client controls',state)
        if state['cues']<3 or not state['rig']:
            raise RuntimeError('Missing shared viewer controls')
        driver.js("""document.querySelectorAll('button[title^="Cue "]')[1].click();""")
        time.sleep(2.5)
        after=scene_pixels(driver)
        trace('Client Cue 2',after)
        if not after['webgl'] or after.get('total')==state.get('total') or after['error']:
            raise RuntimeError('No rendered Cue change')
    if path=='/v2/design':
        if not state['design']:
            raise RuntimeError('Missing draft input')
        driver.js("""document.querySelector('[aria-label="切換 Cue"] button:nth-child(2)').click()""")
        time.sleep(2)
        if not driver.js("""return document.querySelector('[aria-label="切換 Cue"] button:nth-child(2)').getAttribute('aria-pressed')==='true'"""):
            raise RuntimeError('Draft Cue change failed')
        if not driver.js("""const b=[...document.querySelectorAll('button')].find(b=>b.innerText==='關測試圖');if(b)b.click();return !!b"""):
            raise RuntimeError('Missing LED control')
        time.sleep(2)
        dark=scene_pixels(driver)
        trace('Dark HDRI',dark)
        if not dark['webgl'] or dark['error'] or dark.get('total',0)<=0 or dark['total']>=state['total']*.85:
            raise RuntimeError('No visible change after switching off test card')
        driver.js("""[...document.querySelectorAll('button')].find(b=>b.innerText==='開工作燈').click()""")
        time.sleep(1.7)
        work=scene_pixels(driver)
        trace('Work lights',work)
        if work['total']<=dark['total'] or not work['webgl']:
            raise RuntimeError('Work light toggle failed')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('platform',choices=['mac','iPhone','iPad'])
    parser.add_argument('--draft',action='store_true')
    opts=parser.parse_args()
    if opts.draft:
        # A release may still be building when this one-off check is launched.
        # Wait for the public route without authenticating or reading a project.
        for _ in range(40):
            try:
                with urllib.request.urlopen(HOST+'/v2/design',timeout=12) as public:
                    if public.status==200 and 'AI 草稿預覽'.encode() in public.read():
                        break
            except urllib.error.HTTPError as err:
                if err.code!=404:
                    raise
            time.sleep(12)
        else:
            raise RuntimeError('The public design example was not yet released')
    device_id=simulator(opts.platform) if opts.platform!='mac' else None
    try:
        driver=WebDriver(opts.platform,device_id)
    except Exception as exc:
        trace('Driver unavailable',str(exc)[:320])
        if device_id:
            simulator_visual(device_id,opts.draft)
        raise
    try:
        routes=['/v2/client','/v2/plot?ensemble=orchestra']
        if opts.draft:
            routes.append('/v2/design')
        failures=0
        for route in routes:
            try:
                sample(driver, route)
            except Exception as exc:
                trace('Failed example',[route,str(exc)[:400]])
                failures+=1
        sys.exit(1 if failures else 0)
    finally:
        driver.close()
