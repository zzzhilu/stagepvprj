'use client';

import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { useStore } from '@/store/useStore';
import { beginStageSession } from '@/lib/stage-project';
import ClientControls from '@/components/client/ClientControls';
import { VideoControls } from '@/components/client/VideoControls';
import { BottomLeftPanel } from '@/components/client/BottomLeftPanel';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ClientUploader } from '@/components/client/ClientUploader';
import { RigPanel } from '@/components/client/RigPanel';

const Scene = dynamic(() => import('@/components/canvas/Scene'), {
    ssr: false,
    loading: () => <div className="text-white flex items-center justify-center w-full h-full bg-gray-900">Loading 3D Engine...</div>
});

function SimulationContent() {
    const searchParams = useSearchParams();
    const projectName = searchParams.get('name') || '';
    const projectId = searchParams.get('p');

    const setLoading = useStore((state) => state.setLoading);
    const loadState = useStore((state) => state.loadState);

    // Load project if ID is present
    useEffect(() => {
        if (!projectId) return;

        const session = beginStageSession(projectId);
        async function load() {
            setLoading(true, '正在載入雲端專案...');
            try {
                const { ProjectService } = await import('@/lib/project-service');
                if (!session.current()) return;
                const project = await ProjectService.loadProject(projectId!);
                if (!session.current()) return;

                if (project) {
                    loadState(session.restore(project, 'client'));
                    console.log('Project loaded successfully:', project.name);
                } else {
                    alert('找不到此專案或已被刪除');
                }
            } catch (error) {
                if (!session.current()) return;
                console.error('Failed to load project:', error);
                alert('載入專案失敗');
            } finally {
                if (session.current()) setLoading(false);
            }
        }

        load();
        return () => {
            if (session.current()) setLoading(false);
            session.close();
        };
    }, [projectId, setLoading, loadState]);

    // Simulation page is always in "share mode" - no admin access
    return (
        <main className="stage-simulation relative w-full h-full">
            {/* Project Name Display */}
            {projectName && (
                <div className="absolute top-16 left-4 z-30 pointer-events-none max-w-[75vw] truncate">
                    <div className="bg-black/60 backdrop-blur-sm px-4 py-2 rounded-lg border border-white/10">
                        <span className="text-white font-semibold">{projectName}</span>
                    </div>
                </div>
            )}

            {/* Client Controls */}
            <ClientControls />

            {/* Video Controls */}
            <VideoControls />

            {/* Bottom Left Panel - Views & Cues */}
            <BottomLeftPanel />

            {/* Client Uploader - Always visible on this route */}
            <ClientUploader />

            {/* 機關控制面板 */}
            <RigPanel />

            {/* 3D Scene */}
            <ErrorBoundary>
                <Scene />
            </ErrorBoundary>
        </main>
    );
}

export default function SimulationPage() {
    return (
        <Suspense fallback={<div className="text-white flex items-center justify-center w-full h-full bg-gray-900">Loading...</div>}>
            <SimulationContent />
        </Suspense>
    );
}
