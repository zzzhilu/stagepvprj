'use client';

import { Suspense, useEffect, useState } from 'react';
import { ClientStage } from '@/components/client/ClientStage';
import { beginStageSession, restoreStageProject } from '@/lib/stage-project';
import { clientExample } from '@/lib/client-example';
import { previewLocalScene } from '@/store/useStore';

export default function ClientExamplePage() {
    const [name, setName] = useState('');
    useEffect(() => {
        const session = beginStageSession();
        const query = new URLSearchParams(window.location.search);
        const data = clientExample(window.innerWidth < window.innerHeight, query.get('venue'), query.get('layout'));
        const close = previewLocalScene(restoreStageProject(data, 'client'));
        const frame = requestAnimationFrame(() => setName(data.name));
        return () => {
            cancelAnimationFrame(frame);
            close();
            session.close();
        };
    }, []);
    return (
        <Suspense fallback={null}>
            {name && <ClientStage projectId="client" projectName={name} dataReady demo />}
        </Suspense>
    );
}
