#!/usr/bin/env node
// Offline only. No network or credentials. Only write to new, explicit paths.
const fs=require('node:fs');
const {parseArgs}=require('node:util');
require('./offline-store.cjs');
const {compileDesign,DESIGN_FILE_LIMIT}=require('../src/lib/design/compile.ts');
const {bindModel}=require('./design-reference.cjs');

function run() {
    const {values,positionals}=parseArgs({allowPositionals:true,options:{
        measure:{type:'string'},map:{type:'string'},out:{type:'string'},plot:{type:'string'},help:{type:'boolean'},
    }});
    if (values.help || positionals.length!==1) {
        console.log('node scripts/stage-design.cjs draft.json [--measure survey.json --map binding.json] [--out new.design.json] [--plot new.plot.json]');
        if(!values.help) process.exitCode=1;
        return;
    }
    if(!!values.measure!==!!values.map) throw new Error('量測與綁定檔須成對使用。');
    const read=(file,limit=DESIGN_FILE_LIMIT)=>{
        if (fs.statSync(file).size>limit) throw new Error('輸入檔超過大小限制。');
        return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
    };
    const source=read(positionals[0]);
    const check=values.measure ? bindModel(source,read(values.measure,50_000_000),read(values.map),!!values.out) : undefined;
    const text=JSON.stringify(source,null,2);
    const {project,bytes,venueName,layoutName,fit,warnings,tracked,formationCount}=compileDesign(text);
    const reference=check?.(project)??[];
    const summary={
        venue:venueName,layout:layoutName,bytes,objects:project.stageObjects.length,
        rigs:project.rigs.length,views:project.views.length,cues:project.cues.length,tracked,formationCount,
        ledLayouts:project.ledLayouts.map(l=>({id:l.id,name:l.name,width:l.canvasWidth,height:l.canvasHeight,
            enabled:l.rects.filter(r=>r.enabled).length,manualOnly:!!l.manualOnly,initial:l.id===project.activeLedLayoutId})),
        plan:fit ? {mmPerPixel:fit.ratio*1000,yawDeg:fit.yaw*180/Math.PI,checkErrorM:fit.errors} : null,
        reference,warnings,
    };
    console.log(JSON.stringify(summary,null,2));
    if(reference.some(r=>!r.ok)) throw new Error('模型比對有落差，請先核對單位、原點、方向與版本。未寫入任何檔案。');
    const outputs=[];
    if(values.out) outputs.push([values.out,text]);
    if(values.plot){
        const {exportArchive}=require('../src/lib/plot/archive.ts');
        outputs.push([values.plot,exportArchive({...project,rigValues:{}})]);
    }
    const paths=new Set();
    for (const [path] of outputs) {
        const full=require('node:path').resolve(path);
        if(paths.has(full)||fs.existsSync(path))throw new Error('輸出檔已存在或重複，請改用新檔名。');
        paths.add(full);
    }
    for(const [path,data] of outputs) fs.writeFileSync(path,data+'\n',{flag:'wx'});
}
try {run()} catch(e){console.error(e.message);process.exitCode=1;}
