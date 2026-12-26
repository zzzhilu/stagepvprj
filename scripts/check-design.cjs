const {test} = require('node:test');
const assert = require('node:assert/strict');
const T = require('three');
require('./offline-store.cjs');
const {compileDesign} = require('../src/lib/design/compile.ts');
const {registerPlan} = require('../src/lib/design/plan.ts');
const {fitFov} = require('../src/lib/design/framing.ts');
const {trussObject} = require('../src/lib/design/truss.ts');
const {trussGeometry} = require('../src/lib/procedural/truss.ts');
const {concertHdri} = require('../src/lib/procedural/concert-hdri.ts');
const {plotSpace} = require('../src/lib/plot/space.ts');
const {exportArchive,readArchive} = require('../src/lib/plot/archive.ts');
const {planBounds}=require('./plan-bounds.cjs');
const {bindModel}=require('./design-reference.cjs');
const example=require('../src/lib/design/arena.design.json');
const compile=(change=()=>{})=>{
    const doc=structuredClone(example);
    change(doc);
    return compileDesign(JSON.stringify(doc));
};
const close=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,a+' != '+b);
const near=(a,b,tol)=>a.forEach((v,i)=>close(v,b[i],tol));

test('linear HDR panorama has finite highlights and dark ground, no asset URL',()=>{
    const tex=concertHdri();
    assert.equal(tex.mapping,T.EquirectangularReflectionMapping);
    assert.equal(tex.type,T.HalfFloatType);
    assert.equal(tex.image.data.byteLength,262144);
    const rgb=[];
    for(let i=0;i<tex.image.data.length;i+=4)rgb.push(T.DataUtils.fromHalfFloat(tex.image.data[i]));
    assert.ok(rgb.every(Number.isFinite));
    assert.ok(Math.max(...rgb)>1 && Math.max(...rgb.slice(0,rgb.length/2))<.01);
    tex.dispose();
});
test('new draft contains only editable compact data and valid Firestore field shapes',()=>{
    const {project:p,bytes,tracked}=compile();
    assert.equal(p.envPreset,'concert');
    assert.equal(p.perfectRenderEnabled,false);
    assert.equal(p.stageLights.length,0);
    assert.ok(bytes<10000);
    assert.equal(p.stageObjects.length,19);
    assert.equal(p.stageObjects.find(o=>o.type==='venues').venueStage,false);
    assert.deepEqual(tracked,['lead','gt','bass','sax']);
    assert.deepEqual(p.ledLayouts[0].rects[0],{objectId:'wall',x:0,y:0,w:3200,h:1280,enabled:true});
    function check(v){
        assert.notEqual(v,undefined);
        if(typeof v==='number')assert.ok(Number.isFinite(v));
        if(Array.isArray(v))assert.ok(!v.some(Array.isArray),'nested Firestore array');
        if(v && typeof v==='object')Object.values(v).forEach(check);
    }
    check(p);
    assert.doesNotMatch(JSON.stringify(p),/https?:|data:|blob:|clientEdit|review|anchorsText/);
    const plot=readArchive(exportArchive({...p,rigValues:{}}));
    assert.equal(plot.stageObjects.length,13);
    assert.equal(plot.cues.length,4);
    assert.ok(plot.stageObjects.every(o=>o.model_path.startsWith('__kit__:')));
});
test('default and custom house layouts are validated, original stage is never silently duplicated',()=>{
    for (const [venue, layouts] of [['tmc',[undefined]],['taipei-dome',['end','standing','near','center','theatre']],['taipei-arena',['end','center']],['tour-hall',[undefined]],['tour-club',[undefined]]]) {
        for (const layout of layouts){
            const {project:p}=compileDesign(JSON.stringify({name:'A',format:example.format,venue,layout}));
            const house=p.stageObjects[0];
            assert.equal(house.model_path,'__proc__:'+venue);
            assert.equal(house.venueLayout,layout);
            if(venue==='tmc')assert.equal(house.venueOverhead,true);
        }
    }
    assert.throws(()=>compile(d=>{d.layout='near'}));
    assert.throws(()=>compile(d=>{d.venue='none'}));
});
test('uniform alignment solves translation, rotation and independent checkpoints without mirroring',()=>{
    const result=compile();
    const main=result.project.stageObjects.find(o=>o.id==='main').instances[0];
    near(main.pos,[0,0,-6.5]);near(main.scale,[22,1.4,13]);
    const p=registerPlan({...example.plan,anchors:[
        {pixel:[100,200],world:[3,-4]},{pixel:[200,200],world:[3,6]},{pixel:[100,260],world:[-3,-4]},
    ]});
    close(p.ratio,.1);close(p.yaw,-Math.PI/2);close(p.residual,0);
    near(p.world([130,180]),[5,-1]);near(p.pixel([5,-1]),[130,180]);
    assert.throws(()=>compile(d=>{d.plan.anchors[2].world[1]=13}),/誤差/);
    assert.throws(()=>compile(d=>{d.plan.anchors[0]=d.plan.anchors[1]}),/太近/);
    assert.throws(()=>compile(d=>{d.plan.size[0]=1}));
    assert.throws(()=>compile(d=>{d.models[0].pixel=[2000,100]}),/超出/);
    assert.throws(()=>compile(d=>{delete d.plan}),/plan/);
});
test('Cue selections restore base positions, mounted drummer follows one moving platform',()=>{
    const {project:p}=compile();
    function live(id){
        const cue=p.cues.find(c=>c.id===id);
        const objects=p.stageObjects.map(o=>{
            const t=cue.transforms.find(t=>t.id===o.id);
            return t?{...o,instances:[t]}:o;
        });
        return plotSpace({...p,stageObjects:objects,rigValues:cue.rigValues});
    }
    near(live('feature').world('drummer').pos,[0,2.95,-8]);
    near(live('feature').world('lead').pos,[1.1,1.4,-1.4]);
    near(live('saxSolo').world('sax').pos,[1.8,1.4,-1.75]);
    near(live('return').world('sax').pos,[6.4,1.4,-4.8]);
    near(live('return').world('lead').pos,[0,1.4,-1.5]);
    near(live('return').world('drummer').pos,[0,1.75,-8]);
    for(const cue of p.cues)assert.equal(cue.transforms.length,4);
    const override=compile(d=>{d.cues[1].moves=[{id:'gt',yaw:45}]}).project.cues[1].transforms.find(t=>t.id==='gt');
    near(override.pos,[-1.6,1.4,-1.7]);close(override.rot[1],Math.PI/4);
});
test('standby and lift positions never leak across a cue with omitted rig keys',()=>{
    const {project:p}=compile(d=>{
        d.rigs.push({id:'hide',name:'Hide',type:'visibility',target:'wall'});
        d.cues[0].rigs.hide=0;
    });
    assert.equal(p.stageObjects.find(o=>o.id==='wall').type,'moving_LED');
    assert.deepEqual(p.cues[0].rigValues,{lift:0,hide:0});
    assert.deepEqual(p.cues.at(-1).rigValues,{lift:0,hide:1});
});
test('ambiguous IDs, duplicate drives, out-of-range motions and cloud content fail before any write',()=>{
    for(const bad of [
        d=>d.clientEditPasswordHash='abc',d=>d.contentTextures=[],d=>d.name='',
        d=>d.models[0].model_path='https://invalid.example',d=>d.models[1].id=d.models[0].id,
        d=>d.models[0].kind='constructor',d=>d.rigs[0].id='__proto__',d=>d.models[0].led=2,
        d=>d.cues[0].formation='missing',d=>d.rigs[0].target='ghost',d=>d.cues[0].rigs.lift=1.21,
        d=>d.cues[0].rigs.ghost=3,d=>d.formations[0].moves.push(d.formations[0].moves[0]),
        d=>d.models[2].on='ghost',d=>d.models[0].on='main',d=>d.rigs.push({...d.rigs[0],id:'bad'}),
        d=>d.views[0].target=d.views[0].eye,d=>d.decks[0].size=[1,1,1],d=>d.trusses[1].y=null,
        d=>d.screens[0].resolution=[120.2,800],d=>d.screens[0].origin=[65530,0],
    ]) assert.throws(()=>compile(bad),undefined,String(bad));
    assert.throws(()=>compileDesign('x'.repeat(1500001)),/1.5/);
    assert.throws(()=>compileDesign('{'),/JSON/);
});
test('truss endpoints, near-vertical runs, and compact parametric bounds',()=>{
    const item=trussObject('t','Side',[1,-1],[4,-5],9,.4,.4);
    const pose=item.instances[0];
    near(pose.pos,[2.5,9,-3]);near(pose.scale,[5,.4,.4]);
    const end=new T.Vector3(2.5,0,0).applyEuler(new T.Euler(...pose.rot)).add(new T.Vector3(...pose.pos));
    near(end.toArray(),[4,9,-5]);
    const g=trussGeometry(...pose.scale);
    assert.ok(g.index.count<5000);
    assert.ok(g.getAttribute('normal').array.every(Number.isFinite));
    close(g.boundingBox.min.x,-.5);close(g.boundingBox.max.x,.5);g.dispose();
    assert.throws(()=>trussObject('t','bad',[0,0],[0,0],8));
});
test('only marked cameras preserve horizontal framing after rotation',()=>{
    for(const aspect of [390/844,820/1180,16/9]){
        assert.equal(fitFov(35,aspect),35);
        const fov=fitFov(35,aspect,1.55);
        close(Math.tan(fov*Math.PI/360)*aspect,Math.tan(35*Math.PI/360)*Math.max(1.55,aspect));
    }
    assert.equal(fitFov(35,0,1.55),35);
});
test('source model vs plan verification rejects drift, name ambiguity and Z convention mismatch',()=>{
    const p=planBounds([[-11,0,-13],[-11,1,0],[11,0,-13],[11,0,0]]);
    const mesh={index:0,name:'Deck',plan:p,min:[-11,0,-13],max:[11,1.4,0]};
    const measure={format:'StagePV.measure.1',flipZ:true,meshes:[mesh]};
    const map={format:'StagePV.reference.1',flipZ:true,scale:1,offset:[0,0,0],yaw:0,tolerance:.02,bindings:[{id:'main',mesh:'Deck',kind:'deck'}]};
    const check=bindModel(structuredClone(example),measure,map,false);
    assert.equal(check(compile().project)[0].ok,true);
    assert.equal(check(compile(d=>{d.decks[0].y=.03}).project)[0].ok,false);
    assert.throws(()=>bindModel(example,measure,{...map,flipZ:false},false));
    assert.throws(()=>bindModel(example,{...measure,meshes:[mesh,mesh]},map,false));
    const seed=structuredClone(example);
    seed.decks.shift();
    const verify=bindModel(seed,measure,map,true);
    assert.equal(verify(compileDesign(JSON.stringify(seed)).project)[0].added,true);
    const theta=28*Math.PI/180;
    const r=planBounds([[-4,0,-.2],[-4,0,.2],[4,0,-.2],[4,0,.2]].map(([x,y,z])=>[
        Math.cos(theta)*x+Math.sin(theta)*z,y,Math.cos(theta)*z-Math.sin(theta)*x,
    ]));
    close(r.yaw,28);close(r.width,8);close(r.depth,.4);
});

