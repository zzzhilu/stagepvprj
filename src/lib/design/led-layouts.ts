import type { LedLayout } from '@/store/useStore';
import { flag, items, key, num, record, word } from './validate';

function pixel(value:unknown,path:string,min=1) {
    const n=num(value,path,min,32768);
    if(!Number.isInteger(n))throw new Error(path+' 必須是整數像素。');
    return n;
}

// The optional interchange format accepts only source-space rectangles.
// Device routing, remote media and automatic matching stay under author control.
export function designLayouts(value:unknown, base:LedLayout[], warnings:string[]):LedLayout[] {
    if(value===undefined)return base;
    const screens=new Map((base[0]?.rects||[]).map(r=>[r.objectId,r]));
    if(!screens.size)throw new Error('請先在 screens 建立 LED，才能指定 ledLayouts。');
    const ids=new Set<string>(), names=new Set<string>();
    const list=items(value,'ledLayouts',64);
    if(!list.length)throw new Error('ledLayouts 需至少一組，也可省略以使用原生排列。');
    const dimensions=new Set<string>();
    const ratios=new Set<number>();
    let duplicateSize=false, duplicateRatio=false;
    const layouts=list.map((input,i)=>{
        const path='ledLayouts['+i+']';
        const l=record(input,path,'id name canvasWidth canvasHeight rects manualOnly');
        const id=key(l.id,path+'.id'), name=word(l.name,path+'.name',90);
        if(ids.has(id)||names.has(name.toLowerCase())) throw new Error('LED 排列的 ID 與名稱不可重複。');
        ids.add(id);names.add(name.toLowerCase());
        const canvasWidth=pixel(l.canvasWidth,id+'.canvasWidth'), canvasHeight=pixel(l.canvasHeight,id+'.canvasHeight');
        const manualOnly=flag(l.manualOnly,id+'.manualOnly',false);
        const assigned=new Set<string>();
        const rects=items(l.rects,id+'.rects',screens.size).map((item,j)=>{
            const p=id+'.rects['+j+']';
            const r=record(item,p,'objectId x y w h enabled');
            const objectId=key(r.objectId,p+'.objectId');
            const screen=screens.get(objectId);
            if(!screen)throw new Error(p+' 找不到對應的 LED「'+objectId+'」。');
            if(assigned.has(objectId))throw new Error(name+' 重複指定 LED「'+objectId+'」。');
            assigned.add(objectId);
            const x=pixel(r.x,p+'.x',0), y=pixel(r.y,p+'.y',0);
            const w=pixel(r.w===undefined?screen.w:r.w,p+'.w'), h=pixel(r.h===undefined?screen.h:r.h,p+'.h');
            if(x+w>canvasWidth || y+h>canvasHeight)throw new Error(name+' 的 '+objectId+' 取樣框超出畫布。');
            return {objectId,x,y,w,h,enabled:flag(r.enabled,p+'.enabled',true)};
        });
        if(!rects.length)throw new Error(name+' 至少需要一個 LED 取樣框。');
        if(!rects.some(r=>r.enabled)) warnings.push(name+' 沒有任何 LED 開啟，請確認是否需要黑屏。');
        else if(!manualOnly) {
            const size=canvasWidth+'x'+canvasHeight, ratio=canvasWidth/canvasHeight;
            if(dimensions.has(size))duplicateSize=true;
            else if(ratios.has(ratio))duplicateRatio=true;
            dimensions.add(size);ratios.add(ratio);
        }
        return {id,name,canvasWidth,canvasHeight,rects,...(manualOnly?{manualOnly:true}:{})};
    });
    if(duplicateSize||duplicateRatio)warnings.push('有多組 LED 排列的'+(duplicateSize?'尺寸':'比例')+
        '相同。建案後請用檔名或影片指定，或將備用排列設為手動選用。');
    return layouts;
}
