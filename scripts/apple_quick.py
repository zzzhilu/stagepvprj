"""Read-only diagnostics for a blank public quick preview in Safari."""
import json
import time

STATS = """
const c=document.querySelector('section canvas');
const g=c?.getContext('webgl2');
if(!g)return {stage:!!c};
const state={stage:true,contextLost:g.isContextLost(),error:g.getError(),
    preserved:g.getContextAttributes()?.preserveDrawingBuffer,
    ext:g.getSupportedExtensions()?.filter(s=>/buffer_float|buffer_half|float_blend/.test(s)),
    size:[g.drawingBufferWidth,g.drawingBufferHeight]};
const center=new Uint8Array(32*24*4);
g.readPixels(Math.max(0,(g.drawingBufferWidth>>1)-16),Math.max(0,(g.drawingBufferHeight>>1)-12),32,24,g.RGBA,g.UNSIGNED_BYTE,center);
state.peak=Math.max(...center.filter((_,i)=>i%4!==3));
state.after=g.getError();
return state;
"""

# The helper is restricted to the fixed public example and a fresh test
# session. Collect only numbers, GL logs and application errors.
PROBE = """
(() => {
    const counters={n:0,draws:0,programs:0,errors:[],gl:[],frames:0,raf:0,allocations:[]};
    function frame(){
        counters.raf++;
        if(counters.raf<120)requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    const publish=()=>document.documentElement.dataset.previewStatus=JSON.stringify(counters);
    const report=(v)=>{
        const s=String(v).slice(0,240);
        if(counters.errors.length<6&&!counters.errors.includes(s))counters.errors.push(s);
        publish();
    };
    addEventListener('error',e=>report(e.message));
    addEventListener('unhandledrejection',e=>report(e.reason));
    const proto=WebGL2RenderingContext.prototype;
    const wrap=(key,after)=>{
        const call=proto[key];
        proto[key]=function(...args){
            const result=call.apply(this,args);
            after(this,args); return result;
        };
    };
    for(const k of ['bindBufferBase','bindTexture','texImage2D','bufferData','bufferSubData','texSubImage2D',
        'texStorage2D','texStorage3D','renderbufferStorage','renderbufferStorageMultisample','clear','useProgram']){
        wrap(k,(g,args)=>{
            if(counters.draws>20)return;
            const err=g.getError();
            if(err && counters.allocations.length<6)counters.allocations.push([k,err,args[0]?.constructor.name==='Number'?args[0]:0]);
        });
    }
    wrap('linkProgram',(g,[p])=>{
        counters.programs++;
        if(!g.getProgramParameter(p,g.LINK_STATUS)){
            report(g.getProgramInfoLog(p));
            for(const s of g.getAttachedShaders(p)||[]) if(!g.getShaderParameter(s,g.COMPILE_STATUS))report(g.getShaderInfoLog(s));
        }
    });
    for (const k of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){
        wrap(k,(g)=>{
            counters.draws++;
            if(counters.draws>100)return;
            const frame=g.checkFramebufferStatus(g.FRAMEBUFFER);
            const err=g.getError();
            if(frame!==g.FRAMEBUFFER_COMPLETE || err!==0){
                const s=[counters.draws,frame,err];
                if(counters.gl.length<5)counters.gl.push(s);
            }
            if(!g.getParameter(g.DRAW_FRAMEBUFFER_BINDING))counters.frames++;
        })
    }
    setInterval(()=>{counters.n++;counters.hidden=document.hidden;publish()},700);
    publish();
})()
"""

def diagnose(driver,host,trace,variant='normal'):
    # Use a separate copy of the same public document just for diagnostics.
    driver.call('/url',{'url':host+'/safari-check.html'})
    modifier=''
    if variant=='direct':
        modifier="""
        (()=>{const g=WebGL2RenderingContext.prototype, get=g.getExtension;
            g.getExtension=function(n){return /color_buffer_(half_)?float/i.test(n)?null:get.call(this,n)};
        })();
        """
    if variant=='small':
        modifier="""
        document.addEventListener('DOMContentLoaded',()=>{
            const style=document.createElement('style');
            style.textContent='main section{width:300px!important;height:260px!important}';
            document.head.appendChild(style);
        });
        """
    driver.js("""
        const bootstrap=document.createElement('script');
        bootstrap.textContent="""+json.dumps("""
        fetch('/v2?venue=tmc&gpu=gl',{credentials:'omit'}).then(r=>r.text()).then(html=>{
            history.replaceState({},'','/v2?venue=tmc&gpu=gl');
            document.open();
            document.write(html.replace('<head>','<head><script>'+"""+json.dumps(modifier+PROBE)+"""+'</script>'));
            document.close();
        })""")+""";
        document.body.appendChild(bootstrap);
    """)
    for _ in range(18):
        time.sleep(1)
        stats=driver.js("return JSON.parse(document.documentElement.dataset.previewStatus||'null')")
        if stats and stats.get('n',0)>6 and (stats['errors'] or stats['draws']>60 or stats['gl']):
            break
    trace('Quick diagnostic',[variant,stats])
    trace('Quick buffer',[variant,driver.js(STATS)])