const ledSample=require('../src/lib/design/led.design.json');
const multi=(change=()=>{})=>{
    const doc=structuredClone(ledSample);
    change(doc);
    return compileDesign(JSON.stringify(doc));
};
test('two UV variants preserve native resolution, non-square packing, order and author opt-in',()=>{
    const {project:p,bytes}=multi();
    assert.equal(p.ledLayouts.length,2);
    assert.equal(p.activeLedLayoutId,'full');
    assert.ok(!p.autoMatchLedLayout);
    assert.ok(bytes<12000);
    assert.deepEqual(p.ledLayouts[1].rects,[{objectId:'strip',x:7,y:227,w:1856,h:145,enabled:true}]);
    assert.deepEqual(p.stageObjects.find(o=>o.id==='strip').ledResolution,{w:1920,h:150});
    assert.deepEqual(p.ledLayouts[0].rects[1],{objectId:'back',x:320,y:176,w:1280,h:720,enabled:true});
    const {matchLedLayout,singleLedId}=require('../src/lib/led-auto.ts');
    for(const [w,h,id] of [[1920,1200,'full'],[1870,600,'banner'],[935,300,'banner'],
        [1280,720,singleLedId('back')],[320,720,null],[1080,1920,null]]) {
        assert.equal(matchLedLayout(w,h,p.ledLayouts,p.stageObjects),id);
    }
});
test('layout definitions cannot smuggle routes, project flags or unsafe and ambiguous rectangles',()=>{
    for(const change of [
        d=>d.autoMatchLedLayout=true, d=>d.ledLayouts=[], d=>d.screens=[],
        d=>d.ledLayouts[1].id='full',d=>d.ledLayouts[1].name='全場 a',
        d=>d.ledLayouts[1].id='__default__',d=>d.ledLayouts[0].arena={},
        d=>d.ledLayouts[1].canvasWidth=0,d=>d.ledLayouts[1].canvasHeight=1.3,
        d=>d.ledLayouts[1].manualOnly='true',d=>d.ledLayouts[0].rects=[],
        d=>d.ledLayouts[1].rects.push(d.ledLayouts[1].rects[0]),
        d=>d.ledLayouts[1].rects[0].objectId='vocal',d=>d.ledLayouts[1].rects[0].w=1870,
        d=>d.ledLayouts[1].rects[0].x=-1,d=>d.ledLayouts[1].rects[0].h=.5,
        d=>d.ledLayouts[1].rects[0].sourceId='other',d=>d.ledLayouts[1].rects[0].enabled=0,
    ]) assert.throws(()=>multi(change));
});
test('same ratio and blackout variants produce specific handoff hints and manual-only stays selectable',()=>{
    const same=d=>Object.assign(d.ledLayouts[1],{canvasWidth:3840,canvasHeight:2400});
    assert.ok(multi(same).warnings.some(w=>w.includes('比例相同')));
    const manual=multi(d=>{same(d);d.ledLayouts[1].manualOnly=true;});
    assert.ok(manual.project.ledLayouts[1].manualOnly);
    assert.ok(!manual.warnings.some(w=>w.includes('比例相同')));
    const dark=multi(d=>d.ledLayouts[1].rects[0].enabled=false);
    assert.ok(dark.warnings.some(w=>w.includes('黑屏')));
});
test('more than 32 physical LEDs can use an explicit map without inventing a 65k horizontal canvas',()=>{
    const draft=multi(d=>{
        d.screens=Array.from({length:36},(_,i)=>({...d.screens[0],id:'led'+i,resolution:[2048,1080]}));
        d.ledLayouts=[{id:'all',name:'All',canvasWidth:12288,canvasHeight:6480,
            rects:d.screens.map((o,i)=>({objectId:o.id,x:(i%6)*2048,y:Math.floor(i/6)*1080}))}];
    });
    assert.equal(draft.project.ledLayouts[0].rects.length,36);
});
