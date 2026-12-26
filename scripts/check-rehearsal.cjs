// Synthetic data only. Launch with node scripts/check-rehearsal.cjs.
const assert = require('node:assert/strict');
const {test} = require('node:test');
require('./offline-store.cjs');
const worker = 'https://media.example.invalid';
process.env.NEXT_PUBLIC_GDRIVE_WORKER_URL = worker;
global.fetch = () => { throw new Error('A rehearsal unit test attempted a network request'); };
global.window = global;
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
// The frame reader is pure. Never start Firebase or a video decoder in Node.
require.extensions['.tsx'] = () => { throw new Error('Attempted to mount a component'); };
for (const target of ['../src/lib/firebase.ts','../src/components/canvas/VideoManager.tsx']) {
    const filename = require.resolve(target);
    require.cache[filename] = { id: filename, filename, loaded: true, exports: {} };
}

const {driveStreamUrl, restoreDriveSource, resolveGDriveUrl} = require('../src/lib/gdrive-direct.ts');
const {GET, OPTIONS} = require('../src/app/api/drive/stream/[fileId]/route.ts');
const {recordingShot, registerStageCamera, stageCamera} = require('../src/lib/recording-shot.ts');
const {captureWebKitMirror, driveWebKitCapture, syncWebKitFrame, firstMovingPicture, prepareWebKitCapture, releaseWebKitCapture} = require('../src/lib/webkit-frame.ts');
const {recordingFormat, recordingName, recordingSink} = require('../src/lib/recording-file.ts');
const {stageFrame, localDrive} = require('../src/lib/live-control.ts');
const {livePosition, restorePausedFrame, consumePausedFrame} = require('../src/lib/stage-video.ts');
const {isLive, countViewers, presenterStatus, LEASE_MS} = require('../src/lib/live-session.ts');
const {useStore: store, getProjectStateDefaults} = require('../src/store/useStore.ts');

test('Drive playlist and saved URLs bypass the app while unrelated providers are untouched', async () => {
    const path = '/api/drive/stream/F_id-10';
    const stream = worker+'/stream/F_id-10';
    assert.equal(await resolveGDriveUrl('F_id-10'), stream);
    assert.equal(driveStreamUrl('F_id-10', worker+'/v2/'), worker+'/v2/stream/F_id-10');
    for (const saved of [path, 'https://stagepv.toolbox.zzzhi.art'+path+'?v=1',
        'https://stagepv1.vercel.app'+path+'/', '/api/drive/proxy?fileId=F_id-10']) {
        assert.equal(restoreDriveSource(saved), stream);
    }
    for (const other of [stream,'https://storage.example.invalid'+path,'/api/drive/sync?folderId=A','/upload/a.mp4']) {
        assert.equal(restoreDriveSource(other), other);
    }
    for (const base of ['', '/api', 'https://stagepv.toolbox.zzzhi.art','https://example.vercel.app',
        'http://media.example.invalid','https://media.example.invalid/?a=1']) {
        assert.equal(driveStreamUrl('A',base), null);
    }
    await assert.rejects(resolveGDriveUrl('a/b'));
});

test('legacy byte ranges only get a bodyless redirect, with no server-side download', async () => {
    const request = new Request('https://app.example.invalid/api/drive/stream/A',{headers:{Range:'bytes=1-20'}});
    const legacy = fileId => GET(request, {params:Promise.resolve({fileId})});
    const r = await legacy('A');
    assert.equal(r.status,307);
    assert.equal(r.headers.get('location'),worker+'/stream/A');
    assert.equal(r.body,null);
    assert.equal((await legacy('bad/../id')).status,400);
    assert.equal(OPTIONS().status,204);
});

const media = {id:'D',driveFileId:'file_1',filename:'first.mp4'};
const host = {
    activeContentId:'D', activeCueId:'open', clientLayoutOverride:undefined, activeLedLayoutId:'pair',
    gdriveVideos:[media], videoPlaying:true, rigs:[{id:'lift',type:'translation',min:0,max:2,defaultValue:1}],
    rigValues:{lift:3,unknown:7}, cameraPosition:[2,4,8], videoVolume:.6, contentTextures:[{file_path:worker}],
};
const video = {readyState:4, paused:false, ended:false, currentTime:2.35};

