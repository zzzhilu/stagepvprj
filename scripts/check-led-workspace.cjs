// Local scene definitions only. No Firebase, GPU, browser or project files required.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./offline-store.cjs');
const { applyView, bindOldRect, splitLinked, checkBoard, importLayout, mapArena, screens, toArena, uniqueLayoutName, viewOf } =
    require('../src/lib/led-workspace.ts');

const panel=(id,name,w,h)=>({id,name,native:{w,h}});
const panels=[panel('main','Main_LED',1280,720),panel('left','左翼',320,720),panel('right','右翼',320,720)];
const rect=(x,y,w,h)=>({x,y,w,h});
const first={...rect(0.125,60.25,1280,720),enabled:true,sourceId:'9223372036854775801',
    screen:'Screen A',screenWidth:2048,screenHeight:1024,output:rect(10.5,20.5,1260,700),name:'Ｍａｉｎ-ＬＥＤ'};
const second={...first,sourceId:'9223372036854775802',name:'左翼',screen:'Screen B',enabled:false,
    ...rect(1280,60,320,720),output:rect(30,0,320,720)};
const third={...second,sourceId:'9223372036854775803',name:'Unmapped',...rect(1600,60,320,720)};
const parsed={canvasWidth:1920,canvasHeight:1080,slices:[first,second,third]};
const source={xml:'fixture only',parsed,filename:'preset.xml'};
const names={main:'Main_LED',left:'左翼',right:'右翼'};
const load=()=>importLayout(source,['main','left',''],'fixture','Test');

test('map unique normalized names before unique native sizes, do not guess ambiguous panels',()=>{
    assert.deepEqual(mapArena(parsed.slices,panels),{ids:['main','left','right'],reasons:['名稱','名稱','唯一尺寸']});
    assert.deepEqual(mapArena([third],panels).ids,['']);
    assert.deepEqual(mapArena([first,first],panels).ids,['','']);
    assert.deepEqual(mapArena([{...first,name:'unknown'},{...second,name:'Main LED'}],panels).ids,['','main']);
    assert.deepEqual(mapArena([second],[panels[1],{...panels[1],id:'dup'}]).ids,['']);
});

test('new imports are opt-in, omit raw XML, and refuse empty, mismatched or duplicate bindings',()=>{
    const l=load();
    assert.equal(l.manualOnly,true);
    assert.equal(l.rects.length,2);
    assert.equal(l.rects[1].enabled,false);
    assert.equal(l.rects[0].arena.sourceId,first.sourceId);
    assert.equal(JSON.stringify(l).includes(source.xml),false);
    assert.equal(uniqueLayoutName(' Test ',[l,{name:'TEST 2'}]),'Test 3');
    for(const ids of [[],['','',''],['main','left'],['main','main','']]){
        assert.throws(()=>importLayout(source,ids,'fixture','Test'));
    }
});

test('editing one output keeps the input and all other screens intact, preserving original subpixels',()=>{
    const l=load();
    assert.deepEqual([...screens(l).keys()],['Screen A','Screen B']);
    const view=viewOf(l,'Screen A');
    assert.equal(view.canvasWidth,2048);
    assert.equal(view.rects.length,1);
    assert.equal(view.rects[0].x,11);
    assert.equal(l.rects[0].x,0);
    const edit=applyView(l,'Screen A',[{...view.rects[0],x:90},{...l.rects[1],x:91}],names);
    assert.equal(viewOf(edit,'Screen A').rects[0].x,90);
    assert.equal(viewOf(edit,null).rects[0].x,0);
    assert.equal(edit.rects[1],l.rects[1]);
    const copy=toArena(edit,names,source);
    assert.equal(copy.slices[0].x,first.x);
    assert.equal(copy.slices[0].output.x,90);
    assert.equal(copy.slices[2],third);
    assert.deepEqual(toArena(l,names,source).slices,parsed.slices);
    const virtual=toArena(l,names);
    assert.equal(virtual.slices.length,2);
    assert.equal(virtual.slices[0].sourceId,undefined);
});

test('locked sides reject accidental drag and copy refuses foreign bindings',()=>{
    const l=load(), row=l.rects[0];
    row.arena.inputLocked=row.arena.outputLocked=true;
    const box={...row,x:712};
    assert.equal(applyView(l,null,[box],names).rects[0],row);
    assert.equal(applyView(l,'Screen A',[box],names).rects[0],row);
    assert.throws(()=>toArena({...l,rects:[...l.rects,row]},names,source));
    assert.throws(()=>toArena({...l,rects:[{...row,arena:undefined}]},names,source));
});

test('overlap report excludes disabled faces, touching edges and missing output screens',()=>{
    const l=load();
    assert.deepEqual(checkBoard(l),{enabled:1,outside:[],overlaps:new Set()});
    const [a,b]=l.rects;
    b.enabled=true;
    assert.equal(checkBoard(l).overlaps.size,0);
    b.x=-1;
    const check=checkBoard(l);
    assert.deepEqual(check.outside,[b]);
    assert.deepEqual(check.overlaps,new Set([a.objectId,b.objectId]));
    assert.equal(checkBoard(viewOf(l,'Screen A')).overlaps.size,0);
});

test('unlinked legacy rectangles are retained verbatim and can be rebound without touching other screens',()=>{
    const l=load(), stale={...l.rects[1],objectId:'removed',y:5000,enabled:true};
    l.rects.push(stale);
    const {placed,missing}=splitLinked(l,names);
    assert.deepEqual(missing,[stale]);
    assert.equal(checkBoard(placed).outside.length,0);
    const moved=applyView(l,null,placed.rects.map(r=>({...r,x:80})),names);
    assert.equal(moved.rects[2],stale);
    assert.equal(bindOldRect(moved,'removed','left',names),moved);
    assert.equal(bindOldRect(moved,'removed','nonexistent',names),moved);
    assert.equal(bindOldRect(moved,'left','right',names),moved);
    const reassigned=bindOldRect(moved,'removed','right',names);
    assert.deepEqual(reassigned.rects[2],{...stale,objectId:'right'});
    assert.equal(reassigned.rects[0],moved.rects[0]);
    assert.equal(splitLinked(reassigned,names).missing.length,0);
});
