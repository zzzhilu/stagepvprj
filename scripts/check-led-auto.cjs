// Local synthetic data only. Run with node scripts/check-led-auto.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./offline-store.cjs');
const worker = 'https://media.example.invalid';
process.env.NEXT_PUBLIC_GDRIVE_WORKER_URL = worker;
global.fetch = () => { throw new Error('No second media request is allowed'); };
global.window = global;
let local;
global.localStorage = { getItem: () => null, setItem: (_,v) => { local = JSON.parse(v).state; }, removeItem() {} };
require.extensions['.tsx'] = () => { throw new Error('Unexpected UI module in an offline routing test'); };
for (const path of ['../src/lib/firebase.ts','../src/components/canvas/VideoManager.tsx']) {
    const filename = require.resolve(path);
    require.cache[filename] = { id:filename,filename,loaded:true,exports:{ getTimelineVideo:() => null } };
}

const { useStore, getProjectStateDefaults, rectToUv } = require('../src/store/useStore.ts');
const { singleLedId, singleLedLayout, matchLedLayout, matchLayoutByFilename, resolveClientLayout } =
    require('../src/lib/led-auto.ts');
const { startLedSelection } = require('../src/lib/led-auto-playback.ts');
const { restoreStageProject, observeProjectEdits, beginStageSession } = require('../src/lib/stage-project.ts');
const { watchVideoSize, connectVideo } = require('../src/lib/stage-video.ts');
const { stageFrame, followStage } = require('../src/lib/live-control.ts');

const screen = (id,w,h,other={}) => ({ id, name:id, type:'static_LED', ledResolution:{ w,h }, ...other });
const layout = (id,canvasWidth,canvasHeight,other={}) => ({
    id, name:id, canvasWidth, canvasHeight,
    rects:[{ objectId:'main', x:0,y:0,w:canvasWidth,h:canvasHeight,enabled:true }], ...other,
});
const wide=layout('wide',3840,1080), all=layout('all',4096,2048);
const full=layout('full',3840,2160), imported=layout('catalog',1920,1080,{manualOnly:true});
const main=screen('main',1920,1080), side=screen('side',600,800,{type:'moving_LED'});
const movie={ id:'clip',driveFileId:'sample_A',filename:'first.mp4' };
const texture={ id:movie.id,file_path:worker+'/stream/'+movie.driveFileId,name:movie.filename,type:'r2_video' };
const state=useStore.getState;
const reset=(patch={})=>useStore.setState({
    ...getProjectStateDefaults(),stageObjects:[main,side],ledLayouts:[all,wide,imported],activeLedLayoutId:wide.id,
    activeContentId:'clip',gdriveVideos:[movie],contentTextures:[texture],autoMatchLedLayout:true,...patch,
});
const never = () => { throw new Error('This route must not subscribe to metadata'); };
function observe() {
    let send;
    const stop=startLedSelection('clip',(_,onSize)=>{send=onSize;return ()=>{};});
    assert.equal(typeof send,'function');
    return { send,stop };
}

test('designed exact mapping, native exact, designed ratio and native ratio in that order',()=>{
    const choose=(w,h)=>matchLedLayout(w,h,[wide,full,all,imported],[main,side]);
    assert.equal(choose(3840,2160),'full');
    assert.equal(choose(1920,1080),singleLedId('main'));
    assert.equal(choose(1280,720),'full');
    assert.equal(choose(300,400),singleLedId('side'));
    assert.equal(choose(400,300),null);
    assert.equal(matchLedLayout(1920,1080,[layout('designed',1920,1080)],[main]),'designed');
});

test('ties at each layer are final even if a lower layer has one possible match',()=>{
    const duplicate=screen('other',1920,1080), quad=layout('quad',7680,4320);
    assert.equal(matchLedLayout(1920,1080,[layout('a',1920,1080),layout('b',1920,1080)],[main]),null);
    assert.equal(matchLedLayout(1920,1080,[full],[main,duplicate]),null);
    assert.equal(matchLedLayout(1280,720,[full,quad],[main]),null);
    assert.equal(matchLedLayout(1280,720,[],[main,duplicate]),null);
    assert.equal(matchLedLayout(3840,2160,[full],[main,duplicate]),'full');
    assert.equal(matchLedLayout(1920,1080,[full],[{...main,instances:[{},{}]}]),null);
    assert.equal(matchLedLayout(1920,1080,[{...imported,id:singleLedId(main.id)}],[main]),null);
});

