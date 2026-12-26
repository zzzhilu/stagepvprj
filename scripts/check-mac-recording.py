"""Compare StagePV recording with a standalone canvas on a disposable Mac.

Only the synthetic local scene on 127.0.0.1:4321 is used. No login, file
picker, existing library, screen capture permission or customer media.
"""
from pathlib import Path
import json
import runpy
import time

from apple_movie import check_movie, check_recording

HOST = 'http://127.0.0.1:4321'

# A separate blank page lets us tell encoder failure from a lost 3D surface.
# Use a real animated source, a known frame rate and the app's 720p bitrate.
CONTROL = """
const kind=KIND, type=MIME, r={kind,type,chunks:0,bytes:0,done:false};
const root=document.documentElement;
function report(){root.dataset.capture=JSON.stringify(r)}
function finish(){r.done=true;report()}
let stream, interval, timeout;
function stop() {
    clearInterval(interval);
    clearTimeout(timeout);
    stream?.getTracks().forEach(t=>t.stop());
    finish();
}
try{
    if(!MediaRecorder.isTypeSupported(type)){r.unsupported=true;finish();return}
    const c=document.createElement('canvas');
    c.width=1280;c.height=720;c.style.width='92vw';document.body.replaceChildren(c);
    const ctx=c.getContext(kind,{antialias:false,preserveDrawingBuffer:true});
    if(!ctx){r.issue='no-context';finish();return}
    c.addEventListener('webglcontextlost',()=>{r.lost=true;report()});
    let i=0;
    function paint(){
        const phase=i++%24/24;
        if(kind==='2d'){
            ctx.fillStyle='navy';ctx.fillRect(0,0,c.width,c.height);
            ctx.fillStyle='red';ctx.fillRect(phase*850,42,375,612);
        } else {
            ctx.clearColor(phase,.16,1-phase,1);
            ctx.clear(ctx.COLOR_BUFFER_BIT);
        }
    }
    paint();interval=setInterval(paint,33);
    stream=c.captureStream(30);
    const recorder=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:4500000});
    recorder.ondataavailable=e=>{r.bytes+=e.data.size;r.chunks++;report()};
    recorder.onerror=e=>{r.issue=e.error?.name||e.name||'error';report()};
    recorder.onstop=()=>{r.paints=i;stop()};
    recorder.start(1000);
    r.mime=recorder.mimeType;report();
    setTimeout(()=>{if(recorder.state!=='inactive')recorder.stop()},1900);
    timeout=setTimeout(()=>{r.issue='timeout';stop()},8000);
}catch(e){r.issue=e.name;stop()}
"""

OBSERVE = """
const script=document.createElement('script');
script.textContent=`{
    const c=document.querySelector('canvas[data-engine]'),root=document.documentElement;
    const result={chunks:0,bytes:0,events:[]};
    function mark(){root.dataset.capture=JSON.stringify(result)}
    function event(name){if(result.events.length<16)result.events.push(name);mark()}
    c.addEventListener('webglcontextlost',()=>event('context-lost'));
    document.querySelector('video')?.addEventListener('error',()=>event('source-error'));
    const start=MediaRecorder.prototype.start;
    MediaRecorder.prototype.start=function(...args){
        result.mime=this.mimeType;
        this.addEventListener('error',e=>event(e.error?.name||e.name||'error'));
        this.addEventListener('dataavailable',e=>{result.chunks++;result.bytes+=e.data.size;mark()});
        for(const name of ['start','stop','pause','resume'])this.addEventListener(name,()=>event(name));
        for(const t of this.stream.getTracks()){
            for(const name of ['mute','ended'])t.addEventListener(name,()=>event(t.kind+'-'+name));
        }
        return start.apply(this,args);
    };
    mark();
}`;
document.head.appendChild(script);script.remove();
"""
READ = "return JSON.parse(document.documentElement.dataset.capture||'{}')"


def controls(driver, trace):
    for kind in ('2d', 'webgl2'):
        for mime in ('video/mp4;codecs=avc1.4D4028', 'video/mp4', 'video/webm;codecs=vp8'):
            driver.call('/url', {'url': HOST+'/fixture-canvas.html'})
            if not driver.js("return document.title==='StagePV canvas fixture'"):
                raise RuntimeError('Expected the isolated canvas test page')
            driver.js(CONTROL.replace('KIND',json.dumps(kind)).replace('MIME',json.dumps(mime)))
            for _ in range(28):
                time.sleep(.42)
                result=driver.js(READ)
                if result.get('done'):
                    break
            trace('Movie control',result)


def film(driver, trace):
    check_movie(driver,HOST,trace)
    driver.js(OBSERVE)
    try:
        check_recording(driver,HOST,trace)
    finally:
        trace('Movie probe',driver.js(READ))


if __name__=='__main__':
    safari=runpy.run_path(str(Path(__file__).with_name('check-apple-safari.py')))
    trace=safari['trace']
    failures=0
    for check in (controls,film):
        driver=safari['WebDriver']('mac',None)
        try:
            check(driver,trace)
        except Exception as exc:
            trace('Failed example',[check.__name__,str(exc)[:200]])
            failures+=1
        finally:
            driver.close()
    if failures:
        raise SystemExit(1)