test('the wire frame only shares stage values, never the camera, device settings or URLs', () => {
    assert.deepEqual(stageFrame(host,video),{
        videoId:'D',driveFileId:'file_1',cueId:'open',layoutId:'pair',playing:true,offset:2.35,rigValues:{lift:2},
    });
    assert.equal(stageFrame({...host,clientLayoutOverride:null},video).layoutId,null);
    assert.equal(stageFrame(host,{...video,paused:true}).playing,false);
    assert.equal(stageFrame(host,{...video,readyState:1}).playing,false);
    assert.equal(stageFrame(host,{...video,ended:true}).playing,false);
    const unrelated = stageFrame({...host,activeContentId:'local-only'},video);
    assert.equal(unrelated.playing,false);
    assert.equal(unrelated.videoId,null);
    assert.equal(unrelated.offset,0);
});

test('a paused manual Cue overrides a movie pose until the next seek, even on a repeated recall', () => {
    const before=store.getState();
    const cue={id:'open',transforms:[]};
    const content={id:'D',type:'r2_video',timelineCues:[{cueId:cue.id,time:0}]};
    const frame=()=>stageFrame(store.getState(),{...video,paused:true});
    try {
        store.setState({...getProjectStateDefaults(), ...host, videoPlaying:false, videoCurrentTime:1,
            cues:[cue], contentTextures:[content]});
        const s=store.getState();
        assert.equal(frame().cueId,null);
        s.applyCue('open');
        assert.equal(frame().cueId,'open');
        s.setVideoCurrentTime(1);
        assert.equal(frame().cueId,'open');
        s.setVideoCurrentTime(2.5);
        assert.equal(store.getState().activeCueId,'open');
        assert.equal(frame().cueId,null);
        s.applyCue('open');
        assert.equal(frame().cueId,'open');
        s.setVideoPlaying(true);
        s.setVideoPlaying(false);
        assert.equal(frame().cueId,null);
        s.applyCue('open');
        s.setActiveContent('next');
        s.setActiveContent('D');
        assert.equal(frame().cueId,null);
    } finally {store.setState(before,true)}
});

test('a late follower seeking to the presenter keeps the manual Cue until it acts locally', () => {
    const before=store.getState();
    try {
        store.setState({...getProjectStateDefaults(),liveRole:'following',liveRigHold:true,
            pausedCueId:'held',activeCueId:'held',videoPlaying:false});
        const s=store.getState();
        s.setVideoCurrentTime(4.2);
        assert.equal(store.getState().pausedCueId,'held');
        s.setLiveRole('pausedFollow');
        s.setVideoCurrentTime(7);
        assert.equal(store.getState().pausedCueId,null);
        assert.equal(store.getState().liveRigHold,false);
        assert.equal(getProjectStateDefaults().pausedCueId,null);
    } finally {store.setState(before,true)}
});

test('restoring a recorded pose skips just its decoder echo, never a later seek, new clip or playback', () => {
    const source={}, other={};
    restorePausedFrame(source,2.5);
    assert.equal(consumePausedFrame(other,2.5,false),false);
    assert.equal(consumePausedFrame(source,2.50001,false),true);
    assert.equal(consumePausedFrame(source,2.5,false),false);
    restorePausedFrame(source,2.5);
    assert.equal(consumePausedFrame(source,2.5,true),false);
    restorePausedFrame(source,2.5);
    assert.equal(consumePausedFrame(source,3,false),false);
    assert.equal(consumePausedFrame(source,2.5,false),false);
});

test('a follower resolves its own Drive entry, including older IDs, and refuses a mismatched file', () => {
    const frame = stageFrame(host,video);
    const local = {...media,id:'D2'};
    const guest = {gdriveVideos:[{...media,driveFileId:'unrelated'}, local]};
    assert.equal(localDrive(guest,frame),local);
    assert.equal(localDrive(guest,{...frame,driveFileId:'unknown'}),undefined);
    assert.equal(localDrive(host,{...frame,driveFileId:undefined}),media);
    assert.equal(localDrive(host,{...frame,videoId:null}),undefined);
});

test('live offsets, viewer counts and the owner lease age independently', () => {
    const stamp = ms => ({toMillis:()=>ms});
    const s = {live:true,lease:1,broadcasterId:'presenter',updatedAt:stamp(1000),viewers:{a:stamp(1000),b:stamp(69000)}};
    assert.equal(isLive(s,1000+LEASE_MS-1),true);
    assert.equal(isLive(s,1000+LEASE_MS),false);
    assert.equal(isLive({...s,live:false},70000),false);
    assert.equal(countViewers(s,70000),1);
    assert.equal(livePosition(9.5,true,1000,10,2750),1.25);
    assert.equal(livePosition(9.5,false,1000,10,2750),9.5);
    assert.equal(livePosition(16,false,null,10,5000),10);
});

