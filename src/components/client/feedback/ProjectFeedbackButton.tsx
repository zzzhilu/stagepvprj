'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useProjectFeedback } from './useProjectFeedback';
import { Icon } from './Icon';

// The dashboard can contain many projects. Fetch only the card being opened.
export function ProjectFeedbackButton({ projectId }: { projectId:string }) {
    const [open,setOpen] = useState(false);
    const { settings, busy, error, toggle, refresh } = useProjectFeedback(projectId,open);
    return <div className="mt-2 text-xs">
        <button type="button" data-testid="feedback-settings" aria-expanded={open}
            className="w-full flex items-center justify-center gap-1.5 rounded-lg py-2 px-2 cursor-pointer text-gray-200 border border-gray-600/60 hover:bg-white/5"
            onClick={() => setOpen(!open)}>
            <Icon name="comment" size={14}/>影片留言設定
            {settings && open && <span className={settings.enabled ? 'text-emerald-300' : 'text-gray-400'}>
                · {settings.enabled ? '已開放' : '已關閉'}</span>}
            <Icon name="chevron" size={14} style={{transform:open ? 'rotate(180deg)' : ''}}/>
        </button>
        {open && <div className="mt-2 border border-gray-700 rounded-lg p-3 bg-slate-950/45 text-gray-300 leading-5">
            <p>開放後，持有這個專案分享連結的人，可以署名查看、回覆及畫記 Google Drive 影片。</p>
            {error ? <p className="text-amber-200 mt-2" role="status">{error} <button type="button"
                className="underline cursor-pointer" onClick={refresh}>更新設定</button></p> :
                !settings ? <p role="status">讀取中…</p> :
                    settings.canAuthor ? <div className="mt-3 flex gap-2 items-center">
                        <button type="button" data-testid="feedback-project-toggle" disabled={busy}
                            onClick={toggle} className={settings.enabled ?
                                'px-3 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg cursor-pointer' :
                                'px-3 py-2 bg-emerald-700 hover:bg-emerald-600 rounded-lg text-white font-semibold cursor-pointer'}>
                            {settings.enabled ? '關閉留言' : '開放留言'}
                        </button>
                        {settings.enabled && <Link href={'/share/' + projectId + '?playlist=gdrive'} prefetch={false}
                            className="ml-auto text-emerald-200 hover:underline">查看留言與置頂說明 ↗</Link>}
                    </div> : <p className="text-amber-200">請重新登入管理後台。</p>}
        </div>}
    </div>;
}
