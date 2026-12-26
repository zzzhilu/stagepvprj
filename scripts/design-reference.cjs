// Local-only transfer from named, measured mesh envelopes. A map is explicit:
// neither a name guess nor the material of a mesh can create a moving rig.
const {record, key, word, num, flag, items, xyz, pair}=require('../src/lib/design/validate.ts');
const {TRUSS}=require('../src/lib/design/truss.ts');
const {DECK}=require('../src/lib/stage-kit.ts');
const round = v => Math.round(v*1e6)/1e6;
const rad = v => v*Math.PI/180;
const rotate = (x,z,angle) => [
    x*Math.cos(angle)+z*Math.sin(angle), z*Math.cos(angle)-x*Math.sin(angle),
];

function bindModel(source,measure,mapping,derive) {
    if (measure?.format!=='StagePV.measure.1' || !Array.isArray(measure.meshes))
        throw new Error('請先用 measure-glb.mjs --footprints 產生量測結果。');
    const map=record(mapping,'對照表','format scale yaw offset flipZ tolerance bindings');
    if(map.format!=='StagePV.reference.1' || typeof map.flipZ!=='boolean' || map.flipZ!==measure.flipZ)
        throw new Error('請核對 StagePV.reference.1 的格式與 Z 軸方向。');
    const scale=num(map.scale,'scale',.00001,10000),yaw=num(map.yaw,'yaw',-360,360);
    const [ox,oy,oz]=xyz(map.offset,'offset');
    const tolerance=num(map.tolerance,'tolerance',.001,1);
    const links=items(map.bindings,'bindings',250);
    if(!links.length) throw new Error('請指定要比對的 mesh。');
    const ids=new Set(), indices=new Set(), checks=[];
    for (const v of links) {
        const link=record(v,'binding','id mesh kind name reverse resolution');
        const id=key(link.id,'binding.id');
        const kind=link.kind;
        const group=kind==='deck'?'decks':kind==='truss'?'trusses':kind==='screen'?'screens':null;
        if(!group) throw new Error(id+' 只支援 deck、truss、screen。');
        if(ids.has(id)) throw new Error('重複對照 '+id);
        ids.add(id);
        const matches=measure.meshes.filter(m=>typeof link.mesh==='string'?m.name===link.mesh:m.index===link.mesh);
        if(matches.length!==1) throw new Error(id+' 無法唯一識別 mesh，請用量測報告的 index。');
        const mesh=matches[0];
        if(indices.has(mesh.index)) throw new Error(id+' 與其他物件重複取用同一網格。');
        indices.add(mesh.index);
        const p=mesh.plan;
        if(!p || p.approximate) throw new Error(id+' 不具精確矩形外框，請改由圖面指定。');
        const [cx,cz]=pair(p.center,id+' 外框中心',-1e8,1e8);
        let [x,z]=rotate(cx*scale,cz*scale,rad(yaw));
        x+=ox; z+=oz;
        const bottom=mesh.min[1]*scale+oy, h=(mesh.max[1]-mesh.min[1])*scale;
        const w=p.width*scale, d=p.depth*scale;
        const center=[x,bottom+h/2,z];
        const angle=(num(p.yaw,id+'.yaw',-180,180)+yaw+(flag(link.reverse,'reverse',false)?180:0)+900)%360-180;
        const label={id,name:link.name===undefined?id:word(link.name,id+'.name')};
        const [dx,dz]=rotate(w/2,0,rad(angle));
        let item;
        if (kind==='deck') item={...label,at:[x,bottom,z].map(round),yaw:round(angle),size:[w,h,d].map(round)};
        if (kind==='truss') item={...label,from:[x-dx,z-dz].map(round),to:[x+dx,z+dz].map(round),y:round(center[1]),section:[h,d].map(round)};
        if (kind==='screen') {
            if (d>.3 || d>w*.1) throw new Error(id+' 網格厚度與 LED 平面不符。');
            item={...label,at:center.map(round),yaw:round(angle),size:[w,h].map(round),resolution:pair(link.resolution,id+'.resolution',1,65536)};
        }
        const added=!items(source[group],group,400).some(o=>o.id===id);
        if(added) {
            if(!derive) throw new Error(id+' 草稿中缺少物件。若要生成，請另指定 --out。');
            (source[group]??=[]).push(item);
        }
        checks.push({id,kind,center,angle,w,h,d,added,index:mesh.index});
    }
    if(checks.some(c=>c.added)) {
        (source.review??=[]).push('依 GLB 網格外框重建。請核對不規則輪廓、孔洞、螢幕正面、機關行程及吊掛高度。');
    }
    return project=>checks.map(row=>{
        const {id,kind,angle,w,h,d,center,added,index}=row;
        const obj=project.stageObjects.find(o=>o.id===id);
        const expected=kind==='truss'?TRUSS:kind==='deck'?DECK:'/stage-demo/tile.gltf';
        if(obj?.model_path!==expected) throw new Error(id+' 模型類別不符。');
        const pose=obj.instances[0];
        const actual=[...pose.pos];
        if(kind==='deck')actual[1]+=pose.scale[1]/2;
        function corners(p,width,height,depth,rotation) {
            const points=[];
            for (const a of [-1,1]) for(const b of [-1,1])for(const c of [-1,1]){
                const [xx,zz]=rotate(a*width/2,c*depth/2,rotation);
                points.push([p[0]+xx,p[1]+b*height/2,p[2]+zz]);
            }
            return points;
        }
        // Compare corresponding envelopes even if a 90-degree change swaps
        // width/depth. Screen thickness is intentionally not authored.
        const a=corners(center,w,h,kind==='screen'?0:d,rad(angle));
        const b=corners(actual,pose.scale[0],pose.scale[1],kind==='screen'?0:pose.scale[2],pose.rot[1]);
        const distance=(aa,bb)=>Math.max(...aa.map(p=>Math.min(...bb.map(q=>Math.hypot(...p.map((v,i)=>v-q[i]))))));
        const delta=Math.max(distance(a,b),distance(b,a));
        const facing=kind!=='screen'||Math.cos(pose.rot[1]-rad(angle))>0;
        return {id,index,added,cornerErrorM:round(delta),facing,ok:delta<=tolerance && facing};
    });
}
module.exports={bindModel};