test('restarting in the same tab tolerates a stale close until the new show is confirmed', () => {
    const s = {live:true,lease:1,broadcasterId:'lead',updatedAt:{toMillis:()=>1000}};
    const closed = {...s,live:false};
    const check = (seen,room,time=1000) => presenterStatus(seen,room,'lead',time);
    assert.equal(check(false,null),'pending');
    assert.equal(check(false,closed),'pending');
    assert.equal(check(false,s,1000+LEASE_MS),'pending');
    assert.equal(check(false,s),'active');
    assert.equal(check(true,s),'active');
    assert.equal(check(true,closed),'ended');
    assert.equal(check(true,s,1000+LEASE_MS),'ended');
    assert.equal(check(true,null),'ended');
    assert.equal(check(true,{...s,broadcasterId:'other'}),'ended');
});

const current = {position:[20,6,3],target:[0,3,-2],fov:42};
const front = {position:[0,5,22],target:[0,5,-18],fov:49};
const side = {id:'side',name:'右側',camera:current};
test('automatic, named, current and explicit shots have distinct semantics', () => {
    const state = {views:[side,{id:'front',name:'正面',camera:front}],stageObjects:[],objectBounds:{}};
    assert.deepEqual(recordingShot(state,'front',current),front);
    assert.deepEqual(recordingShot(state,'current',current),current);
    assert.deepEqual(recordingShot(state,'view:side',current),current);
    state.views[1].camera = {...front,frameAspect:2.4};
    assert.ok(recordingShot(state,'front',current).fov>front.fov);
    state.views[1]={id:'main',name:'主鏡',camera:{...front,position:[1,5,22]}};
    assert.deepEqual(recordingShot(state,'front',current),front);
});

test('an old project with only side views frames its deck and LED, ignoring the venue and floor plan', () => {
    const big = {min:[-200,-50,-200],max:[200,160,200]};
    const stageObjects = ['venues','floor_plan','stage','moving_LED'].map((type,id)=>({id,type,model_path:'stage.glb'}));
    const box = {0:big,1:big,2:{min:[-12,0,-20],max:[12,1,-6]},3:{min:[-8,1,-18],max:[8,11,-18]}};
    const shot = recordingShot({views:[side],stageObjects,objectBounds:box},'front',current);
    assert.deepEqual(shot.target,[0,5.5,-13]);
    assert.equal(shot.position[0],0);
    assert.ok(shot.position[2]>0 && shot.position[2]<40);
    assert.ok((shot.position[2]+6)*Math.tan(20*Math.PI/180)*16/9>12);
});

test('automatic front uses the audience side of a reversed show without editing its saved cameras', () => {
    const alternate = {id:'angle',name:'A',camera:{...current,position:[21,8,-20]}};
    const reverse = {id:'axial',name:'B',camera:{position:[.4,7,-30],target:[.3,9,1],fov:47}};
    const s = {views:[alternate,reverse],stageObjects:[],objectBounds:{}};
    const shot = () => recordingShot(s,'front',current);
    assert.deepEqual(shot(),{position:[.3,7,-30],target:[.3,9,1],fov:47});
    assert.equal(reverse.camera.position[0],.4);
    assert.deepEqual(recordingShot(s,'view:angle',current),alternate.camera);
    // On a two-sided show use the conventional side unless explicitly named.
    s.views.push({id:'third',name:'C',camera:front});
    assert.deepEqual(shot(),front);
    reverse.name='正面';
    assert.deepEqual(shot(),reverse.camera);
    s.views=[alternate];
    assert.ok(shot().position[2]<current.target[2]);
    s.stageObjects=[{type:'stage',id:'deck',model_path:'deck.glb'}];
    s.objectBounds.deck={min:[-5,0,7],max:[5,1,13]};
    assert.ok(shot().position[2]<7);
    s.views=[{...alternate,camera:{...current,position:[25,4,-4]}}];
    assert.ok(shot().position[2]>13);
    s.views=[];
    assert.ok(shot().position[2]>13);
});

