'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ProjectService } from '@/lib/project-service';
import { beginStageSession, observeProjectEdits } from '@/lib/stage-project';
import { useStore } from '@/store/useStore';

type Editor = 'stage' | 'review' | 'share';
type Status = 'loading' | 'error' | 'missing' | 'ready';
type Loaded = { key: string; status: Status; name?: string };

function onStorageChange(notify: () => void) {
    window.addEventListener('storage', notify);
    return () => window.removeEventListener('storage', notify);
}

export function useEditorProject(projectId: string, editor: Editor, authKey: string) {
    // Sharing never sets an editor flag. Re-read the actual session after
    // PasswordGate stores its token and on client-side route changes.
    const authenticated = useSyncExternalStore(onStorageChange,
        () => sessionStorage.getItem(authKey)?.length === 32, () => null);
    const [loaded, setLoaded] = useState<Loaded>();
    const [attempt, setAttempt] = useState(0);
    const [failedSave, setFailedSave] = useState(false);
    const save = useRef<{ key: string; flush: () => void } | null>(null);
    const key = JSON.stringify([projectId, editor, attempt]);
    const allowed = editor === 'share' || authenticated === true;

    useEffect(() => {
        if (!allowed) return;
        const session = beginStageSession(editor === 'share' ? projectId : undefined);
        let edits: ReturnType<typeof observeProjectEdits> | undefined;
        ProjectService.loadProject(projectId).then(data => {
            if (!session.current()) return;
            if (!data) {
                setLoaded({ key, status: 'missing' });
                return;
            }
            setFailedSave(false);
            const share = editor === 'share';
            const initial = session.restore(data, share ? 'client' : 'admin');
            // Both editor panels select the first camera on mount. Resolve that
            // display fallback before observing edits so an open stays read-only.
            if (!share && initial.activeViewId === null && initial.views?.length) {
                initial.activeViewId = initial.views[0].id;
            }
            useStore.setState(initial);
            if (!share) {
                edits = observeProjectEdits({
                    current: session.current, review: editor === 'review',
                    write: patch => ProjectService.updateProject(projectId, patch),
                    onError(error) {
                        console.error('Auto-save failed:', error);
                        setFailedSave(true);
                    },
                    onSaved: () => setFailedSave(false),
                });
                save.current = { key, flush: edits.flush };
            }
            setLoaded({ key, status: 'ready', name: data.name });
        }).catch(error => {
            if (!session.current()) return;
            console.error('Failed to load project:', error);
            setLoaded({ key, status: 'error' });
        });
        return () => {
            edits?.dispose();
            if (save.current?.key === key) save.current = null;
            session.close();
        };
    }, [allowed, projectId, key, editor]);

    const flush = () => { if (save.current?.key === key) save.current.flush(); };
    const status = loaded?.key === key ? loaded.status : 'loading';
    const ready = allowed && status === 'ready';
    const problem = status === 'error' || status === 'missing';
    return {
        checking: authenticated === null && editor !== 'share',
        allowed, ready, signIn: () => setAttempt(n => n + 1), flush,
        name: ready ? loaded?.name || '' : '',
        loading: <div className="text-white flex flex-col gap-4 items-center justify-center w-full h-full bg-gray-900" role="status">
            {status === 'missing' ? '找不到此專案' : status === 'error' ? '載入專案失敗' : '載入專案中...'}
            {problem && <button type="button" className="rounded bg-white/15 px-4 py-2" onClick={() => setAttempt(n => n + 1)}>重新載入</button>}
        </div>,
        warning: failedSave && ready && editor !== 'share' ? (
            <button type="button" data-ui-element className="fixed top-2 left-1/2 -translate-x-1/2 z-[100] rounded bg-red-950 px-4 py-2 text-white" onClick={flush}>
                尚未儲存，點此重試
            </button>
        ) : null,
    };
}