test('portrait and landscape rounding is bounded in both pixels and relative error',()=>{
    assert.equal(matchLedLayout(854,480,[full],[{...main,ledResolution:undefined}]),'full');
    assert.equal(matchLedLayout(480,854,[layout('v',1080,1920)],[{...main,ledResolution:undefined}]),'v');
    assert.equal(matchLedLayout(1920,1079,[full],[{...main,ledResolution:undefined}]),'full');
    assert.equal(matchLedLayout(1920,1078,[full],[{...main,ledResolution:undefined}]),null);
    assert.equal(matchLedLayout(1280,720,[layout('tiny',15,9)],[{...main,ledResolution:undefined}]),null);
    assert.equal(matchLedLayout(1000,1000,[wide],[main]),null);
    for (const value of [-1,0,0.5,NaN,Infinity,undefined]) {
        assert.equal(matchLedLayout(value,1080,[full],[main]),null);
        assert.equal(matchLedLayout(1920,value,[full],[main]),null);
    }
});

test('manual-only, placeholder, disabled and non-LED destinations cannot claim a size match',()=>{
    const invalid=[imported,layout('empty',1920,1080,{rects:[]}),
        layout('muted',1920,1080,{rects:[{objectId:'main',w:1920,h:1080,enabled:false}]})];
    assert.equal(matchLedLayout(1920,1080,invalid,[main]),singleLedId('main'));
    assert.equal(matchLedLayout(1920,1080,invalid,[{...main,type:'prop'}]),null);
    assert.equal(matchLayoutByFilename('Song_Catalog_07.mp4',[imported]),null);
    assert.equal(matchLayoutByFilename('song_LEDp10_08.mp4',[layout('p1'),layout('p10')]),'p10');
    assert.equal(matchLayoutByFilename('song_LEDp10_08.mp4',[layout('p1')]),null);
});

test('explicit assignment including original UV, then filename, then measured size',()=>{
    const named={...texture,name:'01_wide_demo.mp4'};
    for (const [assignment,expected] of [['__default__',null],[imported.id,imported.id],[undefined,wide.id],
        ['removed-layout',null],[singleLedId(main.id),null]]) {
        reset({gdriveVideos:[{...movie,layoutId:assignment}],contentTextures:[named]});
        startLedSelection('clip',never);
        assert.equal(state().clientLayoutOverride,expected);
    }
    reset({contentTextures:[{...texture,name:'01_catalog.mp4',width:1,height:1}]});
    const {send,stop}=observe();
    send(1920,1080);
    assert.equal(state().clientLayoutOverride,singleLedId('main'));
    stop();
});

test('local projection bypasses the Drive single-screen choice and restores it when the stream closes',()=>{
    reset();
    const {send,stop}=observe();
    send(1920,1080);
    const choice=resolveClientLayout(state());
    assert.equal(choice.id,singleLedId(main.id));
    useStore.setState({cameraStreamActive:true,cameraStreamMode:'screen'});
    assert.equal(resolveClientLayout(state()),wide);
    assert.equal(stageFrame(state(),null).layoutId,choice.id);
    state().setCameraStreamActive(false);
    assert.equal(resolveClientLayout(state()),choice);
    stop();
});

test('legacy all/follow policy stays intact outside opt-in Drive, including local files with the same name',()=>{
    reset({autoMatchLedLayout:false});
    startLedSelection('clip',never);
    assert.equal(state().clientLayoutOverride,'all');
    reset({autoMatchLedLayout:false,ledLayouts:[wide]});
    startLedSelection('clip',never);
    assert.equal(state().clientLayoutOverride,undefined);
    assert.equal(resolveClientLayout(state()),wide);
    reset({contentTextures:[{...texture,file_path:'blob:local'}]});
    startLedSelection('clip',never);
    assert.equal(state().clientLayoutOverride,'all');
    reset({contentTextures:[{...texture,file_path:'https://other.example.invalid/stream/sample_A'}]});
    startLedSelection('clip',never);
    assert.equal(state().clientLayoutOverride,'all');
    reset();
    const {send,stop}=observe();
    send(1000,1000);
    assert.equal(state().clientLayoutOverride,null);
    assert.equal(resolveClientLayout(state()),null);
    stop();
});