test('fit clipped LED edges on an automatic shot only, excluding venue geometry and backstage screens', () => {
    const shot = {position:[0,3,10],target:[0,3,0],fov:34};
    const view = {id:'one',name:'Camera 1',camera:shot};
    const screen = {id:'screen',type:'static_LED',material_id:'emissive'};
    const s = {views:[view],stageObjects:[screen,{...screen,id:'hall',type:'venues'},{...screen,id:'rear'}],
        objectBounds:{screen:{min:[-9,0,0],max:[9,7,0]},hall:{min:[-120,0,0],max:[120,45,5]},
            rear:{min:[-100,0,20],max:[100,20,21]}}};
    const take = (mode='front') => recordingShot(s,mode,shot);
    const fitted = take();
    assert.deepEqual(fitted.position,shot.position);
    assert.ok(fitted.fov>55 && fitted.fov<60);
    assert.deepEqual(take('view:one'),shot);
    assert.deepEqual(take('current'),shot);
    assert.equal(shot.fov,34);
    view.name='FOH';
    assert.deepEqual(take(),shot);
    view.name='Camera 1';
    s.objectBounds.screen={min:[-2,2,0],max:[2,5,0]};
    assert.deepEqual(take(),shot);
    s.objectBounds.screen.max[1]=12;
    assert.ok(take().fov>83);
    s.objectBounds.screen.max[1]=14;
    assert.ok(take().fov>90);
    assert.deepEqual(take().position,shot.position);
    s.objectBounds.screen.max[1]=180;
    assert.equal(take().fov,110);
    assert.deepEqual(take().position,shot.position);
    view.camera={...shot,fov:120};
    assert.deepEqual(take(),view.camera);
});

test('an obsolete camera unmount cannot detach a replacement canvas controller', () => {
    const key = {}, camera = {};
    const old = registerStageCamera(key,{});
    const cleanup = registerStageCamera(key,camera);
    old();
    assert.equal(stageCamera(key),camera);
    cleanup();
    assert.equal(stageCamera(key),undefined);
});

test('prefer H.264/AAC, then WebM, and detect a missing recorder', () => {
    assert.equal(recordingFormat(),null);
    global.HTMLCanvasElement = class {captureStream(){}};
    global.MediaRecorder = {isTypeSupported:()=>true};
    assert.match(recordingFormat().mime,/^video\/mp4;codecs=avc1.*mp4a/);
    global.MediaRecorder.isTypeSupported = s => s.startsWith('video/webm');
    assert.match(recordingFormat().mime,/opus/);
    assert.doesNotMatch(recordingFormat(false).mime,/opus/);
    global.MediaRecorder.isTypeSupported = () => false;
    assert.equal(recordingFormat(),null);
    assert.match(recordingName('01 / main.mp4','mp4'),/^StagePV_01 - main_.*\.mp4$/);
});

test('Safari can choose its MP4 profile without changing Chrome on Mac or the WebM fallback', () => {
    const safari = 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15';
    const chrome = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/146.0.0.0 Safari/537.36';
    const original = global.MediaRecorder, canvas = global.HTMLCanvasElement;
    try {
        global.HTMLCanvasElement = class {captureStream(){}};
        global.MediaRecorder = {isTypeSupported:()=>true};
        for (const audio of [true,false]) {
            assert.deepEqual(recordingFormat(audio,safari),{mime:'video/mp4',ext:'mp4'});
            assert.match(recordingFormat(audio,chrome).mime,/avc1\.4D4028/);
        }
        global.MediaRecorder.isTypeSupported = type => type.startsWith('video/webm');
        assert.equal(recordingFormat(true,safari).ext,'webm');
    } finally { global.MediaRecorder = original; global.HTMLCanvasElement = canvas; }
});

test('Safari only forces a recording frame when animation callbacks stall in a responsive visible tab', () => {
    const names = ['requestAnimationFrame','cancelAnimationFrame','performance','setInterval','clearInterval','document'];
    const before = names.map(k=>Object.getOwnPropertyDescriptor(global,k));
    try {
        let time=0, pending=null, tick, normal=0;
        const drawn=[];
        global.document={hidden:false};
        global.performance={now:()=>time};
        global.requestAnimationFrame=cb=>{assert.equal(pending,null);pending=cb;return 0};
        global.cancelAnimationFrame=id=>{assert.equal(id,0);pending=null};
        global.setInterval=(cb,ms)=>{assert.equal(ms,1000/30);tick=cb;return 42};
        global.clearInterval=id=>{assert.equal(id,42);tick=null};
        const release=driveWebKitCapture(()=>normal++,t=>drawn.push(t));
        const advance=(gap=34)=>{time+=gap;tick()};
        const paint=()=>{const next=pending;pending=null;next()};
        for(let i=0;i<20;i++){advance();paint()}
        assert.equal(normal,20);assert.equal(drawn.length,0);
        for(let i=0;i<30;i++)advance();
        assert.equal(drawn.length,23);
        paint();advance();paint();advance();paint();
        assert.equal(drawn.length,24);
        for(let i=0;i<12;i++)advance(560);
        assert.equal(drawn.length,24);
        global.document.hidden=true;
        for(let i=0;i<10;i++)advance();
        const quiet=normal;
        advance();
        assert.equal(normal,quiet);assert.equal(drawn.length,24);
        global.document.hidden=false;advance();paint();
        assert.equal(normal,quiet+1);
        advance();release();
        assert.equal(pending,null);assert.equal(tick,null);
    } finally {
        names.forEach((name,i)=>before[i]?Object.defineProperty(global,name,before[i]):delete global[name]);
    }
});

