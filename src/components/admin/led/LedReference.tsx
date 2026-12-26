'use client';

import { useRef, useState } from 'react';
import { Tool } from './LedTools';
import css from './workbench.module.css';

const imageKey=(id:string)=>'led-layout-bg-'+id;
const alphaKey=(id:string)=>'led-layout-bg-alpha-'+id;

export function readReference(id:string) {
    try {
        const value=localStorage.getItem(imageKey(id)) || '';
        const opacity=Number(localStorage.getItem(alphaKey(id)) ?? '0.4');
        const image=/^data:image\/(png|jpe?g|webp|gif|bmp|avif);base64,/i.test(value) ? value : '';
        return {image,opacity:Number.isFinite(opacity)?Math.max(0,Math.min(1,opacity)):.4};
    } catch { return {image:'',opacity:.4}; }
}

export type Reference = ReturnType<typeof readReference>;
export function LedReference({ id, value, update, notice }:{
    id:string; value:Reference; update:(n:Reference)=>void; notice:(s:string)=>void;
}) {
    const picker=useRef<HTMLInputElement>(null);
    const [busy,setBusy]=useState(false);
    async function load(file?:File) {
        if (!file || busy) return;
        if(!/^image\/(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.type) || file.size>12*1024*1024) {
            return notice('請選擇 12 MB 以內的 PNG、JPEG、WebP 或其他點陣圖片。');
        }
        setBusy(true);
        try {
            const image=await new Promise<string>((resolve,reject)=>{
                const reader=new FileReader();
                reader.onload=()=>resolve(String(reader.result));
                reader.onerror=reject;
                reader.readAsDataURL(file);
            });
            const check=new Image();
            check.src=image;
            await check.decode();
            update({...value,image});
            try {
                if(file.size>3*1024*1024)throw new Error();
                localStorage.setItem(imageKey(id),image);
                notice('已在此裝置載入對位圖，原圖 '+check.naturalWidth+' × '+check.naturalHeight+'。');
            } catch { notice('容量不足或檔案超過 3 MB，對位圖僅供本次編輯使用。'); }
        } catch {notice('無法讀取圖片，請確認檔案。');}
        finally {setBusy(false);}
    }
    return <section className={css.group}>
        <h4>對位參考圖 <small>僅在本機</small></h4>
        <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
            data-testid="led-reference" hidden onChange={e=>{void load(e.target.files?.[0]);e.target.value='';}}/>
        <div className={css.buttons}>
            <Tool icon="image" label="選擇對位圖" disabled={busy} onClick={()=>picker.current?.click()}>
                {busy?'讀取中…':value.image?'更換':'上傳對位圖'}
            </Tool>
            {!!value.image && <Tool label="清除對位圖" onClick={()=>{
                update({...value,image:''});
                try {localStorage.removeItem(imageKey(id));}catch{notice('此瀏覽器無法修改本機儲存。');}
            }}>清除</Tool>}
        </div>
        {!!value.image && <label className={css.slider}>不透明度
            <input type="range" aria-label="對位圖不透明度" min={0} max={1} step={.05} value={value.opacity}
                onChange={e=>{
                    const opacity=e.target.valueAsNumber;
                    update({...value,opacity});
                    try {localStorage.setItem(alphaKey(id),String(opacity));}catch{/* Use current session. */}
                }}/>
            {Math.round(value.opacity*100)}%
        </label>}
    </section>;
}
