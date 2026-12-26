import { doc, getDocFromServer, runTransaction } from 'firebase/firestore';
import type { FeedbackSettings } from '@/lib/feedback';
import {
    FeedbackError, feedbackSettingsId, parseSettingsCommand, readFeedbackSettings, sealFeedbackSettings,
} from '@/lib/feedback-server';
import { feedbackRequest } from '../request';

export const runtime = 'nodejs';

export async function POST(request: Request) {
    return feedbackRequest<FeedbackSettings>(request, async (data, canAuthor) => {
        const command = parseSettingsCommand(data);
        if (command.action === 'toggle' && !canAuthor) {
            throw new FeedbackError(403, '只有作者可以開啟或關閉留言。');
        }
        const { db } = await import('../../../../lib/firebase');
        const { projectId } = command;
        const ref = doc(db, 'stage_feedback_settings', feedbackSettingsId(projectId));
        if (command.action === 'read') {
            // One scoped lookup. Hide prior toggles on closed projects so a
            // guest cannot distinguish those from an unknown ID.
            const value = readFeedbackSettings((await getDocFromServer(ref)).data(), projectId, canAuthor);
            return value.enabled || canAuthor ? value : { ...value, revision: 0 };
        }

        return runTransaction(db, async tx => {
            if (!(await tx.get(doc(db, 'projects', projectId))).exists()) {
                throw new FeedbackError(404, '找不到這個專案。');
            }
            const current = readFeedbackSettings((await tx.get(ref)).data(), projectId, canAuthor);
            if (current.revision !== command.revision) {
                throw new FeedbackError(409, '留言設定已變更，請重新整理後確認。');
            }
            if (command.enabled === current.enabled) return current;
            const revision = current.revision + 1;
            tx.set(ref, sealFeedbackSettings(projectId, command.enabled, revision));
            return { enabled: command.enabled, revision, canAuthor };
        });
    });
}