test('A stalled Safari capture can copy the final stage without rescaling, leaking a stream or recording a hidden tab', () => {
    const names = ['document','setInterval','clearInterval'];
    const before = names.map(k=>Object.getOwnPropertyDescriptor(global,k));
    try {
        let tick=null,stops=0,shots=0,frames=0,errors=0;
        const gl={RGBA:10,UNSIGNED_BYTE:20,isContextLost:()=>false,
            readPixels(x,y,w,h,a,b,bytes){
                assert.deepEqual([x,y,w,h,a,b],[0,0,2,3,10,20]);
                bytes.set([1,2,3,4,5,6,7,8, 9,10,11,12,13,14,15,16, 17,18,19,20,21,22,23,24]);
            }};
        const canvas={width:2,height:3,isConnected:true,getContext(type){assert.equal(type,'webgl2');return gl}};
        const stream={getVideoTracks:()=>[{requestFrame:()=>shots++,stop:()=>stops++}]};
        const mirror={
            getContext(type){assert.equal(type,'2d');return {
                createImageData(w,h){assert.equal(w*h,6);return {data:new Uint8ClampedArray(w*h*4)}},
                putImageData(pixels,x,y){
                    assert.equal(x+y,0);
                    assert.deepEqual([...pixels.data],[17,18,19,20,21,22,23,24, 9,10,11,12,13,14,15,16, 1,2,3,4,5,6,7,8]);
                    assert.equal(mirror.width,canvas.width);assert.equal(mirror.height,canvas.height);frames++;
            }}},
            captureStream(fps){assert.equal(fps,30);return stream},
        };
        global.document={hidden:false,createElement(type){assert.equal(type,'canvas');return mirror}};
        global.setInterval=(cb,ms)=>{assert.equal(ms,1000/30);tick=cb;return 15};
        global.clearInterval=id=>{assert.equal(id,15);tick=null};
        const job=new AbortController();
        const out=captureWebKitMirror(canvas,job.signal,()=>errors++);
        assert.equal(out,stream);assert.equal(frames,1);
        tick();assert.equal(shots,1);assert.equal(frames,2);
        global.document.hidden=true;
        tick();assert.equal(shots,1);assert.equal(frames,2);
        global.document.hidden=false;
        canvas.width=1280;tick();assert.equal(errors,1);assert.equal(frames,2);
        job.abort();
        assert.equal(tick,null);assert.equal(stops,1);
        assert.equal(mirror.width,1);assert.equal(mirror.height,1);
        assert.equal(canvas.width,1280);assert.equal(canvas.height,3);
        const aborted=captureWebKitMirror(canvas,job.signal,()=>errors++);
        assert.equal(aborted,undefined);assert.equal(tick,null);
    } finally {
        names.forEach((name,i)=>before[i]?Object.defineProperty(global,name,before[i]):delete global[name]);
    }
});

test('WebKit ignores a paused frame-zero echo and cancels its one-shot movie observer', () => {
    let pending, id=0, seen=0;
    const source = {
        requestVideoFrameCallback(cb){ pending=cb; return ++id; },
        cancelVideoFrameCallback(n){ assert.equal(n,id);pending=null; },
    };
    const first=()=>{seen++};
    assert.equal(firstMovingPicture({},first),undefined);
    const release=firstMovingPicture(source,first);
    pending(0,{mediaTime:0});
    assert.equal(seen,0);
    pending(40,{mediaTime:.04});
    assert.equal(seen,1);
    release();
    const cancel=firstMovingPicture(source,first);
    const old=pending;
    cancel();cancel();
    assert.equal(pending,null);
    old(80,{mediaTime:.08});
    assert.equal(seen,1);
});

