'use client';

import { useState, useEffect, useRef } from 'react';
import { EditConflict } from '@/lib/client-edits';
import { useStore } from '@/store/useStore';
import { startLive, getClientId, BusyLive, endLive } from '@/lib/live-session';
import { currentFrame } from '@/lib/live-control';
import { sha256Hex } from '@/lib/client-auth';
import { stageSessionId } from '@/lib/stage-project';
import { ProjectService } from '@/lib/project-service';

/**
 * 客戶簡易後台入口(share 頁右上角小齒輪)。
 * 點擊 → 輸入密碼(SHA-256 比對專案雜湊,無明文)→ 啟動編輯模式。
 * 編輯模式:cue 可改名/新增/更新機關值、視角可新增/改名;「儲存」僅部分更新
 * 允許的欄位(cues/views),絕不全量覆蓋專案。驗證狀態記於 sessionStorage。
 */
export function ClientEditGate({ projectId }: { projectId: string }) {
    const clientEditPasswordHash = useStore((s) => s.clientEditPasswordHash);
    const clientEditMode = useStore((s) => s.clientEditMode);
    const setClientEditMode = useStore((s) => s.setClientEditMode);
    const cues = useStore((s) => s.cues);
    const views = useStore((s) => s.views);
    const baseline = useRef({ cues, views });
    const admin = useStore(s => s.mode === 'admin');
    useEffect(() => {
        if (admin && !clientEditMode) baseline.current = { cues, views };
    }, [admin, clientEditMode, cues, views]);

    const [showModal, setShowModal] = useState(false);
    const [pw, setPw] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [starting, setStarting] = useState(false);
    const liveRole = useStore(s => s.liveRole);
    const [saved, setSaved] = useState<{ cues: typeof cues; views: typeof views; time: string } | null>(null);
    const savedAt = saved && saved.cues === cues && saved.views === views ? saved.time : null;

    const sessionKey = `stagepv_client_edit_${projectId}`;

    // session 內已驗證過則自動恢復編輯模式
    useEffect(() => {
        if (!clientEditPasswordHash) return;
        try {
            if (sessionStorage.getItem(sessionKey) === clientEditPasswordHash) {
                setClientEditMode(true);
            }
        } catch {}
    }, [clientEditPasswordHash, sessionKey, setClientEditMode]);

    // 未設定密碼 → 不顯示入口
    if (!clientEditPasswordHash || liveRole === 'broadcasting') return null;

    const handleVerify = async () => {
        const owner = stageSessionId();
        const hash = await sha256Hex(pw);
        if (owner !== stageSessionId() || clientEditPasswordHash !== useStore.getState().clientEditPasswordHash) return;
        if (hash === clientEditPasswordHash) {
            setClientEditMode(true);
            try { sessionStorage.setItem(sessionKey, hash); } catch {}
            setShowModal(false); setPw(''); setError('');
        } else {
            setError('密碼錯誤');
        }
    };

    const handleExit = () => {
        setClientEditMode(false);
        try { sessionStorage.removeItem(sessionKey); } catch {}
    };

    const handleSave = async () => {
        if (!clientEditMode || saving) return;
        const owner = stageSessionId();
        setSaving(true);
        try {
            const merged = await ProjectService.saveClientEdits(projectId, baseline.current, { cues, views }, clientEditPasswordHash);
            if (owner !== stageSessionId()) return;
            const current = useStore.getState();
            // A slow network response must not replace edits made while saving.
            const next = {
                cues: current.cues === cues ? merged.cues : cues,
                views: current.views === views ? merged.views : views,
            };
            baseline.current = next;
            if (current.clientEditMode) {
                useStore.setState({
                    ...(current.cues === cues && { cues: next.cues }),
                    ...(current.views === views && { views: next.views }),
                });
            }
            setSaved({ ...next, time: new Date().toLocaleTimeString() });
        } catch (error) {
            if (owner === stageSessionId()) alert(error instanceof EditConflict
                ? '這個 Cue、視角或編輯權限已由其他人變更。本次沒有覆寫資料，請先記下調整，再重新開啟專案。'
                : '儲存失敗，請檢查網路後重試。');
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            {/* 右上角齒輪(小) */}
            <div className="stage-edit-controls absolute top-4 right-4 z-40 pointer-events-auto flex items-center gap-2" data-ui-element>
                {clientEditMode && (
                    <>
                        <span role="status" className="stage-edit-status text-[10px] text-amber-300 bg-black/60 backdrop-blur px-2 py-1 rounded-full border border-amber-400/30">
                            ✏️ 編輯模式{savedAt ? ` · 已儲存 ${savedAt}` : saved ? ' · 尚未儲存' : ''}
                        </span>
                        <button
                            onClick={handleSave}
                            disabled={saving}
                            className="text-[11px] bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black font-semibold px-3 py-1.5 rounded-full"
                        >{saving ? '儲存中…' : '儲存'}</button>
                        <button
                            onClick={async () => {
                                if (starting || !useStore.getState().clientEditMode) return;
                                const owner = stageSessionId();
                                const id = getClientId();
                                setStarting(true);
                                try {
                                    await startLive(projectId, id, () => {
                                        if (stageSessionId() !== owner || !useStore.getState().clientEditMode) throw new Error('Closed');
                                        return currentFrame();
                                    });
                                    if (stageSessionId() !== owner) {
                                        await endLive(projectId, id);
                                        return;
                                    }
                                    useStore.getState().setLiveRole('broadcasting');
                                    setClientEditMode(false);
                                } catch (error) {
                                    if (stageSessionId() === owner) alert(error instanceof BusyLive
                                        ? '已有主控正在直播。可從上方跟隨觀看，或等對方結束直播。'
                                        : '未啟動直播，請檢查網路和專案權限。');
                                } finally { setStarting(false); }
                            }}
                            disabled={starting}
                            title="用 Google Drive 同步 LED、播放時間、Cue 與機關，保留每個人的鏡位和音量"
                            className="text-[11px] bg-red-600 hover:bg-red-500 text-white font-semibold px-3 py-1.5 rounded-full"
                        ><span className="flex items-center gap-1.5">
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                                <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
                                <path d="M7.8 16.2a6 6 0 010-8.4M16.2 7.8a6 6 0 010 8.4M4.9 19.1a10 10 0 010-14.2M19.1 4.9a10 10 0 010 14.2" />
                            </svg>{starting ? '連線中' : '直播'}</span></button>
                    </>
                )}
                <button
                    onClick={() => clientEditMode ? handleExit() : setShowModal(true)}
                    title={clientEditMode ? '退出編輯模式' : '客戶編輯(需密碼)'}
                    className={`w-8 h-8 rounded-full flex items-center justify-center backdrop-blur-md transition-colors ${clientEditMode ? 'bg-amber-500/80 text-black' : 'bg-black/50 text-white/70 hover:text-white hover:bg-black/70'}`}
                >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                        <circle cx="12" cy="12" r="3" />
                    </svg>
                </button>
            </div>

            {/* 密碼 modal */}
            {showModal && (
                <div className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowModal(false)}>
                    <div role="dialog" aria-label="客戶編輯模式" className="bg-gray-900 border border-gray-700 rounded-xl p-5 w-72 max-h-[90dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
                        <h3 className="text-sm font-bold text-white mb-3">🔒 客戶編輯模式</h3>
                        <input
                            type="password"
                            autoFocus
                            value={pw}
                            onChange={(e) => { setPw(e.target.value); setError(''); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && pw) handleVerify(); }}
                            placeholder="輸入編輯密碼"
                            className="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                        />
                        {error && <p className="text-red-400 text-xs mt-2">{error}</p>}
                        <div className="flex gap-2 mt-4">
                            <button onClick={() => setShowModal(false)} className="flex-1 py-1.5 rounded text-xs bg-gray-700 text-gray-300 hover:bg-gray-600">取消</button>
                            <button onClick={handleVerify} disabled={!pw} className="flex-1 py-1.5 rounded text-xs bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black font-semibold">進入</button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