test('a unique native screen works with no saved layouts and creates exactly one full-frame rect',()=>{
    reset({ledLayouts:[],activeLedLayoutId:null});
    const {send,stop}=observe();
    send(300,400);
    const result=resolveClientLayout(state());
    assert.equal(result.id,singleLedId('side'));
    assert.equal(resolveClientLayout(state()),result);
    assert.deepEqual(result.rects,[{objectId:'side',x:0,y:0,w:600,h:800,enabled:true}]);
    assert.deepEqual(rectToUv(result.rects[0],result.canvasWidth,result.canvasHeight),{repeat:[1,1],offset:[0,0]});
    assert.equal(result.rects.some(r=>r.objectId==='main'),false);
    assert.deepEqual(state().ledLayouts,[]);
    assert.equal(state().activeLedLayoutId,null);
    assert.equal(singleLedLayout(singleLedId('absent'),[main]),null);
    state().setClientLayoutOverride(null);
    assert.equal(resolveClientLayout(state()),null);
    assert.equal(state().clientSingleLedLayout.id,result.id);
    state().setClientLayoutOverride(result.id);
    assert.equal(resolveClientLayout(state()).id,result.id);
    state().setAutoMatchLedLayout(false);
    assert.equal(state().clientSingleLedLayout,null);
    assert.equal(state().clientLayoutOverride,undefined);
    stop();
});

test('late metadata cannot undo manual choices even for an identical null value',()=>{
    for (const choice of [null,undefined,'wide',imported.id]) {
        reset();
        const {send,stop}=observe();
        state().setClientLayoutOverride(choice);
        send(1920,1080);
        assert.equal(state().clientLayoutOverride,choice);
        stop();
    }
    reset();
    const {send,stop}=observe();
    send(1920,1080);
    state().setClientLayoutOverride('wide');
    send(300,400);
    assert.equal(state().clientLayoutOverride,'wide');
    stop();
});

test('disconnected, replaced, different-session and camera metadata cannot claim a new source',()=>{
    for (const change of [
        () => useStore.setState({activeContentId:'other'}),
        () => useStore.setState({contentTextures:[{...texture,file_path:worker+'/stream/other'}]}),
        () => useStore.setState({cameraStreamActive:true}),
        () => state().setAutoMatchLedLayout(false),
        () => beginStageSession().close(),
    ]) {
        reset();
        const {send,stop}=observe();
        change();
        send(1920,1080);
        assert.equal(state().clientLayoutOverride,null);
        stop();
    }
    reset();
    const {send,stop}=observe();
    stop();
    send(1920,1080);
    assert.equal(state().clientLayoutOverride,null);
});

test('watch the existing video before data and after attachment, without making a decoder',()=>{
    const video=Object.assign(new EventTarget(),{readyState:0,videoWidth:0,videoHeight:0});
    const events=[];
    const monitor=watchVideoSize(()=>video,(w,h)=>events.push([w,h]));
    const release=connectVideo(video,()=>{},false);
    assert.deepEqual(events,[]);
    Object.assign(video,{readyState:1,videoWidth:3840,videoHeight:1080});
    video.dispatchEvent(new Event('loadedmetadata'));
    assert.deepEqual(events,[[3840,1080]]);
    const late=watchVideoSize(()=>video,(w,h)=>events.push([w,h]));
    late();
    video.videoWidth=1920;
    video.dispatchEvent(new Event('resize'));
    release();
    video.dispatchEvent(new Event('resize'));
    monitor();
    assert.deepEqual(events,[[3840,1080],[3840,1080],[1920,1080]]);
});

test('an image using the same Drive playback route accepts only published pixel metadata',()=>{
    for (const type of ['image','gif']) {
        reset({contentTextures:[{...texture,type,width:.5,height:.5}]});
        const {send,stop}=observe();
        send(0,0);
        assert.equal(state().clientLayoutOverride,null);
        send(3840,1080);
        assert.equal(state().clientLayoutOverride,'wide');
        stop();
    }
});

