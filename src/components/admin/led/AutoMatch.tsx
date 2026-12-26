'use client';

import { useState } from 'react';
import { useStore } from '@/store/useStore';
import { inspectLedMatch, singleLedLayout } from '@/lib/led-auto';

export function AutoMatch() {
    const enabled=useStore(s=>s.autoMatchLedLayout);
    const setEnabled=useStore(s=>s.setAutoMatchLedLayout);
    return <div className="pt-2 text-xs border-t border-white/10">
        <label className="flex items-center justify-between gap-2 cursor-pointer py-1 text-gray-200">
            <span>Drive 自動配對 UV</span>
            <input type="checkbox" role="switch" className="accent-emerald-400 w-4 h-4" data-testid="led-auto"
                checked={!!enabled} onChange={e=>setEnabled(e.target.checked)}/>
        </label>
        <p className="text-[11px] text-gray-400 leading-relaxed mt-1">
            {enabled ? '影片指定與檔名優先。再比對尺寸、比例與單面 LED。無法判斷時使用預設 UV。' :
                '啟用後，沒指定排列的 Drive 影片與圖片會依尺寸或比例配對。只讀播放器已取得的尺寸。'}
        </p>
        {enabled && <CheckMatch/>}
    </div>;
}

function CheckMatch() {
    const layouts=useStore(s=>s.ledLayouts);
    const objects=useStore(s=>s.stageObjects);
    const [w,width]=useState('');
    const [h,height]=useState('');
    const {id,reason}=inspectLedMatch(+w,+h,layouts,objects);
    const layout=layouts.find(l=>l.id===id) ?? singleLedLayout(id,objects);
    const explanation=reason==='conflict' ? '有多個符合的排列或螢幕。請用檔名或影片指定排列。' :
        reason==='multiple-faces' ? '這個 LED 有多個實例，無法只點亮一面。' : '沒有符合的尺寸或比例。';
    return <details className="text-gray-300 mt-2">
        <summary className="cursor-pointer text-emerald-200">試算無檔名指定的畫面</summary>
        <div className="flex items-center gap-2 mt-2">
            <input type="number" min="1" max="65536" value={w} onChange={e=>width(e.target.value)}
                className="text-white bg-gray-900 rounded px-2 py-1.5 w-0 flex-1" placeholder="1920" aria-label="試算寬度"/>
            ×
            <input type="number" min="1" max="65536" value={h} onChange={e=>height(e.target.value)}
                className="text-white bg-gray-900 rounded px-2 py-1.5 w-0 flex-1" placeholder="1200" aria-label="試算高度"/>
        </div>
        <p role="status" className="pt-1 text-[11px]">{+w>0 && +h>0 ?
            layout ? (reason==='exact'?'尺寸相符':'比例相符')+'，預計套用「'+layout.name+'」' :
                '使用預設 UV。'+explanation : '輸入像素寬高，不會切換影片。'}</p>
        <p className="mt-2 text-[11px] text-gray-400 leading-relaxed">
            先比對畫布尺寸、單屏原生尺寸，再比對畫布與單屏比例。同一順位有多個結果時回到預設 UV。可在編輯器選一片 LED 設定原生解析度。
        </p>
    </details>;
}
