'use client';
import { useEffect, useState } from 'react';
import { previewLocalScene, useStore } from '@/store/useStore';
import { beginStageSession, restoreStageProject } from '@/lib/stage-project';
import { plotExample } from '@/lib/plot/example';
import { RehearsalStage } from '@/components/plot/RehearsalStage';
import { PlotPanel } from '@/components/plot/PlotPanel';
import { openPlot, closePlot } from '@/components/plot/session';
import { downloadPlot } from '@/components/plot/PlotFiles';
import css from '@/components/plot/plot.module.css';

function reset(empty: boolean) {
    if (!confirm('要改用' + (empty ? '空舞台' : '示範樂團') + '嗎？目前試排內容將會清除。')) return;
    closePlot();
    const data = plotExample(empty);
    useStore.setState({ ...restoreStageProject(data, 'admin'), activeCueId: data.cues?.[0]?.id ?? null });
    openPlot();
}
// An isolated sandbox. Same panel, camera, stage models and edit code as the
// authenticated editor. No project ID, uploader, auth token or cloud writes.
export default function StagePlotDemo() {
    const [ready, show] = useState(false);
    useEffect(() => {
        const session = beginStageSession();
        const data = plotExample(new URLSearchParams(location.search).has('empty'));
        const close = previewLocalScene({
            ...restoreStageProject(data, 'admin'),
            activeCueId: data.cues?.[0]?.id ?? null,
        });
        openPlot();
        const frame = requestAnimationFrame(() => show(true));
        return () => {
            cancelAnimationFrame(frame);
            closePlot();
            close();
            session.close();
        };
    }, []);
    return (
        <main className={css.workspace}>
            {ready && (
                <>
                    <div className={css.viewport}>
                        <RehearsalStage />
                    </div>
                    <PlotPanel
                        demo
                        name="樂團排練"
                        actions={
                            <>
                                <button onClick={() => reset(false)}>範例</button>
                                <button onClick={() => reset(true)}>空台</button>
                                <button onClick={downloadPlot} className={css.primary}>
                                    匯出
                                </button>
                            </>
                        }
                    />
                </>
            )}
        </main>
    );
}
