"""Native browser check for split LED video playback with a Cue-controlled lift."""
import base64
import json
import time
from stage_movie import movie_bytes, movie_scene

READ = """
document.querySelector('[aria-label="展開播放列"]')?.click();
const t=document.querySelector('input[aria-label="影片進度"]');
const r=document.querySelector('input[aria-label="升降測試"]');
const play=document.querySelector('button[aria-label="播放影片"]');
const state={duration:t?Number(t.max):null,time:t?Number(t.value):null,
    lift:r?Number(r.value):null,paused:!!play,overflow:document.documentElement.scrollWidth>innerWidth+1,
    canvas:!!document.querySelector('canvas[data-engine]'),
    hidden:document.hidden,display:t?.previousElementSibling?.textContent,
    clicks:Number(document.documentElement.dataset.movieClicks||0)};
const decoder=document.querySelector('video');
if(decoder)state.decoder=[decoder.readyState,decoder.paused,decoder.seeking,
    Math.round(decoder.currentTime*100)/100,decoder.videoWidth,decoder.error?.code??0,
    decoder.seekable.length,decoder.buffered.length];
"""
COLORS = """
const c=document.querySelector('canvas[data-engine]');
const g=c?.getContext('webgl2');
if (!g||g.isContextLost())return state;
const w=g.drawingBufferWidth,h=g.drawingBufferHeight;
let red=0,green=0,blue=0;
const row=new Uint8Array(w*4);
for(let j=0;j<9;j++){
    g.readPixels(0,Math.floor(h*(.34+.04*j)),w,1,g.RGBA,g.UNSIGNED_BYTE,row);
    for(let i=0;i<48;i++){
        const k=4*Math.floor(w*(i+.5)/48);
        const r=row[k],v=row[k+1],b=row[k+2];
        if(i<23&&r>150&&r-v>90&&r-b>90)red++;
        if(i<23&&v>150&&v-r>90&&v-b>90)green++;
        if(i>24&&b>150&&b-r>90&&b-v>90)blue++;
    }
}
state.colors=[red,green,blue];state.error=g.getError();
return state;
"""