test('host and viewer share only an ID and a late local decoder cannot undo the live frame',()=>{
    reset({contentTextures:[{...texture,type:'image'}]});
    const {send,stop}=observe();
    send(1920,1080);
    const frame=stageFrame(state(),null);
    assert.equal(frame.layoutId,singleLedId('main'));
    assert.equal(JSON.stringify(frame).includes('rects'),false);
    assert.equal(JSON.stringify(frame).includes(worker),false);
    state().setLiveRole('following');
    startLedSelection('clip',never);
    global.document=new EventTarget();
    const sync=followStage('fixture',()=>{});
    try {
        sync.update({...frame,broadcasterId:'leader'});
        assert.equal(resolveClientLayout(state()).id,frame.layoutId);
        sync.update({...frame,broadcasterId:'leader',layoutId:'wide'});
        assert.equal(state().clientLayoutOverride,'wide');
        sync.update({...frame,broadcasterId:'leader',layoutId:singleLedId('absent')});
        assert.equal(state().clientLayoutOverride,'wide');
        state().setLiveRole('pausedFollow');
        send(600,800);
        assert.equal(state().clientLayoutOverride,'wide');
    } finally {
        sync.dispose(); stop(); delete global.document;
    }
});

for (const review of [true,false]) test((review?'review':'editor') + ' saves only the opt-in boolean, never runtime UVs',async()=>{
    reset({autoMatchLedLayout:false});
    const changes=[];
    const observer=observeProjectEdits({ review,current:()=>true,write:async patch=>changes.push(patch),
        onSaved(){}, onError:e=>{throw e;} });
    state().setAutoMatchLedLayout(true);
    const {send,stop}=observe();
    send(1920,1080);
    stop();
    observer.flush();
    await Promise.resolve();
    assert.deepEqual(changes,[{autoMatchLedLayout:true}]);
    observer.dispose();
    assert.equal(local.autoMatchLedLayout,true);
    for(const key of ['clientLayoutOverride','clientLayoutRevision','clientSingleLedLayout']) {
        assert.equal(Object.hasOwn(local,key),false);
    }
});

test('old and malformed projects reset to the legacy path',()=>{
    const legacy={stageObjects:[],contentTextures:[]};
    for (const flag of [undefined,null,false,'true',1,true]) {
        const restored=restoreStageProject({...legacy,autoMatchLedLayout:flag},'client');
        assert.equal(restored.autoMatchLedLayout,flag===true);
        assert.equal(restored.clientLayoutOverride,undefined);
        assert.equal(restored.clientSingleLedLayout,null);
    }
});

test('do not automatically route to removed or non-emissive surfaces, support legacy model LED materials',()=>{
    const onlySide={...side,ledResolution:undefined};
    assert.equal(matchLedLayout(3840,2160,[full],[onlySide]),null);
    assert.equal(matchLedLayout(1920,1080,[full],[{...main,material_id:'steel'}]),null);
    assert.equal(matchLedLayout(1920,1080,[],[{...main,type:'prop',material_id:'emissiveMesh'}]),singleLedId('main'));
    assert.equal(matchLedLayout(1870,600,[layout('banner',1870,600)],[main]),'banner');
    assert.equal(matchLedLayout(935,300,[layout('banner',1870,600)],[main]),'banner');
});

test('opt-in accepts whole multi-token layout names after the two legacy passes',()=>{
    const combined=layout('全場 A',1920,1200);
    const clip={...texture,name:'01_全場_A_開場.mp4'};
    const old=layout('開場',1280,720);
    reset({ledLayouts:[combined],contentTextures:[clip]});
    startLedSelection('clip',never);
    assert.equal(state().clientLayoutOverride,combined.id);
    assert.equal(matchLayoutByFilename(clip.name,[combined]),null);
    assert.equal(matchLayoutByFilename(clip.name,[combined,old],true),old.id);
    assert.equal(matchLayoutByFilename('04_全場-AB.mp4',[combined],true),null);
    assert.equal(matchLayoutByFilename('04_全場-A.mp4',[{...combined,manualOnly:true}],true),null);
});
