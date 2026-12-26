'use client';

import dynamic from 'next/dynamic';
import { useStore } from '@/store/useStore';
import ClientControls from './ClientControls';
import { VideoControls } from './VideoControls';
import { BottomLeftPanel } from './BottomLeftPanel';
import { RigPanel } from './RigPanel';
import { AssetLoadingOverlay } from '@/components/ui/AssetLoadingOverlay';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ClientToolbar } from './ClientToolbar';
import { ClientLayoutSwitcher } from './ClientLayoutSwitcher';
import { LayoutAutoSwitcher } from './LayoutAutoSwitcher';
import { InAppBrowserNotice } from './InAppBrowserNotice';
import { DrawingOverlay } from './DrawingOverlay';
import type { ReactNode } from 'react';

const Scene = dynamic(() => import('@/components/canvas/Scene'), {
    ssr: false,
    loading: () => <div className="text-white flex items-center justify-center w-full h-full bg-black">載入舞台中…</div>,
});

type Props = {
    projectId: string;
    projectName: string;
    dataReady: boolean;
    children?: ReactNode;
    playlist?: ReactNode;
    demo?: boolean;
};

function displayName(name: string) {
    const base = name.replace(/\.[^.]+$/, '');
    return base.replace(/[_\-\s]?cue\s*\d+[_\-\s]?/gi, ' ').replace(/\s+/g, ' ').trim() || base;
}

// The public sharing route and the offline example mount the exact same controls.
// Cloud actions are children supplied only by the real project route.
export function ClientStage({ projectId, projectName, dataReady, children, playlist, demo }: Props) {
    const filename = useStore(s => s.contentTextures.find(c => c.id === s.activeContentId)?.name);
    const title = [projectName, !demo && filename ? displayName(filename) : ''].filter(Boolean).join(' - ');
    return (
        <main className="stage-client relative w-full h-full">
            <AssetLoadingOverlay dataReady={dataReady} projectName={projectName} />
            {title && (
                <div data-ui-element className="stage-watermark absolute bottom-6 right-6 z-50 pointer-events-none">
                    <div className="bg-black/40 backdrop-blur-md px-4 py-2 rounded-full border border-white/10 shadow-lg truncate">
                        <span className="text-white/90 font-medium tracking-wide text-sm">{title}</span>
                    </div>
                </div>
            )}
            <ClientToolbar projectId={projectId} />
            <ClientLayoutSwitcher />
            {children}
            <LayoutAutoSwitcher />
            <InAppBrowserNotice />
            <DrawingOverlay projectId={projectId} />
            <div data-ui-element><ClientControls /></div>
            <div data-ui-element><VideoControls projectId={!demo && dataReady ? projectId : undefined} /></div>
            <BottomLeftPanel defaultCollapsed={true} />
            <RigPanel />
            <ErrorBoundary>
                <Scene />
            </ErrorBoundary>
            {playlist}
        </main>
    );
}