def check_movie(driver, host, trace, tone=False):
    # Only in a fresh automation profile. Never load an existing project, log
    # in, contact a storage provider or replace an existing user's work.
    local=host.startswith('http://127.0.0.1:')
    fixture=movie_scene()
    if tone:
        if not local:
            raise RuntimeError('Tone fixture is only available on loopback')
        fixture['contentTextures'][0]['file_path']='/fixture-tone.mp4'
    movie='' if local else base64.b64encode(movie_bytes()).decode()
    trace('Movie source','http-range' if local else 'blob')
    driver.call('/url',{'url':host+'/safari-check.html'})
    created=driver.js("""
        if(localStorage.getItem('stage-preview-storage')!==null)return false;
        const scene="""+json.dumps(fixture)+""";
        if(location.hostname==='127.0.0.1'){
            localStorage.setItem('stage-preview-storage',JSON.stringify({version:0,state:scene}));
            return true;
        }
        const bytes=Uint8Array.from(atob('"""+movie+"""'),c=>c.charCodeAt(0));
        scene.contentTextures[0].file_path=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}));
        localStorage.setItem('stage-preview-storage',JSON.stringify({version:0,state:scene}));
        const f=document.createElement('iframe');
        f.style.cssText='position:fixed;inset:0;z-index:10000;width:100vw;height:100dvh;border:0;pointer-events:auto';
        f.src='/simulation';
        document.body.appendChild(f);
        return true;
    """)
    if not created:
        raise RuntimeError('Refusing to replace local preview data')
    if local:
        driver.call('/url',{'url':host+'/simulation'})
    else:
        time.sleep(2)
        driver.call('/frame',{'id':0})
    driver.js("""
        document.addEventListener('click',e=>{
            if(e.target.closest?.('button[aria-label$="影片"]')){
                const d=document.documentElement.dataset;
                d.movieClicks=String(Number(d.movieClicks||0)+1);
            }
        },true);
    """)

    def read(colors=False):
        return driver.js(READ+(COLORS if colors else 'return state;'))

    def press(text):
        # Exercise the actual button at its visible hit target. Some iOS
        # simulator runners spend longer dispatching a remote touch than the
        # duration of this clip. This is a DOM test, not physical touch QA.
        selector=json.dumps('button[aria-label="'+text+'"]')
        for _ in range(8):
            read()
            time.sleep(.3)
            if driver.js('const b=document.querySelector('+selector+'); if(!b||b.disabled)return false;'+"""
                const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                if(!b.contains(hit))return false;
                b.click();
                return true;
            """):
                trace('Movie button',text)
                return
        raise RuntimeError('Transport button was not reachable')

    def seek(value):
        driver.js("""document.querySelector('[aria-label="展開播放列"]')?.click()""")
        time.sleep(.15)
        if not driver.js(READ+"""
            if(!t || t.disabled) return false;
            const action=document.createElement('script');
            action.textContent=`{
                const t=document.querySelector('input[aria-label="影片進度"]');
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(t,"""+str(value)+""");
                for(const name of ['input','change'])t.dispatchEvent(new Event(name,{bubbles:true}));
            }`;
            document.head.appendChild(action);
            action.remove();
            return true;
        """):
            raise RuntimeError('No active movie timeline')
        time.sleep(.7)

    def sample(label, expected, lift, color):
        for _ in range(10):
            state=read(True)
            red,green,blue=state.get('colors',[0,0,0])
            if (state.get('error')==0 and blue>3 and (green if color=='green' else red)>3
                    and state['paused'] and state['lift']==lift and state['time']==expected):
                break
            time.sleep(.45)
        else:
            errors.append(label)
        trace('Movie '+label,state)

    errors=[]
    for _ in range(55):
        time.sleep(1)
        state=read()
        if state['canvas'] and state['duration'] and 9.88<state['duration']<10.12:
            break
    trace('Movie ready',state)
    # Observe only the two-colour fixture. A UI clock can advance before the
    # decoder has committed a new frame, particularly after a paused seek.
    driver.js("""
        const v=document.querySelector('video');
        if(!v)return;
        const start=performance.now(),events=[];
        document.documentElement.dataset.fixtureEvents='[]';
        for(const type of ['seeking','seeked','playing','waiting','pause','stalled','error']){
            v.addEventListener(type,()=>{
                if(events.length>=36)return;
                events.push([type,Math.round(performance.now()-start),Math.round(v.currentTime*1000),
                    v.readyState,v.seeking,v.paused]);
                document.documentElement.dataset.fixtureEvents=JSON.stringify(events);
            });
        }
    """)
    if not state['canvas'] or not state['duration']:
        raise RuntimeError('Movie metadata or scene not ready')
    driver.js("""document.querySelector('[title="展開機關面板"]')?.click()""")
    time.sleep(1.1)
    sample('first',0,0,'red')
    seek(5)
    for _ in range(10):
        if read()['lift']==1:
            break
        time.sleep(.25)
    else:
        errors.append('halfway')
    trace('Movie halfway',read())
    seek(7)
    sample('forward',7,2,'green')
    seek(1)
    sample('backward',1,0,'red')
    seek(3.6)
    press('播放影片')
    trace('Movie pressed',read())
    for _ in range(28):
        time.sleep(.32)
        playing=read()
        # The HTML media clock and the rendered lift update on separate
        # callbacks. Observe both while the movie is still running.
        if (playing['time'] or 0)>4.5 and playing['lift']:
            break
    trace('Movie playing',playing)
    if playing['paused'] or not playing['lift'] or (playing['time'] or 0)<=4:
        errors.append('run')
    if not playing['paused']:
        press('暫停影片')
        time.sleep(.65)
        frozen=read()
        trace('Movie paused',frozen)
        time.sleep(.8)
        after=read()
        if not frozen['paused'] or any(after[k]!=frozen[k] for k in ('time','lift','paused')):
            errors.append('pause')
    seek(0)
    sample('rewind',0,0,'red')
    trace('Movie events',driver.js("return JSON.parse(document.documentElement.dataset.fixtureEvents||'[]')"))
    if errors:
        trace('Movie diagnostic',driver.js("""
            const b=document.querySelector('button[aria-label="播放影片"]');
            const r=b?.getBoundingClientRect();
            const hit=r&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            return {markers:document.querySelectorAll('[title^="Cue:"]').length,
                visible:!!hit&&b.contains(hit),hidden:document.hidden,allowed:navigator.userActivation?.hasBeenActive};
        """))
        raise RuntimeError('Movie failed checks '+', '.join(errors))
    trace('Movie pass',True)

