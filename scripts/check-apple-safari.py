"""One-off Apple Safari acceptance test for public StagePV examples only.

Run on macOS with Remote Automation enabled. No customer accounts, project
documents or cookies from a normal browsing session are used. Images of the
public examples are measured in temporary storage and never exported.
The stdout report only contains measurements and test outcomes.
"""
import argparse
import base64
import json
import os
import socket
import subprocess
import struct
import tempfile
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request

PUBLIC_SITE = 'https://stagepv.toolbox.zzzhi.art'
HOST = PUBLIC_SITE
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
info.drawing = [gl.drawingBufferWidth,gl.drawingBufferHeight];
info.gpu = gl.getParameter(gl.RENDERER);
info.glError = gl.getError();
const rect=canvas.getBoundingClientRect();
info.viewport=[rect.left/innerWidth,rect.top/innerHeight,rect.width/innerWidth,rect.height/innerHeight];
test.width=64; test.height=40;
const ctx = test.getContext('2d',{willReadFrequently:true});
let warm=0, cool=0;
function color(r,g,b){
    if(b>140 && b-r>68 && g>54) cool++;
    if(r>140 && r-b>68 && g>44) warm++;
}
try {
    ctx.drawImage(canvas,0,0,64,40);
    const a=ctx.getImageData(0,0,64,40).data;
    let lit=0, max=0, sum=0;
    for (let i=0; i<a.length; i+=4) {
        color(a[i],a[i+1],a[i+2]);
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
                color(row[k],row[k+1],row[k+2]);
                const v=Math.max(row[k],row[k+1],row[k+2]);
                sum+=v;max=Math.max(max,v);if (v>12)lit++;
            }
        }
        info.bright=lit;info.peak=max;info.total=sum;
    }catch(readError) { info.fallbackError=readError.name; }
}
info.gpuColors=[cool,warm];
info.gpuTotal=info.total;
return info;
"""

# A separate known draw on the same browser. No scene imports, textures,
# external requests, libraries, transforms or shaders from the application.
GL_CONTROL = """
const result = [];
for (const aa of [false,true]) {
    const c=document.createElement('canvas');
    c.width=128;
    c.height=96;
    c.style.cssText="position:fixed;top:0;left:"+(aa?130:0)+"px;z-index:99999;";
    document.body.appendChild(c);
    const state={msaa:aa};
    result.push(state);
    try {
        const gl=c.getContext('webgl2',{alpha:false,antialias:aa,preserveDrawingBuffer:true});
        if(!gl) { state.support=false; continue; }
        state.drawing=[gl.drawingBufferWidth,gl.drawingBufferHeight];
        state.gpu=gl.getParameter(gl.RENDERER);
        const read=()=>{
            const p = new Uint8Array(4);
            gl.readPixels(64,48,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);
            return Array.from(p);
        };
        gl.clearColor(0,1,0,1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        state.green=read();
        const program=gl.createProgram();
        for(const [type,source] of [
            [gl.VERTEX_SHADER,'#version 300 es\\nvoid main(){vec2 pt=vec2(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0);gl_Position=vec4(pt,0.,1.);}'],
            [gl.FRAGMENT_SHADER,'#version 300 es\\nprecision highp float;out vec4 color;void main(){color=vec4(1.,0.,1.,1.);}']
        ]){
            const shader=gl.createShader(type);
            gl.shaderSource(shader,source);
            gl.compileShader(shader);
            if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
                state.shaderFail=gl.getShaderInfoLog(shader)?.slice(0,100);
            }
            gl.attachShader(program,shader);
        }
        gl.linkProgram(program);
        state.link=gl.getProgramParameter(program,gl.LINK_STATUS);
        gl.useProgram(program);
        gl.drawArrays(gl.TRIANGLES,0,3);
        state.magenta=read();
        state.glError=gl.getError();
        state.lost=gl.isContextLost();
        const test=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
        test.drawImage(c,0,0);
        state.copy=Array.from(test.getImageData(64,48,1,1).data);
    }catch(e){state.exception=e.name;}
    finally {c.remove();}
}
return result;
"""

# Full-window two-color test. Like the stage, it has a cool left half and
# warm right half. Comparing raw reads with the screenshots also on an empty
# tab distinguishes presentation problems from the application's shaders.
COLOR_CARD = """
document.body.style.margin='0';
const canvas=document.createElement('canvas');
canvas.width=640;
canvas.height=400;
canvas.dataset.engine='control';
canvas.style.cssText='display:block;width:100vw;height:100vh';
document.body.appendChild(canvas);
const gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true,alpha:false});
if(!gl)return false;
gl.clearColor(.05,.8,1,1);
gl.clear(gl.COLOR_BUFFER_BIT);
gl.enable(gl.SCISSOR_TEST);
gl.scissor(320,0,320,400);
gl.clearColor(1,.6,0,1);
gl.clear(gl.COLOR_BUFFER_BIT);
gl.disable(gl.SCISSOR_TEST);
return true;
"""

def trace(label, data):
    print(label, json.dumps(data, ensure_ascii=True), flush=True)

class WebDriver:
    def __init__(self, platform, device_id):
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            port=s.getsockname()[1]
        self.base='http://localhost:' + str(port)
        self.platform=platform
        self.capture_window=None
        self.process=subprocess.Popen(['/usr/bin/safaridriver','-p',str(port)])
        self.session=None
        try:
            started=time.monotonic()
            while time.monotonic()-started<155:
                if self.process.poll() is not None:
                    raise RuntimeError('SafariDriver exited before startup, status '+str(self.process.returncode))
                try:
                    with socket.create_connection(('localhost',port), timeout=1):
                        pass
                    break
                except OSError:
                    time.sleep(.5)
            else:
                raise RuntimeError('SafariDriver did not start within 155 seconds')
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
    # Do not let Simulator.app and simctl concurrently request a device boot.
    boot=['xcrun','simctl','bootstatus',row['udid']]
    args=boot if row['state']=='Booted' else boot+['-b']
    result=subprocess.run(args,timeout=400,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True)
    if result.returncode!=0:
        if 'current state: Booted' not in result.stderr:
            raise RuntimeError('Simulator boot failed: '+result.stderr[:320])
        subprocess.run(boot,check=True,timeout=400,stdout=subprocess.DEVNULL)
    # Start the UI before safaridriver's short session timeout.
    subprocess.run(['open','-a','Simulator','--args','-CurrentDeviceUDID',row['udid']],
                   check=True,timeout=80)
    trace('Simulator booted',row['name'])
    try:
        subprocess.run(['xcrun','simctl','launch',row['udid'],'com.apple.mobilesafari'],
                       check=True, timeout=120, stdout=subprocess.DEVNULL)
        time.sleep(14)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        trace('Safari launch pending',row['name'])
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
            subprocess.run(['xcrun','simctl','openurl',device_id,HOST+route],check=True,timeout=120)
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

def mac_window(driver, raw):
    """On the disposable CI runner, isolate Safari's window (never the desktop).

    SafariDriver's snapshot can omit the GPU layer. The window capture is a
    separate signal. If the runner doesn't allow it, report the limitation.
    """
    if getattr(driver,'platform','')!='mac' or os.getenv('GITHUB_ACTIONS')!='true':
        return False
    if driver.capture_window is None:
        driver.capture_window=0
        query="""
