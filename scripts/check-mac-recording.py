"""Compare StagePV recording with a standalone canvas on a disposable Mac.

Only the synthetic local scene on 127.0.0.1:4321 is used. No login, file
picker, existing library, screen capture permission or customer media.
"""
from pathlib import Path
import base64
import json
import runpy
import subprocess
import sys
import tempfile
import time

from apple_movie import COLORS, check_movie, check_recording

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
    const now=performance.now(),video=document.querySelector('video');
    const result={chunks:0,bytes:0,events:[],focused:document.hasFocus(),visible:!document.hidden};
    function mark(){root.dataset.capture=JSON.stringify(result)}
    function event(name){
        if(result.events.length<32)result.events.push([name,Math.round(performance.now()-now),
            Math.round((video?.currentTime||0)*1000)]);
        mark()
    }
    const size=()=>event((root.dataset.stageTake||'ready')+' '+c.width+'x'+c.height);
    result.aa=c.getContext('webgl2')?.getContextAttributes()?.antialias;
    const observer=new MutationObserver(size);
    observer.observe(c,{attributes:true,attributeFilter:['width','height']});
    observer.observe(root,{attributes:true,attributeFilter:['data-stage-take']});
    size();
    c.addEventListener('webglcontextlost',()=>event('context-lost'));
    c.addEventListener('webglcontextrestored',()=>event('context-restored'));
    for(const name of ['play','waiting','playing','ended','error']){
        video?.addEventListener(name,()=>event('source-'+name));
    }
    video?.addEventListener('playing',()=>{
        let n=0;
        let last=performance.now(),old=0;
        const startTime=last;
        result.frames=[];
        result.pictures=[];
        result.timer={ticks:0,late:0,maxGap:0};
        let lastTimer=last;
        const poll=setInterval(()=>{
            const now=performance.now(),gap=Math.round(now-lastTimer);
            if(gap>125)result.timer.late++;
            result.timer.ticks++;
            result.timer.maxGap=Math.max(gap,result.timer.maxGap);
            lastTimer=now;
            if(video.paused||video.ended||now-startTime>12500)clearInterval(poll);
        },1000/30);
        const picture=(now,frame)=>{
            result.pictures.push([Math.round(now-startTime),Math.round(frame.mediaTime*1000),
                Math.round(video.currentTime*1000)]);
            if(result.pictures.length<6 && !video.paused)video.requestVideoFrameCallback(picture);
        };
        video.requestVideoFrameCallback?.(picture);
        function clock(){
            const ms=performance.now(),time=video.currentTime;
            if(time>0 && !old)event('first-tick');
            if(result.frames.length<24 && (n<6 || ms-last>=220)){
                result.frames.push([Math.round(ms-startTime),Math.round(time*1000),Math.round(ms-last)]);
            }
            old=time;last=ms;
            if(++n<1600 && !video.paused)requestAnimationFrame(clock)
        }
        clock();
    },{once:true});
    const start=MediaRecorder.prototype.start;
    MediaRecorder.prototype.start=function(...args){
        result.mime=this.mimeType;
        const output=this.stream.getVideoTracks()[0];
        result.capture={direct:output?.canvas===c,manual:typeof output?.requestFrame==='function'};
        result.timeslice=args[0]??null;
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
        for mime in ('video/mp4', 'video/mp4;codecs=avc1.4D4028', 'video/webm;codecs=vp8'):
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


def check_local_file(driver, trace, tone):
    # Safari's 2D canvas can itself fail to display a valid frame on a VM.
    # Check the synthetic blob independently using AVFoundation on that Mac.
    if driver.js("return location.href")!=HOST+'/simulation':
        raise RuntimeError('Expected loopback movie fixture')
    read="const v=document.getElementById('local-movie-check')?.value||'';"
    size=driver.js(read+"return v.length")
    if not size or size>24*1024*1024:
        trace('Movie native',{'file':False})
        raise RuntimeError('No local ten-second test movie to inspect')
    data=''.join(driver.js(read+f'return v.slice({i},{i+65536})') for i in range(0,size,65536))
    content=base64.b64decode(data,validate=True)
    if sys.platform!='darwin':
        trace('Movie local',{'bytes':len(content)})
        return
    with tempfile.TemporaryDirectory() as temp:
        file=Path(temp)/'fixture.mp4'
        file.write_bytes(content)
        script=Path(__file__).with_name('apple-check-take.swift')
        result=json.loads(subprocess.check_output(['swift',str(script),str(file)],timeout=150))
    trace('Movie native',result)
    if (result['resolution']!=[1280,720] or abs(result['duration']-10)>.5
            or min(result['first'][0],result['later'][1],result['later'][2])<30):
        raise RuntimeError('AVFoundation did not decode the expected bars and timing')
    timing=result['frames']
    if (not timing['complete'] or timing['maxGap'] > .5 or sum(timing['counts']) < 50
            or abs(timing['firstGreen']-5) > .35):
        raise RuntimeError('Recorded picture stalled or did not switch near 5 seconds')
    if tone and (result['tracks']!=1 or not 612<result['frequency']<628 or result['loud']<9
                 or result['toneWindows']<36 or result['maxGap']>.25):
        raise RuntimeError('Incomplete or incorrect 620 Hz signal in the recorded file')
    if not tone and result['tracks']:
        raise RuntimeError('Expected silent output')


def film(driver, trace, tone=False):
    trace('Movie audio',tone)
    playback_issue=None
    try:
        check_movie(driver,HOST,trace,tone=tone)
    except RuntimeError as exc:
        if not str(exc).startswith('Movie failed checks '):
            raise
        # Collect recording evidence too. A failed transport check still
        # fails this job even when a playable movie was produced.
        playback_issue=exc
        trace('Failed example',['transport',str(exc)])
    driver.js(OBSERVE)
    responsive=True
    try:
        check_recording(driver,HOST,trace,tone=tone,defer_playback=True)
    except TimeoutError:
        responsive=False
        raise
    except Exception:
        try:
            check_local_file(driver,trace,tone)
        except Exception as exc:
            trace('Failed example',['file',str(exc)[:180]])
        raise
    else:
        # The real client restores its saved view without opening the download.
        # Check that canvas before the independent operating system decoder.
        time.sleep(3)
        recovered=driver.js("""
            const state={recording:!!document.documentElement.dataset.stageTake,
                controls:!!document.querySelector('button[aria-label="錄製舞台"]'),
                audio:document.querySelector('dialog[open]')?.innerText.includes('已加入影片音軌'),
                slow:document.querySelector('dialog[open]')?.innerText.includes('成品可能跳格')};
        """+COLORS)
        trace('Movie restored',recovered)
        check_local_file(driver,trace,tone)
        if (recovered.get('recording') or not recovered.get('controls') or recovered.get('error')!=0
                or sum(recovered.get('colors',[]))<10):
            raise RuntimeError('Stage did not recover after recording')
        trace('Movie recorded',True)
    finally:
        if responsive:
            trace('Movie probe',driver.js(READ))
    if playback_issue:
        raise playback_issue


def with_audio(driver, trace):
    film(driver,trace,tone=True)


if __name__=='__main__':
    safari=runpy.run_path(str(Path(__file__).with_name('check-apple-safari.py')))
    trace=safari['trace']
    failures=0
    for check in (with_audio,film,controls):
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
