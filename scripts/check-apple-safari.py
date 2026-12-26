"""One-off Apple Safari acceptance test for public StagePV examples only.

Run on macOS with Remote Automation enabled. No accounts, credentials, project
documents, cookies from a normal browsing session or captured images are used.
The stdout report only contains numeric measurements and test outcomes.
"""
import argparse
import json
import socket
import subprocess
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
    const cap = test.getContext('webgl2');
    info.webgl = !!cap;
    if (cap) cap.getExtension('WEBGL_lose_context')?.loseContext();
    return info;
}
const gl = canvas.getContext('webgl2');
info.webgl = !!gl && !gl.isContextLost();
info.preserved = !!gl?.getContextAttributes()?.preserveDrawingBuffer;
info.buffer = [canvas.width,canvas.height];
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
} catch(err) {info.readError=err.name}
return info;
"""

def trace(label, data):
    print(label, json.dumps(data, ensure_ascii=True), flush=True)

class WebDriver:
    def __init__(self, platform, device_id):
        with socket.socket() as s:
            s.bind(('127.0.0.1', 0))
            port=s.getsockname()[1]
        self.base='http://127.0.0.1:' + str(port)
        self.process=subprocess.Popen(['/usr/bin/safaridriver','--port',str(port)])
        self.session=None
        try:
            for _ in range(60):
                try:
                    self.call('/status')
                    break
                except urllib.error.URLError:
                    time.sleep(.25)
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
    runtime,row=sorted(options,key=lambda v:(v[0],v[1]['name']))[-1]
    trace('Simulator', [runtime.rsplit('.',1)[-1],row['name']])
    if row['state']!='Booted':
        subprocess.run(['xcrun','simctl','bootstatus',row['udid'],'-b'],check=True,timeout=180,
                       stdout=subprocess.DEVNULL)
    return row['udid']

def sample(driver, path):
    driver.call('/url',{'url':HOST+path})
    first=time.monotonic()
    while True:
        state=driver.js(SAMPLE)
        if path.startswith('/v2/plot') and state.get('webgl') and not state.get('preserved') and state['controls']>5:
            # The placement canvas releases its backbuffer after each frame.
            # Count this as a controls / WebGL check, not a pixel comparison.
            trace('Plot controls',state)
            if state['error'] or state['overflow']:
                raise RuntimeError('Placement interface error')
            return
        if state.get('webgl') and state.get('bright',0)>20 and state.get('peak',0)>40:
            break
        if time.monotonic()-first>42:
            break
        time.sleep(1.25)
    trace('Scene',state)
    if not state['canvas'] or not state.get('webgl') or state.get('bright',0)<=20 or state['error'] or state['overflow']:
        raise RuntimeError('The stage did not pass the visible WebGL frame checks')
    if path.startswith('/v2/client'):
        if state['cues']<3 or not state['rig']:
            raise RuntimeError('Missing shared viewer controls')
        driver.js("""document.querySelectorAll('button[title^="Cue "]')[1].click();""")
        time.sleep(2.5)
        after=driver.js(SAMPLE)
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
        dark=driver.js(SAMPLE)
        trace('Dark HDRI',dark)
        if not dark['webgl'] or dark['error'] or dark.get('total',0)<=0 or dark['total']>=state['total']*.85:
            raise RuntimeError('No visible change after switching off test card')
        driver.js("""[...document.querySelectorAll('button')].find(b=>b.innerText==='開工作燈').click()""")
        time.sleep(1.7)
        work=driver.js(SAMPLE)
        trace('Work lights',work)
        if work['total']<=dark['total'] or not work['webgl']:
            raise RuntimeError('Work light toggle failed')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('platform',choices=['mac','iPhone','iPad'])
    parser.add_argument('--draft',action='store_true')
    opts=parser.parse_args()
    device_id=simulator(opts.platform) if opts.platform!='mac' else None
    driver=WebDriver(opts.platform,device_id)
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