def independent_movie(driver,host,trace):
    """Play the identical synthetic file in a visible native video without StagePV."""
    if not host.startswith('http://127.0.0.1:'):
        return
    driver.call('/url',{'url':host+'/safari-check.html'})
    driver.js("""
        const v=document.createElement('video');
        v.muted=true;v.defaultMuted=true;v.playsInline=true;v.controls=true;
        v.style.cssText='display:block;width:95vw;height:50vh';
        document.body.replaceChildren(v);
        v.src='/fixture-rigs.mp4';
        v.addEventListener('error',()=>document.body.dataset.issue=String(v.error.code));
    """)
    time.sleep(3)
    query="""
        const v=document.querySelector('video');
        return {state:v.readyState,paused:v.paused,time:v.currentTime,seek:v.seeking,
                ranges:v.seekable.length,buffer:v.buffered.length,err:v.error?.code||0,
                width:v.videoWidth,warn:document.body.dataset.issue||''};
    """
    trace('Movie standalone',driver.js(query))
    driver.js("""
        const v=document.querySelector('video');v.currentTime=7;
        v.play().catch(e=>document.body.dataset.issue=e.name);
    """)
    time.sleep(3)
    trace('Movie independent',driver.js(query))
    # Repeat the stage's sequence on a plain native player without WebGL.
    # This control never changes the outcome of the failed stage test.
    if not driver.js("const v=document.querySelector('video');v.pause();return v.readyState>=2"):
        return
    for target in (5,7,1,3.6):
        driver.js("document.querySelector('video').currentTime="+str(target))
        time.sleep(1.25)
        trace('Movie reference',driver.js(query))
    driver.js("document.querySelector('video').play().catch(()=>{})")
    time.sleep(2)
    trace('Movie reference',driver.js(query))


