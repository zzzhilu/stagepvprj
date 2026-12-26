import { useStore } from '@/store/useStore';
import { feedbackFile } from '@/lib/feedback-ui';
import { FEEDBACK_TIME_LIMIT_MS } from '@/lib/feedback';
import { getTimelineVideo, pendingVideoTime, seekTimelineVideo, setPlaybackFromControl } from '../../canvas/VideoManager';

function current(file: string) {
    const s = useStore.getState();
    const content = s.contentTextures.find(t => t.id === s.activeContentId);
    if (s.isRecordingMode || s.cameraStreamActive || !content || feedbackFile(content.file_path) !== file) return;
    const video = getTimelineVideo(content.id, content.file_path);
    if (!video || video.readyState < 1 || !Number.isFinite(video.duration) || video.duration <= 0) return;
    return video;
}

// Opening a discussion or starting a text note must not interrupt a live session.
export function captureTime(file: string) {
    const video = current(file);
    if (!video) return;
    const s = useStore.getState();
    if (s.liveRole !== 'following' && s.liveRole !== 'broadcasting' && (s.videoPlaying || !video.paused)) {
        setPlaybackFromControl(false);
    }
    const seconds = pendingVideoTime(video) ?? video.currentTime;
    if (Number.isFinite(seconds) && seconds >= 0 && seconds * 1000 <= FEEDBACK_TIME_LIMIT_MS) {
        return Math.round(seconds * 1000);
    }
}

// Never take a screenshot. Only borrow the live stage after the source has
// displayed the requested frame. A source change invalidates the whole lease.
export async function reviewAt(file: string, ms: number, signal: AbortSignal, needsFrame: boolean) {
    const video = current(file);
    if (!video) throw new Error('影片尚未就緒，請先播放影片再試。');
    if (ms > Math.round(video.duration * 1000) || ms < 0) {
        throw new Error('這則留言的時間超出目前影片長度，請確認影片版本。');
    }
    const state = useStore.getState();
    if (state.liveRole === 'broadcasting' && (state.videoPlaying || Math.abs(video.currentTime * 1000 - ms) > 20) &&
        !window.confirm('你正在主持直播。跳到這則標記會讓所有跟隨者一起暫停，繼續嗎？')) return false;
    if (state.liveRole === 'following') state.setLiveRole('pausedFollow');
    setPlaybackFromControl(false);
    const target = Math.min(ms / 1000, video.duration);
    state.setVideoCurrentTime(target);
    seekTimelineVideo(video, target);
    if (!needsFrame) return true;
    const deadline = performance.now() + 6500;
    for (;;) {
        if (signal.aborted || current(file) !== video) return false;
        if (useStore.getState().videoPlaying || !video.paused) throw new Error('影片已繼續播放，請重新選取畫記。');
        if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - target) < .095) return true;
        if (performance.now() > deadline || video.error) {
            throw new Error('暫時讀不到這一格，請先播放影片，再開啟畫記。');
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
}
