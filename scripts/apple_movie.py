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

def check_movie(driver, host, trace):
    # Only in a fresh automation profile. Never load an existing project, log
    # in, contact a storage provider or replace an existing user's work.
    local=host.startswith('http://127.0.0.1:')
    movie='' if local else base64.b64encode(movie_bytes()).decode()
    trace('Movie source','http-range' if local else 'blob')
    driver.call('/url',{'url':host+'/safari-check.html'})
    created=driver.js("""
        if(localStorage.getItem('stage-preview-storage')!==null)return false;
        const scene="""+json.dumps(movie_scene())+""";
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
        n=read()['clicks']
        # The compact bar can expand after the browser finishes the command.
        time.sleep(.25)
        read()
        ref=driver.call('/element',{'using':'css selector','value':'button[aria-label="'+text+'"]'})
        driver.call('/element/'+ref['element-6066-11e4-a52e-4f735466cecf']+'/click',{})
        time.sleep(.3)
        selector=json.dumps('button[aria-label="'+text+'"]')
        if read()['clicks']==n and driver.platform!='mac':
            pos=driver.js('const b=document.querySelector('+selector+'); if(!b)return null;'+"""
                const r=b.getBoundingClientRect(),x=Math.round(r.x+r.width*.5),y=Math.round(r.y+r.height*.5);
                return b.contains(document.elementFromPoint(x,y))?{x,y}:null;
            """)
            if pos:
                try:
                    driver.call('/actions',{'actions':[{'id':'touch','type':'pointer','parameters':{'pointerType':'touch'},
                        'actions':[{'type':'pointerMove','duration':0,'origin':'viewport',**pos},
                                   {'type':'pointerDown','button':0},{'type':'pause','duration':80},
                                   {'type':'pointerUp','button':0}]}]})
                    time.sleep(.3)
                except RuntimeError:
                    trace('Movie touch','unavailable')
        if read()['clicks']==n:
            trace('Movie missed',text)
            time.sleep(.25)
            driver.js('document.querySelector('+selector+').click()')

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
        if (playing['time'] or 0)>4.5:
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
