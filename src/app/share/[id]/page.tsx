'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useState, useEffect } from 'react';
import { ClientStage } from '@/components/client/ClientStage';
import { ClientEditGate } from '@/components/client/ClientEditGate';
import { ClientGDrivePanel } from '@/components/client/ClientGDrivePanel';
import { LiveSync } from '@/components/client/LiveSync';
import { ProjectService } from '@/lib/project-service';
import { beginStageSession } from '@/lib/stage-project';
import { useStore } from '@/store/useStore';
import { ClientPlaylistSidebar } from '@/components/client/ClientPlaylistSidebar';
import { missingR2Source, playGDriveVideo, playR2Video, shareStart } from '@/lib/client-playback';
import { AssetLoadingOverlay } from '@/components/ui/AssetLoadingOverlay';

type Load = { key: string; name?: string; error?: string; ready?: boolean; playFirst?: boolean };

function SharePageContent() {
    const projectId = useParams().id as string;
    const searchParams = useSearchParams();
    const videoId = searchParams.get('video');
    const cueId = searchParams.get('cue');
    const playlist = searchParams.get('playlist') === 'gdrive';
    const [attempt, setAttempt] = useState(0);
    const key = JSON.stringify([projectId, videoId, cueId, playlist, attempt]);
    const [load, setLoad] = useState<Load>();

    useEffect(() => {
        const session = beginStageSession(projectId);
        const request = new AbortController();
        const open = async () => {
            if (!projectId) return setLoad({ key, error: '專案 ID 無效' });
            const data = await ProjectService.loadProject(projectId);
            if (!session.current()) return;
            if (!data) return setLoad({ key, error: '找不到此專案' });

            const base = session.restore(data, 'client');
            const { video, playFirst } = shareStart(data, projectId, playlist, videoId, cueId);
            if (videoId && !video) return setLoad({ key, error: '找不到指定的影片' });
            const name = data.name || '未命名專案';
            // Start loading 3D assets while resolving the video, never mount cloud
            // controls or an old persisted scene against the new project ID.
            useStore.setState({ ...base, ...(video ? { activeContentId: null } : {}) });
            setLoad({ key, name });
            if (video) {
                try {
                    const options = { cueId, current: session.current };
                    if ('r2_url' in video) {
                        const missing = await missingR2Source(video.r2_url, request.signal);
                        if (!session.current()) return;
                        if (missing && videoId) {
                            return setLoad({ key, error: '指定的雲端素材已不存在，請聯絡專案管理者更新連結。' });
                        }
                        if (missing) {
                            // Preserve the authored screen and scene. Never recall
                            // the Cue of a missing automatic first item.
                            useStore.setState({ activeContentId: base.activeContentId });
                            if (cueId) useStore.getState().applyCue(cueId);
                        } else playR2Video(video, options);
                    } else await playGDriveVideo(video, options);
                } catch (error) {
                    if (!session.current()) return;
                    console.warn('影片載入失敗，保留專案內容', error);
                    useStore.setState({ contentTextures: base.contentTextures, activeContentId: base.activeContentId });
                    if (cueId) useStore.getState().applyCue(cueId);
                }
            } else if (cueId) {
                useStore.getState().applyCue(cueId);
            }
            if (session.current()) setLoad({ key, name, ready: true, playFirst });
        };
        open().catch(error => {
            if (!session.current()) return;
            console.error('Failed to load project:', error);
            setLoad({ key, error: '載入專案失敗' });
        });
        return () => { request.abort(); session.close(); };
    }, [key, projectId, videoId, cueId, playlist]);

    if (load?.key !== key) return <AssetLoadingOverlay dataReady={false} projectName="" />;
    if (load.error) {
        return (
            <div className="w-full h-full flex flex-col gap-4 items-center justify-center bg-gray-900 text-gray-200" role="alert">
                <h2 className="text-2xl font-bold text-white">發生錯誤</h2>
                <p>{load.error}</p>
                <button className="rounded bg-white/15 px-4 py-2" onClick={() => setAttempt(n => n + 1)}>重新載入</button>
            </div>
        );
    }
    return (
        <ClientStage key={key} projectId={projectId} projectName={load.name || ''} dataReady={!!load.ready}
            playlist={load.ready && playlist && (
                <div data-ui-element>
                    <ClientPlaylistSidebar projectId={projectId} playFirst={load.playFirst} />
                </div>
            )}>
            {load.ready && <>
                <ClientEditGate projectId={projectId} />
                <ClientGDrivePanel projectId={projectId} />
                <LiveSync projectId={projectId} />
            </>}
        </ClientStage>
    );
}

export default function SharePage() {
    return <Suspense fallback={<div className="bg-black w-full h-full" />}><SharePageContent /></Suspense>;
}
