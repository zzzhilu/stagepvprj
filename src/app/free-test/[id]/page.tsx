'use client';

import dynamic from 'next/dynamic';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { closePlot, usePlot } from '@/components/plot/session';
import plotStyle from '@/components/plot/plot.module.css';
import AdminControls from '@/components/admin/AdminControls';
import ClientControls from '@/components/client/ClientControls';
import { VideoControls } from '@/components/client/VideoControls';
import { BottomLeftPanel } from '@/components/client/BottomLeftPanel';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ClientUploader } from '@/components/client/ClientUploader';
import { ClientLayoutSwitcher } from '@/components/client/ClientLayoutSwitcher';
import { ClientEditGate } from '@/components/client/ClientEditGate';
import { LiveSync } from '@/components/client/LiveSync';
import { LayoutAutoSwitcher } from '@/components/client/LayoutAutoSwitcher';
import { ObjectHoverTooltip } from '@/components/admin/ObjectHoverTooltip';
import { ClientToolbar } from '@/components/client/ClientToolbar';
import { DrawingOverlay } from '@/components/client/DrawingOverlay';
import { useEditorProject } from '@/hooks/useEditorProject';
import { RigPanel } from '@/components/client/RigPanel';

const AUTH_KEY = 'stagepv_admin_auth';
const PlotPanel = dynamic(() => import('@/components/plot/PlotPanel').then(c=>c.PlotPanel), {ssr:false});
const PlotScene = dynamic(() => import('@/components/plot/PlotScene').then(c=>c.PlotScene), {ssr:false});

const Scene = dynamic(() => import('@/components/canvas/Scene'), {
    ssr: false,
    loading: () => <div className="text-white flex items-center justify-center w-full h-full bg-gray-900">Loading 3D Engine...</div>
});

function PasswordGate({ onSuccess }: { onSuccess: () => void }) {
    const router = useRouter();
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');

    const [checking, setChecking] = useState(false);

    const handleSubmit = async () => {
        if (checking) return;
        setChecking(true);
        setError('');
        try {
            // 密碼送到 server 端驗證(前端不含密碼);成功取回 token 存 sessionStorage
            const res = await fetch('/api/admin-auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password }),
            });
            const data = await res.json();
            if (data.ok && data.token) {
                sessionStorage.setItem(AUTH_KEY, data.token);
                onSuccess();
            } else {
                setError('密碼錯誤');
                setPassword('');
            }
        } catch {
            setError('驗證失敗,請稍後再試');
        } finally {
            setChecking(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            handleSubmit();
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gradient-to-br from-gray-900 via-gray-800 to-black">
            <div className="bg-gray-800 rounded-2xl p-8 w-full max-w-md mx-4 border border-gray-700 shadow-2xl">
                <h3 className="text-2xl font-bold text-white mb-2 text-center flex items-center justify-center gap-2"><svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" /></svg> 管理員驗證</h3>
                <p className="text-gray-400 text-sm text-center mb-6">請輸入密碼以進入編輯模式</p>

                <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="請輸入密碼..."
                    autoFocus
                    className="w-full bg-gray-900 border border-gray-600 rounded-lg px-4 py-3 text-white text-center text-lg tracking-widest placeholder-gray-500 focus:border-gray-300 focus:outline-none focus:ring-2 focus:ring-gray-400/50"
                />

                {error && (
                    <p className="text-red-400 text-sm text-center mt-3">{error}</p>
                )}

                <div className="flex gap-3 mt-6">
                    <button
                        onClick={() => router.push('/free-test')}
                        className="flex-1 bg-gray-700 hover:bg-gray-600 text-white py-3 rounded-lg transition-colors"
                    >
                        返回列表
                    </button>
                    <button
                        onClick={handleSubmit}
                        className="flex-1 bg-gradient-to-r from-gray-400 to-gray-300 hover:from-gray-300 hover:to-gray-200 text-gray-900 py-3 rounded-lg font-semibold transition-all"
                    >
                        確認
                    </button>
                </div>
            </div>
        </div>
    );
}

function ProjectEditorContent() {
    const params = useParams();
    const searchParams = useSearchParams();
    const projectId = params.id as string;
    const isShareMode = searchParams.get('share') === '1';
    const project = useEditorProject(projectId, isShareMode ? 'share' : 'stage', AUTH_KEY);
    const plotting = usePlot(p=>p.active) && !isShareMode;
    useEffect(()=>()=>closePlot(),[projectId,isShareMode]);

    if (project.checking) return <div className="text-white flex items-center justify-center w-full h-full bg-gray-900">驗證中...</div>;
    if (!project.allowed) return <PasswordGate onSuccess={project.signIn} />;
    if (!project.ready) return project.loading;
    const currentProjectName = project.name;

    return (
        <main className={plotting ? plotStyle.workspace : 'relative w-full h-full'}>
            {project.warning}
            <div hidden={plotting}>
            {/* Project Name Display - Share mode only - Bottom Right */}
            {isShareMode && currentProjectName && (
                <div data-ui-element className="stage-watermark absolute bottom-6 right-6 z-50 pointer-events-none">
                    <div className="bg-black/40 backdrop-blur-md px-4 py-2 rounded-full border border-white/10 shadow-lg truncate">
                        <span className="text-white/90 font-medium tracking-wide text-sm">{currentProjectName}</span>
                    </div>
                </div>
            )}

            {/* Client Toolbar - Side tools */}
            <ClientToolbar projectId={projectId} isAdmin={!isShareMode} />

            {/* Drawing Overlay */}
            <DrawingOverlay projectId={projectId} />

            {/* Admin Controls - Hidden in share mode */}
            {!isShareMode && <div data-ui-element><AdminControls projectName={currentProjectName} /></div>}

            {/* Client Controls */}
            <div data-ui-element><ClientControls /></div>

            {/* Video Controls */}
            <div data-ui-element><VideoControls projectId={projectId} /></div>

            {/* Bottom Left Panel - Views & Cues */}
            <BottomLeftPanel defaultCollapsed={false} />

            {/* Client Uploader - Share mode only */}
            {isShareMode && <div data-ui-element><ClientUploader /></div>}
            {isShareMode && <div data-ui-element><ClientLayoutSwitcher /></div>}
            {isShareMode && <div data-ui-element><ClientEditGate projectId={projectId} /></div>}
            {isShareMode && <LayoutAutoSwitcher />}
            {isShareMode && <LiveSync projectId={projectId} />}

            {/* 後台:模型懸停名稱提示 */}
            {!isShareMode && <ObjectHoverTooltip />}

            {/* 機關控制面板 */}
            <RigPanel />
            </div>

            {/* 3D Scene */}
            <div className={plotStyle.viewport}>
                <ErrorBoundary>
                    <Scene plot={plotting ? <PlotScene/> : undefined} />
                </ErrorBoundary>
            </div>
            {plotting && <PlotPanel name={currentProjectName}/>}
        </main>
    );
}

export default function ProjectEditorPage() {
    return (
        <Suspense fallback={<div className="text-white flex items-center justify-center w-full h-full bg-gray-900">Loading...</div>}>
            <ProjectEditorContent />
        </Suspense>
    );
}
