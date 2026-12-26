// All data is synthetic. Network, Drive, localStorage and Firestore are not used.
const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
require('./offline-store.cjs');
process.env.NEXT_PUBLIC_GDRIVE_WORKER_URL = 'https://media.example.invalid';
global.fetch = () => {throw new Error('Offline test attempted a network request');};
global.window = global;
global.localStorage = {getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
const {useStore: store,applyTimelineFrame} = require('../src/store/useStore.ts');
const {restoreStageProject,beginStageSession,observeProjectEdits} = require('../src/lib/stage-project.ts');
const {mergeFolder,syncGDriveFolder} = require('../src/lib/gdrive-sync.ts');
const {playR2Video,playGDriveVideo,shareStart,missingR2Source} = require('../src/lib/client-playback.ts');
const {webKitPolling} = require('../src/lib/device.ts');
const {clientExample} = require('../src/lib/client-example.ts');
const {clientPatch,clientResult,EditConflict} = require('../src/lib/client-edits.ts');
const {renderModel} = require('../src/lib/render-model.ts');
const marker = {id:'m',time:1,cueId:'go'};
const cue = {id:'go',name:'cue 1',transforms:[],order:1};
const rig = {id:'lift',name:'lift',type:'translation',axis:'y',min:-1,max:3,defaultValue:1};
const drive = {id:'D',driveFileId:'file',folderId:'folder',filename:'folder test.mp4',cueId:'go',timelineCues:[marker],layoutId:'wide'};
const clip = {id:'R',r2_url:'https://example.invalid/a.mp4',filename:'a.mp4',cueId:'go'};
const project = {
    name:'a',stageObjects:[],views:[],cues:[cue],rigs:[rig],nulls:[{id:'pivot'}],
    stageLights:[{id:'blue'}],screenCropRatio:0.3,ambientIntensity:0,perfectRenderEnabled:false,
    liteModeDefault:true,liteModeKeepIds:['floor'],gdriveVideos:[drive],
    contentTextures:[{id:'locked',type:'image',name:'test'},{id:'active'}],
    defaultContentId:'locked',activeContentId:'active',activeViewId:null,
};
beforeEach(()=>store.setState({...store.getInitialState(),...restoreStageProject(project,'admin')},true));

test('client cue save preserves concurrent work and never writes untouched views',()=>{
    const view={id:'front',name:'Front',order:1};
    const base={cues:[cue],views:[view]};
    const other={...cue,id:'new-by-stage',order:1};
    const remote={cues:[{...cue,name:'New title'},other],views:[{...view,name:'Updated'}]};
    const guest={...cue,id:'guest',order:1,rigValues:{lift:2}};
    const local={cues:[cue,guest],views:[view]};
    const patch=clientPatch(base,local,remote);
    assert.deepEqual(patch,{cues:[...remote.cues,{...guest,order:2}]});
    assert.deepEqual(clientPatch(base,base,remote),{});
    assert.equal(clientResult(local,{...local,views:[{...view}]}).views,local.views);
    assert.deepEqual(clientPatch(base,{...base,views:[{...view,name:'New'}]},base),{views:[{...view,name:'New'}]});
    assert.deepEqual(clientPatch(base,{...base,cues:[{...cue,name:'Edited'}]},{cues:[other, {...cue}]}),
        {cues:[other,{...cue,name:'Edited'}]});
    assert.deepEqual(clientPatch(base,local,{cues:[]}),{cues:[guest]});
});

test('two writers editing the same cue or a deleted cue cannot silently overwrite each other',()=>{
    const base={cues:[cue],views:[]};
    const local={...base,cues:[{...cue,name:'local'}]};
    assert.throws(()=>clientPatch(base,local,{cues:[{...cue,name:'remote'}]}),EditConflict);
    assert.throws(()=>clientPatch(base,local,{cues:[]}),EditConflict);
    assert.throws(()=>clientPatch(base,local,{cues:[cue,cue]}),EditConflict);
    assert.deepEqual(clientPatch(base,local,local),{});
});

test('delivery copies are optional and pinned to the original file and named mesh selection',()=>{
    const source='https://example.invalid/a.glb?original=1',file='https://example.invalid/copy.glb?v=2';
    const o={model_path:source,meshNames:['Stage'],renderModel:{source,file,meshNames:['Stage']}};
    assert.equal(renderModel(o).model_path,file);
    assert.equal(o.model_path,source);
    for (const patch of [{model_path:'__box__'},{model_path:source+'2'},{meshNames:['other']},
        {meshIndices:[0]},{renderModel:undefined},{renderModel:{...o.renderModel,file:'https://other.invalid/a.glb'}},
        {renderModel:{...o.renderModel,file:'invalid'}}]) {
        const model={...o,...patch};
        assert.equal(renderModel(model),model);
    }
});

test('editor, client and review restore rig definitions, crop, darkness and locked content',()=>{
    assert.equal(store.getState().mode,'admin');
    assert.equal(store.getState().activeContentId,'active');
    store.setState(restoreStageProject(project,'client'));
    const s = store.getState();
    assert.equal(s.mode,'client');
    assert.equal(s.rigs[0].id,'lift');
    assert.equal(s.nulls[0].id,'pivot');
    assert.equal(s.stageLights[0].id,'blue');
    assert.equal(s.activeContentId,'locked');
    assert.equal(s.liteMode,true);
    assert.equal(s.screenCropRatio,.3);
    assert.equal(s.ambientIntensity,0);
    assert.equal(s.perfectRenderEnabled,false);
    const base=restoreStageProject({name:'older'},'admin');
    assert.deepEqual(base.rigs,[]);
    assert.deepEqual(base.stageLights,[]);
    assert.equal(base.activeContentId,null);
    assert.throws(()=>restoreStageProject({stageObjects:{}},'client'),/Invalid project field/);
});
test('saved Taipei arrangements and equipment flags survive loading and a partial edit',()=>{
    for (const [id,plan] of [['taipei-dome','center'],['taipei-arena','end']]) {
        const data=JSON.parse(JSON.stringify(clientExample(false,id,plan)));
        store.setState(restoreStageProject(data,'admin'));
        const flags={venueStage:false,venueFloor:false,venueOverhead:false,venuePA:false};
        const w=observe();
        store.getState().updateObject('venue',flags);
        w.flush();
        w.dispose();
        assert.equal(w.saves.length,1);
        assert.deepEqual(Object.keys(w.saves[0]),['stageObjects']);
        const saved=JSON.parse(JSON.stringify({...data,...w.saves[0]}));
        for (const role of ['admin','client']) {
            const s=restoreStageProject(saved,role);
            assert.deepEqual(s.stageObjects[0],{...data.stageObjects[0],...flags});
            assert.equal(s.stageObjects[0].venueLayout,plan);
            assert.deepEqual(s.stageObjects.slice(1),data.stageObjects.slice(1));
            assert.deepEqual(s.rigs,data.rigs);
            assert.deepEqual(s.cues,data.cues);
        }
    }
    const old=restoreStageProject(clientExample(false),'client').stageObjects[0];
    assert.equal(old.model_path,'__proc__:tmc');
    assert.equal(old.venueLayout,undefined);
    assert.equal(old.venueStage,undefined);
});
test('a second load invalidates a late loader, unmount or failed load has no writer',async()=>{
    const early=beginStageSession();
    const late=Promise.resolve(null).then(()=>{if(early.current()) store.setState({rigs:[]});});
    const next=beginStageSession();
    early.close();
    await late;
    assert.equal(early.current(),false);
    assert.equal(next.current(),true);
    assert.equal(store.getState().rigs[0],rig);
    next.close();
    assert.equal(next.current(),false);
});
function observe(review=false, write) {
    const session=beginStageSession();
    const saves=[],errors=[];
    const watcher=observeProjectEdits({
        review,current:session.current,
        write:write|| (async patch=>{saves.push(patch);}), onSaved:()=>{},
        onError:e=>errors.push(e),delay:120000,
    });
    return {...session,...watcher,saves,errors};
}
test('no write on load, drag, time tick, animation, selection or project switch',()=>{
    const w=observe();
    w.flush();
    store.getState().setRigValue('lift',3);
    store.getState().setVideoCurrentTime(2);
    store.getState().setSelectedObject('left');
    applyTimelineFrame({stageObjects:[{id:'moved'}],stageLights:[{id:'bright'}]});
    w.flush();
    assert.deepEqual(w.saves,[]);
    store.setState({rigs:[]});
    w.close();
    store.setState(restoreStageProject(project,'client'));
    w.dispose();
    assert.deepEqual(w.saves,[]);
});
test('debounced edits only write changed fields and never the playback pose',()=>{
    const w=observe();
    const moved=[{id:'authored'}];
    store.setState({stageObjects:moved});
    store.setState({rigs:[rig]});
    applyTimelineFrame({stageObjects:[{id:'video'}]});
    store.setState({rigs:[]});
    w.flush();
    w.dispose();
    assert.deepEqual(w.saves,[{stageObjects:moved,rigs:[]}]);
});
test('review writes stay limited to original fields even when controls are visible',()=>{
    const w=observe(true);
    store.setState({cues:[],nulls:[],rigs:[],stageLights:[],screenCropRatio:.5});
    w.dispose();
    assert.deepEqual(w.saves,[{cues:[]}]);
});
test('failed save can be retried with latest user edits',async()=>{
    const writes=[];
    const w=observe(false,async patch=>{writes.push(patch);if(writes.length===1)throw new Error('offline');});
    store.setState({ambientIntensity:.2,rigs:[]});
    w.flush();
    await new Promise(setImmediate);
    assert.equal(w.errors.length,1);
    store.setState({ambientIntensity:0});
    w.flush();
    w.dispose();
    assert.deepEqual(writes[1],{ambientIntensity:0,rigs:[]});
});
test('overlapping saves finish in order and a late failure cannot restore a stale field',async()=>{
    let fail;
    const writes=[];
    const w=observe(false,patch=>{
        writes.push(patch);
        return writes.length===1 ? new Promise((_,reject)=>{fail=reject;}) : Promise.resolve();
    });
    store.setState({ambientIntensity:.3,stageObjects:[{id:'saved'}]});
    w.flush();
    store.setState({ambientIntensity:.04});
    w.flush();
    assert.equal(writes.length,1);
    store.setState({ambientIntensity:.08});
    w.dispose();
    w.close();
    store.setState({ambientIntensity:1,stageObjects:[{id:'other'}]});
    fail(new Error('late'));
    await new Promise(setImmediate);
    assert.deepEqual(writes[1],{ambientIntensity:.08,stageObjects:[{id:'saved'}]});
    assert.equal(w.errors.length,0);
});
test('video timeline wins over auto cue, deleted timeline targets fall back to normal Cue',async()=>{
    await playGDriveVideo(drive);
    assert.equal(store.getState().activeCueId,null);
    assert.equal(store.getState().contentTextures[0].timelineCues[0],marker);
    playR2Video({...clip,timelineCues:[{...marker,cueId:'gone'}]},{keepLibrary:true});
    assert.equal(store.getState().activeCueId,'go');
    assert.equal(store.getState().contentTextures.length,2);
});
test('clicking another video, switching route or pausing live follow cannot resurrect an old selection',async()=>{
    const waiting=playGDriveVideo(drive);
    playR2Video(clip);
    assert.equal(await waiting,null);
    assert.equal(store.getState().activeContentId,'R');
    const stale=playGDriveVideo(drive);
    beginStageSession();
    assert.equal(await stale,null);
    await playGDriveVideo(drive,{autoPlay:false});
    assert.equal(store.getState().videoPlaying,false);
});
test('Drive refresh retains timeline, manual layout, internal ID and original array on a no-op',()=>{
    const same=[drive];
    const details={id:drive.driveFileId,name:drive.filename};
    assert.equal(mergeFolder('folder',[details],same,[cue]).all,same);
    const {all}=mergeFolder('folder',[{...details,name:'other.mp4'},details,{...details,name:'new.mp4'}],same,[cue]);
    assert.equal(all.length,1);
    assert.equal(all[0].layoutId,'wide');
    assert.equal(all[0].id,'D');
    assert.deepEqual(all[0].timelineCues,[marker]);
    const moved=mergeFolder('new',[details],same,[cue]);
    assert.equal(moved.all.length,2);
    assert.notEqual(moved.all[0].id,moved.all[1].id);
    assert.deepEqual(moved.all[1].timelineCues,[marker]);
});
test('out-of-order folder responses and partial failures cannot empty or replace the current list',async()=>{
    const original=global.fetch;
    try {
        let answer;
        global.fetch=()=>new Promise(r=>{answer=r;});
        const stale=syncGDriveFolder('p','old');
        global.fetch=async()=>({ok:true,json:async()=>({videos:[{id:'new',name:'new.mp4'}]})});
        await syncGDriveFolder('p','new');
        const latest=store.getState().gdriveVideos;
        answer({ok:true,json:async()=>({videos:[]})});
        assert.equal(await stale,null);
        global.fetch=async()=>({ok:false,json:async()=>({error:'partial'})});
        await assert.rejects(syncGDriveFolder('p','new'),/partial/);
        assert.equal(store.getState().gdriveVideos,latest);
        assert.equal(store.getState().gdriveFolders.p,'new');
    } finally {global.fetch=original;}
});
test('old covers stay pinned, explicit playlists start in their own folder and URL overrides win',()=>{
    const d={...project,gdriveFolders:{p:'folder'},r2Videos:[clip]};
    assert.deepEqual(shareStart(d,'p',false,null,null),{video:undefined,playFirst:false});
    assert.deepEqual(shareStart(d,'p',true,null,null),{video:undefined,playFirst:true});
    assert.deepEqual(shareStart(d,'p',true,null,'go'),{video:undefined,playFirst:false});
    assert.equal(shareStart(d,'p',true,'R',null).video,clip);
    assert.equal(shareStart(d,'p',true,'file','go').video,drive);
    assert.equal(shareStart(d,'p',true,'D','go').playFirst,false);
    assert.equal(shareStart(d,'p',true,'bad',null).video,undefined);
    assert.equal(shareStart(d,'other',true,null,null).playFirst,false);
    assert.equal(shareStart({...d,defaultContentId:null},'p',true,null,null).video,undefined);
    assert.equal(shareStart({...d,defaultContentId:null},'p',false,null,null).video,clip);
});
test('a historical unbound Drive record must never replace the cover or request /undefined',()=>{
    const old={id:'legacy_drive_file_1234567',name:'cover.png'};
    const d={...project,defaultContentId:null,gdriveVideos:[old,drive]};
    assert.equal(shareStart(d,'p',false,null,null).video,undefined);
    assert.equal(shareStart(d,'p',false,null,'go').video,undefined);
    const explicit=shareStart(d,'p',false,old.id,null).video;
    assert.equal(explicit.driveFileId,old.id);
    assert.equal(explicit.filename,'cover.png');
    assert.equal(old.driveFileId,undefined);
    assert.equal(shareStart({...d,gdriveVideos:[{id:'x',name:'demo'}]},'p',false,'x',null).video,undefined);
});
test('WebKit transport includes mobile, desktop-mode iPad and iOS browsers without changing Chromium',()=>{
    const apple='AppleWebKit/605.1.15 ';
    for (const ua of ['iPhone '+apple+'Mobile/15 Safari/604.1','Macintosh '+apple+'Version/18.1 Safari/605.1.15',
        apple+'CriOS/130.0 Mobile','iPad '+apple+'FxiOS/18.1 Mobile','iPhone '+apple+'EdgiOS/125.0']) assert.equal(webKitPolling(ua),true);
    for(const ua of ['', 'Gecko/20100101 Firefox/130',apple+'Chrome/132.0 Safari/537.36',apple+'Chromium/129.0',
        'Android 13 '+apple+'Mobile',apple+'Edg/125.0',apple+'OPR/110.0']) assert.equal(webKitPolling(ua),false);
});
test('only an explicit R2 missing response triggers fallback, no video download and no stale probes',async()=>{
    const old=global.fetch, controller=new AbortController();
    try {
        let count=0;
        for(const status of [200,206,403,404,405,410,500]) {
            global.fetch=async(url,args)=>{
                assert.equal(args.method,'HEAD');
                assert.equal(args.credentials,'omit');
                assert.equal(args.referrerPolicy,'no-referrer');
                count++;return {status};
            };
            assert.equal(await missingR2Source(clip.r2_url,controller.signal),status===404||status===410);
        }
        assert.equal(count,7);
        assert.equal(await missingR2Source('blob:local',controller.signal),false);
        global.fetch=async()=>{throw new TypeError('offline');};
        assert.equal(await missingR2Source(clip.r2_url,controller.signal),false);
        let cancelled=false;
        global.fetch=(url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>{cancelled=true;reject(new Error('cancelled'));}));
        const pending=missingR2Source(clip.r2_url,controller.signal);
        controller.abort();
        assert.equal(await pending,false);
        assert.equal(cancelled,true);
        assert.equal(await missingR2Source(clip.r2_url,controller.signal),false);
    } finally {global.fetch=old;}
});
test('two independent viewer refreshes agree on new Drive IDs for live follow',()=>{
    const files=[{id:'fresh',name:'new.mp4'}];
    const id=folder=>mergeFolder(folder,files,[drive],[cue]).videos[0].id;
    assert.equal(id('a'),id('a'));
    assert.notEqual(id('a'),id('b'));
});
test('empty, truncated, wrong-folder or flagged Drive responses are non-destructive until an editor confirms',async()=>{
    const original=global.fetch;
    const current=[drive,{...drive,id:'d2',driveFileId:'file2'}];
    const partial=[{id:drive.driveFileId,name:drive.filename}];
    store.setState({gdriveFolders:{p:'folder'},gdriveVideos:current});
    const watcher=observe();
    try {
        let prompts=0;
        const allow=()=>{prompts++;return true;};
        for(const reply of [{videos:[]},{videos:partial},{videos:partial,folder:{id:'other'}},
            {videos:partial,incompleteSearch:true},{videos:partial,nextPageToken:'more'}]) {
            global.fetch=async()=>({ok:true,json:async()=>reply});
            await assert.rejects(syncGDriveFolder('p','folder',{confirmRemoval:allow}),/清單/);
            await assert.rejects(syncGDriveFolder('p','folder',{manual:true}),/清單/);
            assert.equal(store.getState().gdriveVideos,current);
        }
        assert.equal(prompts,0);
        global.fetch=async()=>({ok:true,json:async()=>({videos:partial})});
        const cancel=await syncGDriveFolder('p','folder',{manual:true,confirmRemoval:n=>{assert.equal(n,1);return false;}});
        assert.equal(cancel,null);
        assert.equal(store.getState().gdriveVideos,current);
        watcher.flush();assert.deepEqual(watcher.saves,[]);
        const saved=await syncGDriveFolder('p','folder',{manual:true,confirmRemoval:allow});
        assert.equal(prompts,1);
        assert.equal(saved.videos.length,1);
        assert.equal(saved.videos[0],drive);
        watcher.flush();
        assert.deepEqual(watcher.saves,[{gdriveVideos:[drive]}]);
    } finally {watcher.dispose();global.fetch=original;}
});
test('old built-in work lights remain off, edited spotlights and explicit zero spill are preserved',()=>{
    const all=store.getInitialState().spotLights.map(l=>({...l,enabled:true}));
    const old={stageObjects:[{id:'stage'}],spotLights:all};
    const opening=restoreStageProject(old,'admin');
    assert.equal(opening.ledSpillIntensity,.8);
    assert.equal(opening.stageLights.length,3);
    assert.ok(opening.stageLights.every(l=>!l.enabled));
    const edited=restoreStageProject({...old,ledSpillIntensity:0},'client');
    assert.equal(edited.ledSpillIntensity,0);
    assert.ok(edited.stageLights.every(l=>!l.enabled));
    assert.equal(restoreStageProject({stageObjects:[]},'admin').ledSpillIntensity,.3);
    assert.equal(restoreStageProject({...old,spotLights:all.map(l=>({...l,intensity:9}))},'client').stageLights[0].enabled,true);
    assert.equal(all[0].enabled,true);
});
test('recalling unchanged or removed lights never dirties the project, actual changes still save',()=>{
    const l={id:'lamp',position:[0,4,0],rotation:[0,0,0],intensity:1,color:'#ffffff',enabled:true};
    store.setState({stageLights:[l],cues:[
        {...cue,lightStates:[{...l,id:'unknown'}]},
        {...cue,id:'same',lightStates:[structuredClone(l)]},
        {...cue,id:'changed',lightStates:[{...l,intensity:2}]}
    ]});
    const w=observe();
    store.getState().applyCue('go');store.getState().applyCue('same');w.flush();
    assert.deepEqual(w.saves,[]);
    store.getState().applyCue('changed');w.dispose();
    assert.deepEqual(w.saves,[{stageLights:[{...l,intensity:2}]}]);
});
test('Drive route loads all 213 files across pages, including an empty intermediate page',async()=>{
    const sizes=[100,0,100,13];
    const seen=[];
    const file=require.resolve('../src/lib/drive.ts');
    const getDriveClient=()=>({files:{
        get:async()=>({data:{id:'folder'}}),
        list:async({pageToken,fields})=>{
            assert.match(fields,/nextPageToken/);
            const page=Number(pageToken||'0');
            seen.push(page);
            return {data:{nextPageToken:page<3?String(page+1):undefined,
                files:Array.from({length:sizes[page]},(_,i)=>({id:page+'-'+i,name:'file'+i+'.mp4'}))}};
        },
    }});
    require.cache[file]={loaded:true,exports:{getDriveClient}};
    const {GET}=require('../src/app/api/drive/sync/route.ts');
    const r=await GET(new Request('http://localhost/api/drive/sync?folderId=folder'));
    assert.equal(r.status,200);
    const data=await r.json();
    assert.equal(data.videos.length,213);
    assert.deepEqual(seen,[0,1,2,3]);
});
test('one video callback serves eight independent LED UV windows, seeks refresh all, cleanup releases it',()=>{
    const {connectVideo,currentVideoTexture,VideoTile,subscribeVideo}=require('../src/lib/stage-video.ts');
    class FakeVideo extends EventTarget {
        readyState=0; callbacks=new Map(); id=0;
        requestVideoFrameCallback(callback){this.callbacks.set(++this.id,callback);return this.id;}
        cancelVideoFrameCallback(id){this.callbacks.delete(id);}
    }
    const video=new FakeVideo();
    let changes=0, invalidations=0;
    const off=subscribeVideo(()=>changes++);
    const disconnect=connectVideo(video,()=>invalidations++);
    assert.equal(currentVideoTexture(),null);
    video.readyState=2;
    video.dispatchEvent(new Event('loadeddata'));
    const master=currentVideoTexture();
    const tiles=Array.from({length:8},()=>new VideoTile(master));
    tiles[2].offset.set(.5,.25);
    assert.equal(video.callbacks.size,1);
    assert.equal(new Set(tiles.map(t=>t.source)).size,1);
    assert.equal(tiles[0].offset.x,0);
    assert.equal(tiles[2].offset.x,.5);
    assert.equal(changes,1);
    const version=tiles[0].version;
    video.dispatchEvent(new Event('seeked'));
    for(const t of tiles) {t.update();assert.ok(t.version>version);t.dispose();}
    assert.equal(invalidations,2);
    const [frameId,frame]=video.callbacks.entries().next().value;
    video.callbacks.delete(frameId);
    frame();
    assert.equal(invalidations,3);
    assert.equal(video.callbacks.size,1);
    video.dispatchEvent(new Event('timeupdate'));
    assert.equal(invalidations,3);
    video.dispatchEvent(new Event('pause'));
    assert.equal(invalidations,4);
    disconnect();
    assert.equal(video.callbacks.size,0);
    assert.equal(changes,2);
    assert.equal(currentVideoTexture(),null);
    off();
});
test('a paused WebKit scrub commits one settled LED frame without re-seeking or waking old sources',async()=>{
    const {connectVideo,currentVideoTexture}=require('../src/lib/stage-video.ts');
    const make=()=>Object.assign(new EventTarget(),{readyState:4,paused:true,currentTime:0,seeking:false});
    const wait=()=>new Promise(resolve=>setTimeout(resolve,195));
    const seek=(v,t)=>{ v.currentTime=t; v.dispatchEvent(new Event('seeked')); };
    const paused=make(), regular=make();
    let wakes=0;
    const off=connectVideo(paused,()=>wakes++,true);
    try {
        for(const n of [8,7,3,0])seek(paused,n);
        const before=wakes, master=currentVideoTexture(), version=master.version;
        await wait();
        assert.equal(wakes,before+1);
        assert.equal(master.version,version+1);
        assert.equal(paused.currentTime,0);
        seek(paused,1);
        paused.paused=false;
        const playing=wakes;
        await wait();
        assert.equal(wakes,playing);
        paused.paused=true;
        seek(paused,2);
    } finally { off(); }
    const normal=connectVideo(regular,()=>wakes++,false);
    try {
        seek(regular,1);
        const calls=wakes;
        await wait();
        assert.equal(wakes,calls);
    } finally { normal(); }
});
test('live follow waits for the intended decoder, seeks once, detaches and accounts for a loop',()=>{
    const {watchReadyVideo,livePosition,connectVideo}=require('../src/lib/stage-video.ts');
    const old=Object.assign(new EventTarget(),{readyState:2,currentTime:4});
    const next=Object.assign(new EventTarget(),{readyState:0,currentTime:0});
    let attached=0,detached=0;
    const stopOld=connectVideo(old,()=>{});
    const stop=watchReadyVideo(()=>next,video=>{
        attached++;
        video.currentTime=livePosition(9,true,100,10,2150);
        return ()=>detached++;
    });
    assert.equal(attached,0);
    stopOld();
    const stopNext=connectVideo(next,()=>{});
    next.readyState=2;
    next.dispatchEvent(new Event('loadeddata'));
    next.dispatchEvent(new Event('seeked'));
    assert.equal(attached,1);
    assert.equal(old.currentTime,4);
    assert.ok(Math.abs(next.currentTime-1.05)<1e-9);
    assert.equal(livePosition(10,false,100,10,2100),10);
    assert.equal(livePosition(.18,false,0,5),.18);
    stopNext();
    stop();
    assert.equal(detached,1);
    const off=watchReadyVideo(()=>next,()=>{attached++;});
    off();
    connectVideo(next,()=>{})();
    assert.equal(attached,1);
});
test('opening and closing the example preserves the local project and never persists demo objects',()=>{
    const {previewLocalScene} = require('../src/store/useStore.ts');
    const {clientExample} = require('../src/lib/client-example.ts');
    const saved=global.localStorage.setItem;
    const previous=store.getState();
    let writes=0;
    global.localStorage.setItem=()=>{writes++;};
    try {
        const close=previewLocalScene(restoreStageProject(clientExample(true),'client'));
        store.setState({views:[],rigs:[]});
        close();
        assert.equal(writes,0);
        assert.equal(store.getState(),previous);
    } finally {global.localStorage.setItem=saved;}
});
test('shared projects never overwrite a local draft or each other’s paper figures',()=>{
    const values = new Map();
    const storage = global.localStorage;
    const previous = store.getState();
    const figure={id:'reference',position:[1,2,3],scale:1,color:'#ff4422'};
    const original={...storage};
    Object.assign(storage, {
        getItem:key=>values.get(key)??null,
        setItem:(key,value)=>values.set(key,value),
        removeItem:key=>values.delete(key),
    });
    try {
        const a=beginStageSession('A');
        store.setState(a.restore(project,'client'));
        store.setState({stageObjects:[],rigs:[]});
        assert.equal(values.size,0);
        store.getState().setPaperFigures([figure]);
        assert.deepEqual([...values.keys()],['stagepv:figures:A']);
        const b=beginStageSession('B');
        a.close();
        store.setState(b.restore(project,'client'));
        assert.deepEqual(store.getState().paperFigures,[]);
        b.close();
        assert.equal(store.getState(),previous);
        const again=beginStageSession('A');
        store.setState(again.restore(project,'client'));
        assert.deepEqual(store.getState().paperFigures,[figure]);
        store.getState().clearAllPaperFigures();
        again.close();
        assert.equal(values.size,0);
        assert.equal(store.getState(),previous);
    } finally {
        beginStageSession().close();
        Object.assign(storage,original);
    }
});
test('legacy light presets preserve explicit values and never override a cleared light list',()=>{
    const spot={name:'spot',position:[0,4,1],angle:.5,distance:10,intensity:2,castShadow:false,enabled:true,color:'#ffaabb'};
    const old={name:'old',spotLights:[spot],mainLightAzimuth:0,mainLightElevation:70};
    const saved=restoreStageProject(old,'client');
    assert.equal(saved.stageLights[0].enabled,true);
    assert.deepEqual(saved.stageLights[0].rotation,[0,0,0]);
    assert.equal(saved.mainLightAzimuth,0);
    assert.equal(saved.mainLightElevation,70);
    assert.deepEqual(restoreStageProject({...old,stageLights:[]},'client').stageLights,[]);
    const w=observe();
    store.setState({mainLightAzimuth:30,mainLightElevation:88});
    w.dispose();
    assert.deepEqual(w.saves,[{mainLightAzimuth:30,mainLightElevation:88}]);
    assert.equal(restoreStageProject(project,'client').mainLightAzimuth,45);
});
test('reflection probes refresh for moved, hidden and remapped panels beyond the spill budget',()=>{
    const THREE=require('three');
    const {LedField}=require('../src/lib/led-field.ts');
    const field=new LedField();
    const groups=Array.from({length:6},()=>({group:new THREE.Group(),map:new THREE.Texture(),bounds:new THREE.Box3()}));
    for(const group of groups)field.sources.add(group);
    const parent=new THREE.Group();
    parent.add(groups[5].group);
    assert.equal(field.probeChanged(),true);
    assert.equal(field.probeChanged(),false);
    for(const change of [
        ()=>{parent.position.x=1;},()=>{parent.visible=false;},()=>{parent.visible=true;},
        ()=>{groups[5].map.offset.x=.2;},()=>{groups[5].map.needsUpdate=true;},()=>{field.sources.clear();}
    ]) {
        change();
        assert.equal(field.probeChanged(),true);
        assert.equal(field.probeChanged(),false);
    }
    field.dispose();
});
