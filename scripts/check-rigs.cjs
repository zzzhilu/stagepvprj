// Offline regression tests for StagePV's editor and client store. No project service.
const assert = require('node:assert/strict');
require('./offline-store.cjs');
const THREE = require('three');
let saved, writes = 0, serializations = 0;
global.window = global;
global.localStorage = {
    getItem() { return saved ?? null; },
    setItem(key, text) { saved = text; writes++; },
    removeItem() { saved = undefined; },
};
let callbacks = new Map(), next = 0;
global.requestAnimationFrame = (fn) => { callbacks.set(++next, fn); return next; };
global.cancelAnimationFrame = (id) => callbacks.delete(id);
const advance = ms => {
    const frame = callbacks;
    callbacks = new Map();
    frame.forEach(fn => fn(performance.now() + ms));
};
const { useStore, getProjectStateDefaults } = require('../src/store/useStore.ts');
const { nullWorldMatrix, nullLocalMatrix, rigDelta, rigVisibility } = require('../src/lib/rig-utils.ts');
const state = useStore.getState;
const put = useStore.setState;
const vec = (x, y=0, z=0) => [x,y,z];
const inst = (x=0) => ({pos:vec(x,2,3),rot:vec(0.2,0.1,-0.4),scale:[1,2,-1]});
const obj = (id='box') => ({id, name:id, type:'prop', model_path:'__box__', material_id:'matteGray', instances:[inst(2),inst(4)]});
const node = (id, x, parentId=null) => ({id, name:id, pos:vec(x,1,2),rot:vec(0.1,x/3,0.3),parentId});
const rig = (id='lift', options={}) => ({id,name:id,targetType:'object',targetId:'box',axis:'y',type:'translation',min:-1,max:4,defaultValue:1,...options});
const matrix = (instance, parentId) => nullWorldMatrix(parentId,state().nulls).multiply(nullLocalMatrix(instance));
function same(a,b) { assert.ok(a.elements.every((v,i)=>Math.abs(v-b.elements[i])<1e-7),'world matrix changed'); }
let failures = 0, total = 0;
function test(label, fn) {
    callbacks.clear();
    useStore.setState({...useStore.getInitialState(),stageObjects:[obj()],nulls:[node('a',4),node('b',-2)],rigs:[rig()]},true);
    try { fn(); console.log('PASS',label); } catch(e){ failures++; console.error('FAIL',label, e.message.slice(0,150)); }
    total++;
}
test('manual limits and invalid input',()=>{
    state().setRigValue('lift',99);
    assert.equal(state().rigValues.lift,4);
    state().setRigValue('lift',NaN);
    state().setRigValue('gone',2);
    assert.deepEqual(state().rigValues,{lift:4});
    state().setRigValue('lift',1.23);
    assert.equal(state().rigValues.lift,1.23);
    state().setRigValue('lift',-8);
    assert.equal(state().rigValues.lift,-1);
});
test('editing the travel constrains both current and reset values',()=>{
    state().setRigValue('lift',4);
    state().updateRig('lift',{max:0.6});
    assert.equal(state().rigs[0].defaultValue,0.6);
    assert.equal(state().rigValues.lift,0.6);
    state().updateRig('lift',{min:1});
    assert.equal(state().rigs[0].min,-1);
    state().updateRig('lift',{max:NaN});
    assert.equal(state().rigs[0].max,0.6);
    state().resetRigValues();
    assert.equal(rigDelta(state().rigs,state().rigValues,'object','box').pos[1],0.6);
});
test('reparenting a Null keeps base pose and blocks cycles',()=>{
    const before = nullWorldMatrix('b',state().nulls);
    state().updateNull('b',{parentId:'a'});
    same(before,nullWorldMatrix('b',state().nulls));
    state().updateNull('a',{parentId:'b'});
    assert.equal(state().nulls[0].parentId,null);
    state().updateNull('b',{parentId:'missing'});
    assert.equal(state().nulls[1].parentId,'a');
});
test('mount, change parent and remove preserve all saved Cue poses and negative scale',()=>{
    const before=matrix(inst(2));
    state().addCue('before');
    const cueId=state().activeCueId;
    state().updateObjectTransform('box',vec(9),vec(0),vec(1,1,1));
    state().setObjectParent('box','b');
    state().setObjectParent('box','a');
    const check=()=>{
        state().applyCue(cueId);
        const o=state().stageObjects[0];
        same(before,matrix(o.instances[0],o.parentId));
        assert.deepEqual(o.instances[0].scale,[1,2,-1]);
    };
    check();
    state().removeNull('a');
    check();
});
test('Cue and transform edits preserve other instances',()=>{
    state().addCue('one');
    state().updateObjectTransform('box',vec(5),vec(0),vec(1,1,1));
    assert.deepEqual(state().stageObjects[0].instances[1],inst(4));
    state().applyCue(state().activeCueId);
    assert.deepEqual(state().stageObjects[0].instances,[inst(2),inst(4)]);
});
test('manual override and subsequent legacy cues cancel stale animation',()=>{
    state().animateRigValues({lift:4},800);
    advance(300);
    const mid=state().rigValues.lift;
    assert.ok(mid > 1 && mid < 4);
    put({cues:[{id:'legacy',name:'legacy',order:0,transforms:[]}]});
    state().applyCue('legacy');
    advance(1000);
    assert.equal(state().rigValues.lift,mid);
    state().animateRigValues({lift:4},800);
    state().setRigValue('lift',0);
    advance(1200);
    assert.equal(state().rigValues.lift,0);
});
test('instant recall rejects stale and bad values',()=>{
    state().animateRigValues({deleted:5,lift:40},0);
    assert.deepEqual(state().rigValues,{lift:4});
    state().animateRigValues({lift:Infinity},0);
    assert.equal(state().rigValues.lift,4);
});
test('delete during animation cleans runtime and Cue snapshots',()=>{
    state().setRigValue('lift',2);
    state().addCue('test');
    state().animateRigValues({lift:4});
    state().removeObject('box');
    advance(900);
    assert.deepEqual(state().rigValues,{});
    assert.deepEqual(state().cues[0].rigValues,{});
    assert.equal(state().rigs.length,0);
});
test('switching projects cannot leak an in-flight transition',()=>{
    state().animateRigValues({lift:4});
    advance(200);
    put({...getProjectStateDefaults(),rigs:[rig()],stageObjects:[obj()]});
    advance(1000);
    assert.deepEqual(state().rigValues,{});
    assert.equal(state().activeCueId,null);
});
test('separate instances and multiple visibility conditions',()=>{
    const rigs=[rig(),rig('x',{instanceIndex:1,axis:'x'}),rig('v1',{type:'visibility'}),rig('v2',{type:'visibility'})];
    const values={lift:2,x:3,v1:1,v2:0};
    assert.deepEqual(rigDelta(rigs,values,'object','box',0).pos,[0,2,0]);
    assert.deepEqual(rigDelta(rigs,values,'object','box',1).pos,[3,0,0]);
    assert.equal(rigVisibility(rigs,values,'object','box',0),false);
    assert.equal(rigVisibility(rigs,values,'object','box',1),null);
});
test('dragging and video time do not serialize persistent project state',()=>{
    state().addCue('initial');
    const count=writes;
    const stringify=JSON.stringify;
    JSON.stringify=(...args)=>{serializations++;return stringify(...args);};
    try {
        for(let i=0;i<200;i++) {
            state().setRigValue('lift',i/100);
            state().setVideoCurrentTime(i);
        }
    } finally { JSON.stringify=stringify; }
    console.log('200 slider moves + 200 clock ticks. JSON serializations:',serializations,'local writes:',writes-count);
    assert.equal(writes,count);
    assert.equal(serializations,0);
    state().updateCue(state().activeCueId);
    const reloaded=JSON.parse(saved).state;
    assert.equal(reloaded.rigValues,undefined);
    assert.equal(reloaded.cues[0].rigValues.lift,1.99);
    assert.equal(reloaded.rigs[0].name,'lift');
});
const {stageTree, ModelMotion, instanceBase, rigSets, gizmoBase} = require('../src/lib/stage-motion.ts');
test('GLB, box, screen and venue share the same pose and visibility',()=>{
    for (const model_path of ['__box__','fixture.glb','__projection_screen__','__proc__:tmc']) {
        const object = {...obj(),model_path};
        const item=stageTree([object],[],false,[]).get(null).regular[0];
        const base=instanceBase(item,0);
        const sets=rigSets([rig(),rig('turn',{type:'rotation',max:360}),rig('vis',{type:'visibility'})],item,0);
        const g=new THREE.Group(), motion=new ModelMotion();
        motion.update(g,base,sets,{lift:2,turn:45,vis:0},0);
        assert.deepEqual(g.position.toArray(),[2,4,3]);
        assert.equal(g.rotation.y,base.rot[1]+Math.PI/4);
        assert.deepEqual(g.scale.toArray(),[1,2,-1]);
        assert.equal(g.visible,false);
        motion.update(g,base,sets,{lift:0,turn:0,vis:1},1/60);
        assert.equal(g.visible,true);
        assert.equal(g.position.y,2);
    }
});
test('Gizmo only commits the edited base component and excludes live offsets',()=>{
    const item=stageTree([obj()],[],false,[]).get(null).regular[0];
    const base=instanceBase(item,0);
    const sets=rigSets([rig()],item,0);
    const g=new THREE.Group();
    new ModelMotion().update(g,base,sets,{lift:3},0);
    g.position.y+=1;
    assert.deepEqual(gizmoBase(base,base,sets,{lift:3},g,'translate'),{...base,pos:[2,3,3]});
});
test('mirroring, filtered models, legacy cycles and linked children',()=>{
    const group=node('hub',1);
    const door={...obj('door'),parentId:'hub',rigMirror:true};
    const handle={...obj('handle'),parentId:'door'};
    const tree=stageTree([door,handle],[group],false,[]);
    assert.deepEqual(tree.get('hub').mirrored.map(v=>v.object.id),['door','handle']);
    const lite=stageTree([door,handle],[group],true,['handle']);
    const linked=lite.get('hub').mirrored[0];
    assert.equal(lite.get('hub').mirrored.length,1);
    assert.deepEqual(instanceBase(linked,0).pos,[4,4,6]);
    const broken=stageTree([],[node('x',1,'y'),node('y',2,'x')],false,[]);
    assert.equal(broken.get(null).children.length,1);
});
test('the first manual Cue after an idle interval glides, while direct positioning and seeks snap',()=>{
    const m=new ModelMotion(), g=new THREE.Group(), sets=[], values={};
    m.update(g,inst(0),sets,values,0);
    const target=inst(10);
    assert.equal(m.update(g,target,sets,values,20),true);
    assert.ok(g.position.x>0 && g.position.x<2,g.position.x);
    for(let i=0;i<150;i++)m.update(g,target,sets,values,1/60);
    assert.equal(g.position.x,10);
    assert.equal(m.update(g,inst(-5),sets,values,1/60,true),false);
    assert.equal(g.position.x,-5);
});
test('a stationary target converges after an isolated Cue and stops requesting frames',()=>{
    const m=new ModelMotion(), g=new THREE.Group(), sets=[], values={};
    m.update(g,inst(0),sets,values,0);
    const goal={...inst(10),rot:vec(0,Math.PI*2,0)};
    let i=0;
    while (m.update(g,goal,sets,values,1/60)) assert.ok(++i<300);
    assert.ok(i>0);
    assert.deepEqual(g.position.toArray(),goal.pos);
    assert.equal(m.update(g,goal,sets,values,1/60),false);
});
const {compileTimeline, timelinePosition, sampleTimeline, firstTimeline} = require('../src/lib/stage-timeline.ts');
const {applyTimelineFrame} = require('../src/store/useStore.ts');
const markers = [{time:7,cueId:'b',duration:2},{time:4,cueId:'deleted'},{time:2,cueId:'a'}];
const cues = [{id:'a',rigValues:{lift:-2}},{id:'b',rigValues:{lift:200}}];
test('one deleted marker, empty override, reversed order, boundary and backward seek', () => {
    const p=compileTimeline(firstTimeline([],undefined,markers),cues);
    assert.equal(p.length,2);
    assert.equal(markers[0].cueId,'b');
    assert.equal(timelinePosition(p,0).b.cue.id,'a');
    assert.equal(timelinePosition(p,6).b.cue.id,'a');
    assert.equal(timelinePosition(p,7).progress,0);
    assert.equal(timelinePosition(p,8).progress,.5);
    assert.equal(timelinePosition(p,9).progress,1);
    assert.equal(timelinePosition(p,2).b.cue.id,'a');
    assert.equal(timelinePosition(p,NaN),null);
});
test('rig-only timeline preserves instances, honors limits, supports same-time switches', () => {
    const p=compileTimeline(markers,cues);
    const q=compileTimeline(markers,[{...cues[0],rigValues:{lift:3}}]);
    const previous=state().stageObjects;
    assert.deepEqual(sampleTimeline(p,state(),8),{rigValues:{lift:1.5}});
    applyTimelineFrame(sampleTimeline(p,state(),10));
    assert.equal(state().rigValues.lift,4);
    assert.equal(state().stageObjects,previous);
    assert.equal(sampleTimeline(p,state(),10),null);
    applyTimelineFrame(sampleTimeline(q,state(),10));
    assert.equal(state().rigValues.lift,3);
    applyTimelineFrame(sampleTimeline(p,state(),0));
    assert.equal(state().rigValues.lift,-1);
});
test('missing legacy tracks leave newer controls untouched', () => {
    const p=compileTimeline(markers,[cues[0],{id:'b'}]);
    assert.equal(sampleTimeline(p,state(),8),null);
    assert.equal(sampleTimeline(p,state(),10),null);
});
test('visible switch snaps during a fade, while dimmer and shortest rotation interpolate', () => {
    const light={id:'L',intensity:0,position:vec(1),rotation:vec(0),color:'#ffffff',enabled:true};
    put({stageLights:[light],rigs:[rig('v',{type:'visibility',min:0,max:1,defaultValue:0})]});
    const p=compileTimeline(markers,cues.map(({id},i)=>({id,
        transforms:[{...inst(i*10),id:'box',rot:vec(i ? -3 : 3)}],
        rigValues:{v:i},
        lightStates:[{...light,intensity:i*8,enabled:!i,color:i?'#444444':'#ffffff'}]})));
    const second=state().stageObjects[0].instances[1];
    const before=writes;
    for(let i=0; i<=50; i++) {
        const patch=sampleTimeline(p,state(),7+i/50);
        if(patch) applyTimelineFrame(patch);
        state().setVideoCurrentTime(i/50);
    }
    assert.equal(writes,before);
    assert.equal(state().stageObjects[0].instances[1],second);
    assert.equal(state().stageObjects[0].instances[0].pos[0],5);
    assert.equal(state().stageObjects[0].instances[0].rot[0],Math.PI);
    assert.equal(state().stageLights[0].intensity,4);
    assert.equal(state().rigValues.v,1);
    applyTimelineFrame(sampleTimeline(p,state(),9));
    assert.equal(state().stageLights[0].enabled,false);
    assert.equal(state().stageLights[0].color,'#444444');
    assert.equal(sampleTimeline(p,state(),9),null);
});
test('drawing, measurement, walk and placement stay exclusive and reset on a new project', () => {
    for (const key of ['Measure','Drawing','PaperFigure','Walk','Measure','Walk','Drawing']) {
        state()['set'+key+'Mode'](true);
        assert.equal(['measure','drawing','paperFigure','walk'].filter(k=>state()[k+'Mode']).length,1);
    }
    put({liveRole:'broadcasting',clientEditMode:true,clientLayoutOverride:'temp',videoCurrentTime:12,cameraStreamActive:true});
    put(getProjectStateDefaults());
    assert.equal(state().clientEditMode,false);
    assert.equal(state().liveRole,'off');
    assert.equal(state().cameraStreamActive,false);
    assert.equal(state().drawingMode,false);
    assert.equal(state().videoCurrentTime,0);
    assert.equal(state().clientLayoutOverride,undefined);
});
function world(id, index=0, cue) {
    const objects = state().stageObjects.map(o => {
        const t = cue?.transforms.find(t=>t.id===o.id);
        return t ? {...o,instances:[t,...o.instances.slice(1)]} : o;
    });
    for (const b of stageTree(objects,state().nulls,false,[]).values()) {
        const p=[...b.regular,...b.mirrored].find(p=>p.object.id===id);
        if (p) return matrix(instanceBase(p,index),p.pivot);
    }
    throw new Error('missing '+id);
}
test('legacy links preserve world poses, including nested children, Cue offsets and rotated Nulls',()=>{
    const truss = {...obj('truss'),parentId:'a',rigMirror:true};
    const door = {...obj('door'),parentId:'truss'};
    const detail = {...obj('detail'),parentId:'door'};
    put({stageObjects:[detail,door,truss,obj('anchor')],cues:[{id:'c',transforms:[
        {id:'truss',...inst(14)},{id:'door',...inst(8)},{id:'detail',...inst(-4)}, {id:'anchor',...inst(3)}]}]});
    const sample=()=>[world('door'),world('detail'),world('detail',1),world('door',0,state().cues[0]),world('detail',0,state().cues[0])];
    const initial=sample();
    const check=()=>sample().forEach((pose,i)=>same(initial[i],pose));
    state().linkObject('truss','detail');
    state().linkObject('door','missing');
    assert.equal(state().stageObjects[2].parentId,'a');
    assert.equal(state().stageObjects[1].parentId,'truss');
    state().linkObject('door','anchor');check();
    state().setObjectParent('door','b');check();
    state().removeNull('b');check();
    state().linkObject('door','truss');check();
    state().linkObject('door',null);check();
    assert.equal(state().stageObjects[0].instances[1].scale[2],-1);
});
test('deleting a linked truss keeps the child, Cue, light and layout consistent',()=>{
    const lamp={id:'lamp',parentId:'box',position:vec(2)};
    put({stageObjects:[{...obj(),parentId:'a',rigMirror:true},{...obj('child'),parentId:'box'}],
        stageLights:[lamp],cues:[{id:'cue',transforms:[{...inst(-9),id:'box'}],lightStates:[{id:'lamp',position:vec(4)}]}],
        liteModeKeepIds:['box','child'],ledLayouts:[{id:'grid',rects:[{objectId:'box'},{objectId:'child'}]}]});
    const initial=world('child'),saved=world('child',0,state().cues[0]);
    const origin = new THREE.Vector3().setFromMatrixPosition(world('box')).add(new THREE.Vector3(2,0,0));
    const savedOrigin = new THREE.Vector3().setFromMatrixPosition(world('box',0,state().cues[0])).add(new THREE.Vector3(4,0,0));
    state().removeObject('box');
    const st=state(),cue=st.cues[0];
    same(initial,world('child'));same(saved,world('child',0,cue));
    assert.equal(st.stageObjects[0].parentId,'a');
    assert.equal(st.stageObjects[0].rigMirror,true);
    assert.deepEqual(st.liteModeKeepIds,['child']);
    assert.deepEqual(st.ledLayouts[0].rects,[{objectId:'child'}]);
    assert.deepEqual(cue.transforms.map(t=>t.id),['child']);
    assert.equal(st.stageLights[0].parentId,undefined);
    assert.ok(origin.distanceTo(new THREE.Vector3(...st.stageLights[0].position))<1e-7);
    assert.ok(savedOrigin.distanceTo(new THREE.Vector3(...cue.lightStates[0].position))<1e-7);
});
test('deleting a Cue interrupts its in-flight animation',()=>{
    put({cues:[{id:'c',transforms:[],rigValues:{lift:3}}]});
    state().applyCue('c');
    advance(300);
    state().removeCue('c');
    const stopped=state().rigValues;
    advance(1000);
    assert.deepEqual(state().rigValues,stopped);
    assert.equal(state().activeCueId,null);
});
test('linked lights follow a rendered rig once and keep their local offset on a gizmo edit',()=>{
    const {followLight,lightPosition}=require('../src/lib/stage-links.ts');
    const g=new THREE.Group(),pivot=new THREE.Group(),model=new THREE.Group(),origin=new THREE.Vector3();
    pivot.position.set(-3,4,2);
    pivot.rotation.y=Math.PI/2;
    model.position.z=5;
    pivot.add(model);
    const lamp={id:'L',parentId:'box',position:vec(2,1,0)};
    followLight(g,lamp,model,origin);
    assert.ok(g.position.distanceTo(new THREE.Vector3(4,5,2))<1e-7);
    g.position.y+=1;
    const local=lightPosition(g.position.toArray(),origin,-1);
    assert.deepEqual(local,[2,2,0]);
    pivot.position.y+=.4;
    pivot.visible=false;
    followLight(g,{...lamp,position:local},model,origin);
    assert.ok(g.position.distanceTo(new THREE.Vector3(4,6.4,2))<1e-7);
    assert.equal(g.visible,false);
    followLight(g,lamp,undefined,origin);
    assert.equal(g.visible,true);
    assert.equal(origin.length(),0);
});
test('light linking and unlinking preserve stored positions and reject missing targets',()=>{
    const lamp={id:'lamp',position:vec(2)};
    put({stageLights:[lamp],cues:[{id:'cue',transforms:[{...inst(4),id:'box'}],lightStates:[lamp]}]});
    state().updateStageLight('lamp',{parentId:'absent'});
    assert.equal(state().stageLights[0],lamp);
    state().updateStageLight('lamp',{parentId:'box'});
    assert.deepEqual(state().stageLights[0].position,[0,-2,-3]);
    assert.deepEqual(state().cues[0].lightStates[0].position,[-2,-2,-3]);
    state().updateStageLight('lamp',{parentId:undefined});
    assert.deepEqual(state().stageLights[0].position,lamp.position);
    assert.deepEqual(state().cues[0].lightStates[0].position,lamp.position);
    state().removeStageLight('lamp');
    assert.equal(state().cues[0].lightStates.length,0);
});
console.log(total-failures,'/',total,'rig checks passed');
process.exitCode=failures ? 1 : 0;