import CoreGraphics
if let windows=CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID)
    as? [[String: Any]] {
    for info in windows {
        guard info[kCGWindowOwnerName as String] as? String == "Safari",
              info[kCGWindowLayer as String] as? Int == 0,
              let id=info[kCGWindowNumber as String] as? Int else {continue}
        print(id)
        break
    }
}
"""
        result=subprocess.run(['swift','-e',query],stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                              text=True,timeout=80)
        if result.stdout.strip().isdigit():
            driver.capture_window=int(result.stdout.strip())
        else:
            trace('Window capture unavailable','No visible Safari window')
    if not driver.capture_window:
        return False
    capture=subprocess.run(['screencapture','-x','-o','-l',str(driver.capture_window),str(raw)],
                           stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=15)
    if capture.returncode or not raw.is_file():
        driver.capture_window=0
        trace('Window capture unavailable','The system could not capture this Safari window')
        return False
    return True

def scene_pixels(driver):
    # Safari's isolated WebDriver world may reject drawImage on a page-owned
    # WebGL canvas. Check the composited screenshot independently.
    state=driver.js(SAMPLE)
    if not (state.get('canvas') and state.get('webgl')):
        return state
    snapshot(driver,state,False)
    if getattr(driver,'platform','')=='mac':
        snapshot(driver,state,True)
    return state

def snapshot(driver,state,native):
    try:
        with tempfile.TemporaryDirectory() as temp:
            raw=Path(temp)/'s.png'
            if native:
                if not mac_window(driver,raw):
                    return
            else:
                raw.write_bytes(base64.b64decode(driver.call('/screenshot')))
            # A busy iOS runner can time out launching sips. Retry the
            # original screenshot once, without sampling a different frame.
            for attempt in range(2):
                bmp=Path(temp)/f's-{attempt}.bmp'
                try:
                    subprocess.run(['sips','-s','format','bmp','--resampleWidth','320',str(raw),'--out',str(bmp)],
                                   stdout=subprocess.DEVNULL,timeout=20,check=True)
                    break
                except (subprocess.TimeoutExpired,subprocess.CalledProcessError) as error:
                    if attempt:
                        raise
                    trace('Screenshot retry',type(error).__name__)
            data=bmp.read_bytes()
        start=struct.unpack_from('<I',data,10)[0]
        w,h=struct.unpack_from('<ii',data,18)
        bpp=struct.unpack_from('<H',data,28)[0]//8
        if w!=320 or bpp not in (3,4):
            raise RuntimeError('Unknown screenshot format')
        x,y,width,height=state['viewport']
        if native:
            # The macOS window includes the toolbar above the content.
            viewport_height=w*state['css'][1]/state['css'][0]
            if not .55*abs(h)<viewport_height<=abs(h)+2:
                trace('Window capture unavailable','Unexpected Safari window bounds')
                return
            y=(abs(h)-viewport_height+y*viewport_height)/abs(h)
            height=height*viewport_height/abs(h)
        samples=[]
        center=[]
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
                if 14<=i<50 and 13<=j<27:
                    center.append(max(r,g,b))
        if samples:
            if native:
                state.update(macVisible=[cool,warm],macTotal=sum(samples),
                             macCenterLevels=len(set(center)),macCenterPeak=max(center,default=0))
                return
            state.update(visible=[cool,warm],screenTotal=sum(samples),visibleSamples=len(samples),
                         levels=len(set(samples)),centerLevels=len(set(center)),
                         centerPeak=max(center,default=0))
            if not state.get('total'):
                state.update(total=sum(samples),peak=max(samples),bright=sum(v>12 for v in samples))
    except Exception as error:
        trace('Screenshot error',str(error)[:150])

def visible_led(state):
    return any(min(state.get(key,[0]))>=3 for key in ('visible','macVisible'))

def visible_plot(state):
    return (state.get('centerLevels',0)>=12 and state.get('centerPeak',0)>=60) or (
            state.get('macCenterLevels',0)>=12 and state.get('macCenterPeak',0)>=60)

def device_page(driver):
    driver.call('/url',{'url':HOST+'/safari-check.html'})
    driver.js("""document.querySelector('#start').click()""")
    for _ in range(105):
        time.sleep(1)
        status=driver.js("""
            return {pending:document.querySelector('#start').disabled,
                    checks:Array.from(document.querySelectorAll('li b'),el=>el.dataset.state),
                    verification:!document.querySelector('#verify').hidden,
                    overflow:document.documentElement.scrollWidth>innerWidth+1}
        """)
        if not status['pending']:
            trace('Device check',status)
            if status['checks']!=['good']*5 or not status['verification'] or status['overflow']:
                raise RuntimeError('The on-device diagnostics did not pass')
            return
    raise RuntimeError('The on-device check did not finish')

def quick_preview(driver):
    driver.call('/url',{'url':HOST+'/v2?venue=tmc'})
    for _ in range(16):
        time.sleep(2)
        state=driver.js("""
            const canvas=document.querySelector('section canvas');
            const name=document.querySelector('header small')?.innerText;
            if (!canvas||!['WebGL 2','WebGPU'].includes(name)) return null;
            const rect=canvas.getBoundingClientRect();
            return {backend:name,css:[innerWidth,innerHeight],
                viewport:[rect.left/innerWidth,rect.top/innerHeight,rect.width/innerWidth,rect.height/innerHeight],
                error:!!document.querySelector('main [role=alert]')};
        """)
        if not state:
            continue
        snapshot(driver,state,False)
        snapshot(driver,state,True)
        if visible_plot(state):
            break
    trace('Quick preview',state)
    if not state or not visible_plot(state) or state['error']:
        if state and state['backend']=='WebGL 2':
            from apple_quick import STATS
            trace('Quick native buffer',driver.js(STATS))
            driver.js("""[...document.querySelectorAll('button')].find(el=>el.textContent==='暫停')?.click()""")
            time.sleep(2)
            snapshot(driver,state,False)
            trace('Quick paused',state)
        raise RuntimeError('Could not verify the fast venue preview')
    driver.js("""[...document.querySelectorAll('button')].find(el=>el.textContent==='熄屏').click()""")
    time.sleep(1.7)
    dark={k:state[k] for k in ['backend','css','viewport']}
    snapshot(driver,dark,False)
    snapshot(driver,dark,True)
    trace('Quick blackout',dark)
    if not any(dark.get(k,1e12)<state.get(k,0)*.9 for k in ['macTotal','screenTotal']):
        raise RuntimeError('Quick preview LED did not turn off')

def sample(driver, path):
    if path=='/safari-check.html':
        return device_page(driver)
    if path=='/v2':
        return quick_preview(driver)
    driver.call('/url',{'url':HOST+path})
    first=time.monotonic()
    while True:
        state=driver.js(SAMPLE)
        elapsed=time.monotonic()-first
        if path.startswith('/v2/plot') and state['canvas'] and state.get('webgl') and state['controls']>5:
            # The toolbar overlays the WebGL canvas. Look only at the middle
            # of the orchestra to distinguish a 3D frame from the empty UI.
            for _ in range(8):
                time.sleep(2)
                state=scene_pixels(driver)
                if visible_plot(state):
                    break
            trace('Plot controls',state)
            if state['error'] or state['overflow']:
                raise RuntimeError('Placement interface error')
            if not visible_plot(state):
                raise RuntimeError('Could not verify a rendered plot in the screenshot')
            return
        if state.get('webgl') and ((state.get('peak') or 0)>40 or elapsed>5):
            time.sleep(2)
            state=scene_pixels(driver)
            if not visible_led(state) and time.monotonic()-first<28:
                continue
            break
        if time.monotonic()-first>42:
            break
        time.sleep(1.25)
    trace('Scene',state)
    # Keep testing the controls if rendering fails, but never count a UI-only
    # check as a successful frame test.
    frame_ok=(state['canvas'] and state.get('webgl') and state.get('bright',0)>20
              and not state['error'] and not state['overflow']
              and visible_led(state))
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
        driver.js("""document.querySelector('[title="展開機關面板"]')?.click()""")
        time.sleep(.75)
        slider=driver.js("""return [...document.querySelectorAll('.stage-rig-row input[type="range"]')].map(el=>Number(el.value))""")
        trace('Client rig values',slider)
        if not any(abs(v-2.35)<.001 for v in slider) or -24 not in slider:
            raise RuntimeError('Cue 2 rig values were not applied')
        if not frame_ok:
            raise RuntimeError('The client stage did not pass the visible WebGL frame checks')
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
        driver.js("""[...document.querySelectorAll('button')].find(b=>b.innerText==='開工作燈').click()""")
        time.sleep(2.5)
        work=scene_pixels(driver)
        trace('Work lights',work)
        enabled=driver.js("""return ['回到暗場','開測試圖'].every(t=>[...document.querySelectorAll('button')].some(b=>b.innerText===t))""")
        trace('Draft Cue and controls',enabled)
        if not frame_ok:
            raise RuntimeError('The draft did not pass the visible WebGL frame checks')
        if not dark['webgl'] or dark['error'] or dark.get('total',0)<=0 or dark['total']>=state['total']*.85:
            raise RuntimeError('No visible change after switching off test card')
        if not enabled or work['total']<=dark['total'] or not work['webgl']:
            raise RuntimeError('Work light toggle failed')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('platform',choices=['mac','iPhone','iPad'])
    parser.add_argument('--draft',action='store_true')
    parser.add_argument('--extended',action='store_true',help='Include fast venue preview and device check')
    parser.add_argument('--movie',action='store_true',help='Run only the isolated movie and venue tests')
    parser.add_argument('--published',action='store_true',help='Check the deployed public examples after the local video')
    parser.add_argument('--local',action='store_true',help='Use a disposable Next.js build on loopback port 4321')
    opts=parser.parse_args()
    if opts.published and not (opts.movie and opts.local):
        parser.error('--published requires --movie --local')
    if opts.local:
        HOST='http://127.0.0.1:4321'
        with urllib.request.urlopen(HOST+'/safari-check.html',timeout=15) as response:
            if response.status!=200 or b'StagePV' not in response.read():
                raise RuntimeError('Local example unavailable')
        trace('Local test','isolated public build')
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
    for attempt in range(2):
        try:
            driver=WebDriver(opts.platform,device_id)
            break
        except Exception as exc:
            trace('Driver unavailable',str(exc)[:320])
            if not device_id:
                raise
            if not attempt:
                time.sleep(44)
                continue
            simulator_visual(device_id,opts.draft)
            raise
    failures=0
    try:
        if opts.movie:
            from apple_movie import check_movie,independent_movie,check_recording
            from apple_quick import diagnose
            for fn in ((check_movie,) if opts.published else (check_movie, quick_preview)):
                try:
                    if fn==quick_preview:
                        driver.call('/frame',{'id':None})
                        fn(driver)
                    else:
                        fn(driver,HOST,trace)
                except Exception as exc:
                    trace('Failed example',[fn.__name__,str(exc)[:300]])
                    failures+=1
                    if fn==check_movie:
                        try:
                            independent_movie(driver,HOST,trace)
                        except Exception as error:
                            trace('Probe unavailable',str(error)[:150])
                    if fn==quick_preview:
                        for variant in ['normal','direct','small']:
                            try:
                                diagnose(driver,HOST,trace,variant)
                            except Exception as error:
                                trace('Probe unavailable',str(error)[:150])
            if opts.platform=='mac' and opts.local:
                try:
                    check_recording(driver,HOST,trace)
                except Exception as error:
                    trace('Failed example',['recording',str(error)[:240]])
                    failures+=1
            if not opts.published:
                sys.exit(1 if failures else 0)
            # Never load the test movie on the public origin. A fresh origin
            # also keeps the isolated project's localStorage out of the demo.
            driver.call('/frame',{'id':None})
            HOST=PUBLIC_SITE
            trace('Testing public examples',HOST)
        if opts.platform=='mac':
            try:
                driver.call('/url',{'url':'about:blank'})
                trace('WebGL baseline',driver.js(GL_CONTROL))
                if driver.js(COLOR_CARD):
                    time.sleep(1.5)
                    trace('Color card',scene_pixels(driver))
            except Exception as exc:
                trace('Blank tab unavailable',str(exc)[:125])
        routes=['/v2/client','/v2/plot?ensemble=orchestra']
        if opts.draft:
            routes.append('/v2/design')
        if opts.extended:
            routes.extend(['/v2','/safari-check.html'])
        for route in routes:
            try:
                sample(driver, route)
            except Exception as exc:
                trace('Failed example',[route,str(exc)[:400]])
                failures+=1
        trace('WebGL control',driver.js(GL_CONTROL))
        sys.exit(1 if failures else 0)
    finally:
        driver.close()
