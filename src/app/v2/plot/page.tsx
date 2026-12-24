'use client';
import { useEffect, useState } from 'react';
import { previewLocalScene, useStore } from '@/store/useStore';
import { beginStageSession, restoreStageProject } from '@/lib/stage-project';
import { plotExample } from '@/lib/plot/example';
import { RehearsalStage } from '@/components/plot/RehearsalStage';
import { PlotPanel } from '@/components/plot/PlotPanel';
import { openPlot, closePlot, setPlot } from '@/components/plot/session';
import { sections } from '@/lib/stage-kit';
import { downloadPlot } from '@/components/plot/PlotFiles';
import css from '@/components/plot/plot.module.css';

const examples = { band: '樂團排練', orchestra: '管弦排練', empty: '空舞台' };
type Example = keyof typeof examples;
function openExample(example: Example) {
    openPlot();
    if (example === 'orchestra') setPlot({ tab: sections.findIndex((s) => s.id === 'orchestra') });
}
// An isolated sandbox. Same panel, camera, stage models and edit code as the
// authenticated editor. No project ID, uploader, auth token or cloud writes.
export default function StagePlotDemo() {
    const [ready, show] = useState(false);
    const [example, setExample] = useState<Example>('band');
    function reset(next: Example) {
        if (!confirm('要改用「' + examples[next] + '」嗎？目前試排內容將會清除。')) return;
        closePlot();
        const data = plotExample(next === 'empty', next === 'orchestra' ? 'orchestra' : 'band');
        useStore.setState({ ...restoreStageProject(data, 'admin'), activeCueId: data.cues?.[0]?.id ?? null });
        openExample(next);
        setExample(next);
    }
    useEffect(() => {
        const session = beginStageSession();
        const params = new URLSearchParams(location.search);
        const initial = params.has('empty')
            ? 'empty'
            : params.get('ensemble') === 'orchestra'
              ? 'orchestra'
              : 'band';
        const data = plotExample(initial === 'empty', initial === 'orchestra' ? 'orchestra' : 'band');
        const close = previewLocalScene({
            ...restoreStageProject(data, 'admin'),
            activeCueId: data.cues?.[0]?.id ?? null,
        });
        openExample(initial);
        const frame = requestAnimationFrame(() => {
            setExample(initial);
            show(true);
        });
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
                        name={examples[example]}
                        onOrchestra={() => reset('orchestra')}
                        actions={
                            <>
                                <button onClick={() => reset('band')}>範例</button>
                                <button onClick={() => reset('empty')}>空台</button>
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
