'use client';

import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { useRecorder } from '@/hooks/useRecorder';
import { isAppleWebKit } from '@/lib/device';
import { downloadRecording, filePicker, recordingFormat, type RecordedFile } from '@/lib/recording-file';
import type { RecordingHeight } from '@/lib/recording-shot';
import css from './recording.module.css';

function timecode(seconds: number) {
    const s = Math.round(seconds);
    return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export default function RecordingDialog({ getCanvas, onDismiss }: {
    getCanvas: () => HTMLCanvasElement | null; onDismiss: () => void;
}) {
    const views = useStore(s => s.views);
    const duration = useStore(s => s.videoDuration);
    const filename = useStore(s => s.contentTextures.find(t => t.id === s.activeContentId)?.name);
    const live = useStore(s => s.liveRole);
    const ready = useStore(s => s.firstFrameRendered);
    const [height, setHeight] = useState<RecordingHeight>(1080);
    const [shot, setShot] = useState('front');
    const [silent, setSilent] = useState(false);
    const [direct, setDirect] = useState(() => !!filePicker() && duration >= 1200);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [file, setFile] = useState<RecordedFile>();
    const dialog = useRef<HTMLDialogElement>(null);
    const { startRecording } = useRecorder();
    const format = recordingFormat(!silent);
    const webKit = typeof navigator !== 'undefined' && isAppleWebKit(navigator.userAgent);
    const available = !!(ready && format && duration > 0 && Number.isFinite(duration));
    const estimated = Math.ceil(duration * ((height === 1080 ? 8.5 : 4.5) + (silent ? 0 : .16)) / 8);
    useEffect(() => {
        const d = dialog.current;
        if (!busy) d?.showModal();
        return () => d?.close();
    }, [busy]);

    async function go() {
        if (busy || !available) return;
        const canvas = getCanvas();
        if (!canvas) { setError('舞台還在載入，請稍候再錄製。'); return; }
        setBusy(true);
        setError('');
        dialog.current?.close();
        try {
            const result = await startRecording({ canvas, height, shot, silent, direct });
            setFile(result);
            if (result.blob) downloadRecording(result);
        } catch (reason) {
            setError(reason instanceof DOMException && reason.name === 'AbortError'
                ? '已取消，未儲存錄影。' : reason instanceof Error && !(reason instanceof DOMException)
                    ? reason.message : '啟動錄製失敗，請確認影片能播放，或改選 720p 再試。');
        } finally { setBusy(false); }
    }

    return createPortal(
        <dialog className={css.panel} ref={dialog} aria-labelledby="take-title"
            onCancel={e => { e.preventDefault(); onDismiss(); }}>
            <header>
                <h2 id="take-title">{file ? '舞台影片已產生' : '錄製舞台'}</h2>
                <button type="button" aria-label="關閉錄製視窗" onClick={onDismiss}>×</button>
            </header>
            {file ? <>
                <p className={css.filename}>{file.name}</p>
                <p className={css.metadata}>{file.early ? '已提前結束' : '來源全片'}　{timecode(file.seconds)}　{file.size >= 100000
                    ? (file.size/1e6).toFixed(1) + ' MB' : Math.ceil(file.size/1000) + ' KB'}</p>
                <p className={css.help}>{file.hasAudio ? '已加入影片音軌。' : silent ? '這次輸出只有畫面。' : '未偵測到原音，請確認來源音軌。'}
                    {file.blob ? '已送出下載。如果瀏覽器沒有開始下載，請按下方按鈕。' : '已寫入選定的檔案。'}</p>
                {webKit && <p className={css.warning}>{file.slowDrawing
                    ? '準備時畫面更新很慢，成品可能跳格。請檢查動作是否流暢，並將視窗移到最前方或改用桌面 Chrome、Edge 重錄。'
                    : '請用播放器核對成品的片長與聲音。若有落差，可改用桌面 Chrome 或 Edge 錄製。'}</p>}
                <footer>
                    {file.blob && <button type="button" onClick={() => downloadRecording(file)}>再次下載</button>}
                    <button type="button" className={css.primary} onClick={onDismiss}>完成</button>
                </footer>
            </> : <>
                <p className={css.filename} title={filename}>{filename}</p>
                <p className={css.metadata}>00:00:00 – {duration ? timecode(duration) : '讀取片長中'}　·　{format?.ext.toUpperCase() ?? '暫不支援'}　·　30 fps</p>
                <div className={css.fields}>
                    <label>起始鏡位
                        <select value={shot} onChange={e => setShot(e.target.value)}>
                            <option value="front">正面（自動取景）</option>
                            <option value="current">目前視角</option>
                            {views.map(v => <option key={v.id} value={'view:' + v.id}>{v.name}</option>)}
                        </select>
                    </label>
                    <label>畫質
                        <select value={height} onChange={e => setHeight(e.target.value === '720' ? 720 : 1080)}>
                            <option value="1080">1920 × 1080</option><option value="720">1280 × 720</option>
                        </select>
                    </label>
                    <label>聲音
                        <select value={silent ? 'mute' : 'original'} onChange={e => setSilent(e.target.value === 'mute')}>
                            <option value="original">影片原音</option><option value="mute">只錄畫面</option>
                        </select>
                    </label>
                    {filePicker() && <label>儲存方式
                        <select value={direct ? 'file' : 'download'} onChange={e => setDirect(e.target.value === 'file')}>
                            <option value="download">自動下載</option><option value="file">直接寫入檔案</option>
                        </select>
                    </label>}
                </div>
                <p className={css.help}>從頭播放，片尾自動儲存。介面和游標會隱藏，可用滑鼠拖曳、平移、縮放。切到背景會暫停。</p>
                <p className={css.keys}><kbd>Esc</kbd> 提前儲存 <kbd>Shift + Esc</kbd> 取消</p>
                {webKit && <p className={css.warning}>Safari 錄製的片長偶有落差。建議先試錄一小段，確認片頭、片尾和聲音。</p>}
                {(live === 'following' || live === 'broadcasting') && <p className={css.warning}>
                    {live === 'following' ? '錄製時會暫離跟隨，結束後自動接回。' : '正在直播，跟隨者也會從片頭同步播放，鏡位維持獨立。'}
                </p>}
                {duration > 0 && estimated >= 1000 && !direct && <p className={css.warning}>
                    預估約 {(estimated / 1000).toFixed(1)} GB，請確認空間充足。{filePicker() ? '長片建議直接寫入檔案。' : ''}
                </p>}
                {(error || !format || !available) && <p role="status" className={css.warning}>{error ||
                    (!format ? '瀏覽器目前不支援此錄製格式。' : '正在等待舞台和影片就緒…')}</p>}
                <footer>
                    <button type="button" onClick={onDismiss}>取消</button>
                    <button type="button" className={css.primary} disabled={!available || busy} onClick={go}>
                        <i aria-hidden="true" />開始錄製
                    </button>
                </footer>
            </>}
        </dialog>, document.body);
}
