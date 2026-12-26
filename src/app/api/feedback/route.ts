import { doc, runTransaction } from 'firebase/firestore';
import { FEEDBACK_ACTOR_HEADER, type FeedbackResult } from '@/lib/feedback';
import {
    applyFeedback, FeedbackError, feedbackContext, feedbackSettingsId, parseCommand, readFeedbackSettings, validDriveId,
} from '@/lib/feedback-server';
import { feedbackRequest } from './request';

export const runtime = 'nodejs';

const missing = () => new FeedbackError(404, '找不到這個專案的 Drive 影片，請重新整理播放清單。');

// A client can refresh a bound folder before the editor saves its new files.
// Only in this case check membership with Drive. Never ask for media bytes.
const memberships = new Map<string, { until: number; result: Promise<boolean> }>();

async function freshVideo(folderId: string, fileId: string) {
    const key = folderId + '/' + fileId;
    const cached = memberships.get(key);
    const now = Date.now();
    if (cached && cached.until > now) return cached.result;
    const result = (async () => {
        try {
            const { getDriveClient } = await import('../../../lib/drive');
            const { data } = await getDriveClient().files.get({
                fileId, fields: 'id,parents,trashed,mimeType', supportsAllDrives: true,
            }, { retry: false, timeout: 5000 });
            return data.id === fileId && data.trashed === false && data.parents?.includes(folderId) === true &&
                data.mimeType?.startsWith('video/') === true;
        } catch (error) {
            const status = (error as { response?: { status?: number } })?.response?.status;
            if (status === 404 || status === 403) return false;
            throw new FeedbackError(503, '目前無法確認 Drive 影片，請稍後再試。');
        }
    })();
    // Share in-flight lookups, but never allow an arbitrary number of cache entries.
    if (memberships.size >= 256) memberships.delete(memberships.keys().next().value!);
    memberships.set(key, { until: now + 60_000, result });
    return result;
}

async function requireMovie(data: Record<string, unknown> | undefined, projectId: string, fileId: string) {
    if (!data) throw missing();
    const folders = data.gdriveFolders as Record<string, unknown> | undefined;
    const bound = folders && Object.hasOwn(folders, projectId) ? folders[projectId] : undefined;
    if (bound && !validDriveId(bound)) throw missing();
    const saved = Array.isArray(data.gdriveVideos) && data.gdriveVideos.find(v =>
        (!bound || !v?.folderId || v.folderId === bound) &&
        (v?.driveFileId === fileId || (!v?.driveFileId && v?.id === fileId && fileId.length >= 18)));
    if (saved) {
        const name = saved.filename || saved.name;
        if (typeof name === 'string' && name.trim() && !/\.(?:png|jpe?g|webp|bmp|svg|gif|avif|heic)$/i.test(name)) return;
        throw missing();
    }
    if (!validDriveId(bound) || !await freshVideo(bound, fileId)) throw missing();
}

export async function POST(request: Request) {
    return feedbackRequest<FeedbackResult>(request, async (data, canAuthor) => {
        const command = parseCommand(data);
        const { db } = await import('../../../lib/firebase');
        const settings = doc(db, 'stage_feedback_settings', feedbackSettingsId(command.projectId));
        // Verify the setting before touching Drive or the board. A concurrent
        // change will restart the transaction, even for a read-only request.
        return runTransaction(db, async tx => {
            const access = readFeedbackSettings((await tx.get(settings)).data(), command.projectId, canAuthor);
            if (!access.enabled) {
                throw new FeedbackError(403, '此專案尚未開放留言。', 'FEEDBACK_DISABLED');
            }
            if ((command.action === 'guide' || command.action === 'resolve') && !canAuthor) {
                throw new FeedbackError(403, '請使用作者身分進行此操作。');
            }
            const ctx = feedbackContext(command, request.headers.get(FEEDBACK_ACTOR_HEADER), canAuthor);
            if (!ctx.owner && command.action !== 'read') throw new FeedbackError(400, '無法辨識留言者。');
            const project = doc(db, 'projects', command.projectId);
            const board = doc(db, 'stage_feedback', ctx.id);
            await requireMovie((await tx.get(project)).data(), command.projectId, command.driveFileId);
            const { result, write } = applyFeedback((await tx.get(board)).data(), command, ctx);
            if (write) tx.set(board, write);
            return result;
        });
    });
}
