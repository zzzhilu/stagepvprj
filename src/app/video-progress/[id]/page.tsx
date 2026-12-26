'use client';

import dynamic from 'next/dynamic';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import AdminControls from '@/components/admin/AdminControls';
import ClientControls from '@/components/client/ClientControls';
import { VideoControls } from '@/components/client/VideoControls';
import { BottomLeftPanel } from '@/components/client/BottomLeftPanel';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { ClientToolbar } from '@/components/client/ClientToolbar';
import { DrawingOverlay } from '@/components/client/DrawingOverlay';
import { ClientEditGate } from '@/components/client/ClientEditGate';
import { LiveSync } from '@/components/client/LiveSync';
import { LayoutAutoSwitcher } from '@/components/client/LayoutAutoSwitcher';
import { InAppBrowserNotice } from '@/components/client/InAppBrowserNotice';
import { useEditorProject } from '@/hooks/useEditorProject';
import { RigPanel } from '@/components/client/RigPanel';

const AUTH_KEY = 'stagepv_admin_auth';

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
                    className="w-full bg-gray-900 border border-gray-600 rounded-lg px-4 py-3 text-white text-center text-lg tracking-widest placeholder-gray-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />

                {error && (
                    <p className="text-red-400 text-sm text-center mt-3">{error}</p>
                )}

                <div className="flex gap-3 mt-6">
                    <button
                        onClick={() => router.push('/video-progress')}
                        className="flex-1 bg-gray-700 hover:bg-gray-600 text-white py-3 rounded-lg transition-colors"
                    >
                        返回列表
                    </button>
                    <button
                        onClick={handleSubmit}
                        className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-lg font-semibold transition-colors"
                    >
                        確認
                    </button>
                </div>
            </div>
        </div>
    );
}

export default function VideoProgressEditorPage() {
    const params = useParams();
    const projectId = params.id as string;
    const project = useEditorProject(projectId, 'review', AUTH_KEY);

    if (project.checking) return <div className="text-white flex items-center justify-center w-full h-full bg-gray-900">驗證中...</div>;
    if (!project.allowed) return <PasswordGate onSuccess={project.signIn} />;
    if (!project.ready) return project.loading;
    const currentProjectName = project.name;

    return (
        <main className="stage-review relative w-full h-full">
            {project.warning}
            {/* Client Toolbar - Left side tools (models, perfect render, etc.) */}
            <ClientToolbar projectId={projectId} />

            {/* Drawing Overlay */}
            <DrawingOverlay projectId={projectId} />

            {/* Admin Controls with video-progress mode */}
            <AdminControls
                projectName={currentProjectName}
                mode="video-progress"
                projectId={projectId}
                onSave={project.flush}
            />

            {/* Client Controls */}
            <ClientControls />

            {/* 客戶編輯模式:右上齒輪(第二層密碼) */}
            <ClientEditGate projectId={projectId} />
            <LiveSync projectId={projectId} />
            {/* 檔名自動切換 UV 排列 */}
            <LayoutAutoSwitcher />
            {/* App 內建瀏覽器偵測提示 */}
            <InAppBrowserNotice />

            {/* Video Controls */}
            <VideoControls projectId={projectId} />

            {/* Bottom Left Panel - Views & Cues */}
            <BottomLeftPanel defaultCollapsed={true} />

            <RigPanel />

            {/* 3D Scene */}
            <ErrorBoundary>
                <Scene />
            </ErrorBoundary>
        </main>
    );
}