test('WebKit waits for presentation after resize and releases the pending frame on cancellation', async () => {
    const names = ['requestAnimationFrame','cancelAnimationFrame','performance'];
    const before = names.map(k=>Object.getOwnPropertyDescriptor(global,k));
    try {
        let queued = null, time = 0, requests = 0, started = false;
        global.performance = {now:()=>time};
        global.requestAnimationFrame = cb=>{queued=cb;return 42};
        global.cancelAnimationFrame = id=>{if(id===42)queued=null};
        const controller = new AbortController();
        const ready = prepareWebKitCapture({requestFrame(){requests++}},controller.signal)
            .then(slow=>{started=true;assert.equal(slow,false)});
        time=330;
        queued();queued();await Promise.resolve();
        assert.equal(started,false);
        queued();await ready;
        assert.equal(requests,1);
        assert.equal(queued,null);
        const limited = prepareWebKitCapture(undefined,controller.signal);
        for(let i=0;i<3;i++){time+=997;queued()}
        assert.equal(await limited,true);
        const cancelled = prepareWebKitCapture(undefined,controller.signal);
        queued();queued();queued();
        assert.equal(typeof queued,'function');
        controller.abort();
        await cancelled;
        assert.equal(queued,null);
        await prepareWebKitCapture(undefined,controller.signal);
        assert.equal(queued,null);
    } finally {
        names.forEach((name,i)=>before[i]?Object.defineProperty(global,name,before[i]):delete global[name]);
    }
});

test('WebKit avoids a competing 2D copy while recording but repaints a paused frame on exit', async () => {
    const saved = new Map(['document','MutationObserver','addEventListener','removeEventListener']
        .map(k => [k, Object.getOwnPropertyDescriptor(global,k)]));
    let resize, copies=0, renders=0, disposed=false;
    const dataset={stageTake:'preparing'};
    const handlers={addEventListener(){}, removeEventListener(){}};
    let cleanup;
    try {
        Object.assign(global,handlers);
        global.document={...handlers,hidden:false,documentElement:{dataset},
            createElement:()=>({getContext:()=>({drawImage(){copies++;}})})};
        global.MutationObserver=class {
            constructor(cb){resize=cb;}
            observe(){}
            disconnect(){disposed=true;}
        };
        const frame={...handlers,isConnected:true,width:1280,height:720};
        cleanup=syncWebKitFrame(frame,()=>renders++);
        const settle=()=>new Promise(resolve=>setTimeout(resolve,115));
        await settle();
        assert.deepEqual([copies,renders],[0,1]);
        dataset.stageTake='recording';
        resize();
        await settle();
        assert.deepEqual([copies,renders],[0,2]);
        delete dataset.stageTake;
        releaseWebKitCapture(frame);
        resize();resize();
        await settle();
        assert.deepEqual([copies,renders],[0,3]);
        // The next normal resize still gets its one compositor refresh.
        resize();
        await settle();
        assert.deepEqual([copies,renders],[1,4]);
    } finally {
        cleanup?.();
        for(const [key,desc] of saved) {
            if (desc) Object.defineProperty(global,key,desc);
            else delete global[key];
        }
    }
    assert.equal(disposed,true);
});

test('download uses the actual MIME type and rejects empty recordings', async () => {
    const sink = await recordingSink('shot.mp4',{ext:'mp4',mime:'video/mp4'},false);
    const fail = ()=>assert.fail();
    await assert.rejects(sink.commit('video/mp4'),/沒有輸出錄影資料/);
    for (const text of ['a','b','c']) sink.push(new Blob([text]),fail);
    const file = await sink.commit('video/webm');
    assert.equal(file.name,'shot.webm');
    assert.equal(await file.blob.text(),'abc');
});

test('direct saves write ordered chunks and abort incomplete outputs', async () => {
    const log = [];
    global.showSaveFilePicker = async () => ({name:'chosen.mp4',createWritable: async () => ({
        async write(b) {log.push(await b.text());}, async close(){log.push('closed');}, async abort(){log.push('aborted');},
    })});
    const open = () => recordingSink('out.mp4',{ext:'mp4',mime:'video/mp4;codecs=avc1'},true);
    const sink = await open();
    for(const x of ['a','b','c'])sink.push(new Blob([x]),()=>assert.fail());
    assert.deepEqual(await sink.commit('video/mp4'),{name:'chosen.mp4',size:3});
    const other = await open();
    await other.abort();
    assert.deepEqual(log,['a','b','c','closed','aborted']);
});