def check_recording(driver, host, trace, tone=False, defer_playback=False):
    """On a Mac, exercise the actual dialog and inspect the film in memory."""
    if driver.platform!='mac' or host!='http://127.0.0.1:4321':
        raise RuntimeError('Recording test restricted to the disposable local Mac fixture')
    if not driver.js("""
        if(location.hostname!=='127.0.0.1'||location.pathname!=='/simulation')return false;
        document.querySelector('[aria-label="展開播放列"]')?.click();
        return !!document.querySelector('canvas[data-engine]');
    """):
        raise RuntimeError('Local movie scene was not mounted')
    time.sleep(.6)
    trace('Movie capabilities',driver.js("""
        return {capture:!!HTMLCanvasElement.prototype.captureStream,
            record:!!window.MediaRecorder,mp4:!!window.MediaRecorder?.isTypeSupported('video/mp4'),
            trigger:!!document.querySelector('button[aria-label="錄製舞台"]')};
    """))
    driver.js("""document.querySelector('button[aria-label="錄製舞台"]').click()""")
    for _ in range(24):
        time.sleep(.35)
        if driver.js("""return !!document.querySelector('dialog[open] footer button:last-child:not(:disabled)')"""):
            break
    else:
        raise RuntimeError('Recording settings not ready')
    # Scope the download observer to a disposable test page. No filesystem,
    # network service, customer document or permission prompt is needed.
    driver.js("""
        const script=document.createElement('script');
        script.textContent=`{
            const settings=document.querySelectorAll('dialog[open] select');
            for(const [i,value] of [[1,'720'],[2,'"""+('original' if tone else 'mute')+"""']]){
                settings[i].value=value;
                settings[i].dispatchEvent(new Event('change',{bubbles:true}));
            }
            const click=HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click=function(){
                if(!this.download||!this.href.startsWith('blob:'))return click.call(this);
                HTMLAnchorElement.prototype.click=click;
                const result={},nativeCheck="""+('true' if defer_playback else 'false')+""";
                const mark=()=>document.documentElement.dataset.taken=JSON.stringify(result);
                fetch(this.href).then(r=>r.blob()).then(file=>{
                    result.size=file.size; result.mime=file.type;
                    if(file.size && file.size<16*1024*1024) {
                        const reader=new FileReader();
                        reader.onload=()=>{
                            const data=document.createElement('textarea');
                            data.hidden=true;data.id='local-movie-check';
                            // The MP4 MIME type can contain several comma-separated codecs.
                            data.value=reader.result.slice(reader.result.lastIndexOf(',')+1);
                            document.body.appendChild(data);
                            if(nativeCheck){result.saved=true;mark()}
                        };
                        reader.onerror=()=>{result.error='read';mark()};
                        reader.readAsDataURL(file);
                    }
                    // The local AVFoundation probe will decode the saved file.
                    // Avoid allocating a second decoder as WebGL is resizing.
                    if(nativeCheck){
                        if(!file.size||file.size>=16*1024*1024){result.error='size';mark()}
                        return;
                    }
                    const v=document.createElement('video');
                    v.muted=true; v.playsInline=true; v.preload='auto';
                    v.style.cssText='position:fixed;width:2px;height:2px;top:0;left:0';
                    document.body.appendChild(v);
                    v.onerror=()=>{result.error=v.error?.code||1;mark()};
                    v.onloadedmetadata=()=>{
                        result.seconds=v.duration; result.resolution=[v.videoWidth,v.videoHeight];
                        result.audioTracks=v.audioTracks?.length??null;
                        result.signal=document.querySelector('dialog[open]')?.innerText.includes('已加入影片音軌');
                        v.currentTime=1;
                    };
                    v.onseeked=()=>{
                        const c=document.createElement('canvas'); c.width=160;c.height=90;
                        const ctx=c.getContext('2d'); ctx.drawImage(v,0,0,160,90);
                        const p=ctx.getImageData(0,0,160,90).data,colors=[0,0,0];
                        for(let i=0;i<p.length;i+=4){
                            for(let j=0;j<3;j++)if(p[i+j]>140&&p[i+j]>p[i+(j+1)%3]+65&&p[i+j]>p[i+(j+2)%3]+65)colors[j]++;
                        }
                        if(v.currentTime<5){result.first=colors;v.currentTime=7;}
                        else {result.later=colors;URL.revokeObjectURL(v.src);v.remove();mark()}
                    };
                    v.src=URL.createObjectURL(file);
                }).catch(()=>{result.error='film';mark()});
            };
        }`;
        document.head.appendChild(script);script.remove();
    """)
    time.sleep(.45)
    start=driver.call('/element',{'using':'css selector','value':'dialog[open] footer button:last-child'})
    driver.call('/element/'+start['element-6066-11e4-a52e-4f735466cecf']+'/click',{})
    during=None
    for _ in range(60):
        time.sleep(.7)
        s=driver.js("""
            const c=document.querySelector('canvas[data-engine]'),d=document.documentElement.dataset;
            return {state:d.stageTake||null,dimensions:[c.width,c.height],cursor:getComputedStyle(c).cursor,
                hidden:getComputedStyle(document.querySelector('[aria-label="錄製舞台"]')).visibility==='hidden',
                output:d.taken?JSON.parse(d.taken):null,issue:document.querySelector('dialog[open] [role="status"]')?.textContent};
        """)
        if not during and s.get('state')=='recording':
            during=s
            trace('Movie capture',s)
        if s.get('issue') or (s.get('output') and not s.get('hidden') and not s.get('state')):
            break
    trace('Movie film',s)
    output=s.get('output') or {}
    if not during or not during['hidden'] or during['cursor']!='none' or during['dimensions']!=[1280,720]:
        raise RuntimeError('Mac did not reach the clean recording canvas')
    if defer_playback:
        if not output.get('saved') or s.get('hidden') or s.get('state'):
            raise RuntimeError('The download or client did not finish')
        return
    if output.get('resolution')!=[1280,720] or abs((output.get('seconds') or 0)-10)>.5:
        raise RuntimeError('Mac film has missing or incorrect metadata')
    if not all(n>30 for n in [output['first'][0], output['later'][1], output['later'][2]]):
        raise RuntimeError('Mac recording did not reproduce the test panels')
    if tone and (not output.get('signal') or output.get('audioTracks')==0):
        raise RuntimeError('Missing source signal or audio track')
    trace('Movie recorded',True)
