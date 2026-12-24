import { useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { stageSessionId } from '@/lib/stage-project';
import {
    exportArchive,
    readArchive,
    mergeArchive,
    fileLimit,
    archiveTarget,
    fitArchive,
    type PlotOffset,
} from '@/lib/plot/archive';
import { Field } from './Fields';
import { stage, usePlot, edit, setPlot } from './session';
import css from './plot.module.css';

export function downloadPlot() {
    if (!usePlot.getState().active || stage().mode !== 'admin') return;
    try {
        const text = exportArchive(stage());
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = 'StagePV-舞台擺位.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (error) {
        setPlot({ message: error instanceof Error ? error.message : '無法匯出擺位檔。' });
    }
}
async function openFile(file: File, demo: boolean, reuse: boolean, offset: PlotOffset) {
    const session = stageSessionId();
    const owner = usePlot.getState().previous;
    const valid = () =>
        session === stageSessionId() &&
        usePlot.getState().active &&
        owner === usePlot.getState().previous &&
        stage().mode === 'admin';
    try {
        if (file.size > fileLimit) throw Error();
        const source = readArchive(await file.text());
        if (!valid()) return;
        const target = !demo && reuse ? archiveTarget(stage(), usePlot.getState().surface) : undefined;
        if (!demo && reuse && !target) {
            setPlot({ message: '請選擇內建場館的主舞台或台板作為放置表面。' });
            return;
        }
        const fitted = target && fitArchive(source, target, offset);
        if (target && !fitted) {
            setPlot({ message: '沿用台面需要一塊固定主台，所有物件都需連結到主台。可取消勾選再匯入。' });
            return;
        }
        const data = fitted?.archive ?? source;
        const n = data.stageObjects.length;
        const c = demo ? data.cues.length : data.cues.filter((c) => c.transforms.length).length;
        const details = demo
            ? '取代目前的練習內容，可按復原。'
            : target
              ? '以「' +
                target.name +
                '」為中心，略過檔案中的主台。保留所有現有物件。' +
                (fitted?.smaller ? '原主台範圍超出新台面，請確認物件邊界。' : '')
              : '依原座標加入新物件及獨立 Cue，含檔案內的台板。現有物件會保留。';
        if (!window.confirm('匯入 ' + n + ' 個物件及 ' + c + ' 個 Cue？\n' + details)) return;
        edit(
            (s) => useStore.setState(mergeArchive(s, data, demo, fitted?.support)),
            '已匯入 ' + n + ' 個物件及 ' + c + ' 個 Cue'
        );
        setPlot((p) => ({ panel: 'edit', tool: undefined, surface: 'auto', camera: 'angle', frame: p.frame + 1 }));
    } catch {
        if (valid()) setPlot({ message: '無法開啟，請選用 2 MB 以內的 StagePV 擺位檔。' });
    }
}

export function PlotFiles({ demo }: { demo: boolean }) {
    const input = useRef<HTMLInputElement>(null);
    const [reuse, setReuse] = useState(false);
    const [offset, change] = useState<PlotOffset>({ x: 0, z: 0, degrees: 0 });
    return (
        <div className={css.files}>
            <h3>擺位檔</h3>
            {!demo && (
                <label className={css.check}>
                    <input type="checkbox" checked={reuse} onChange={(e) => setReuse(e.target.checked)} />
                    匯入時沿用目前台面
                </label>
            )}
            {reuse && (
                <div className={css.fields}>
                    <Field label="偏右 m" value={offset.x} onChange={(x) => change((p) => ({ ...p, x }))} />
                    <Field label="向前 m" value={offset.z} onChange={(z) => change((p) => ({ ...p, z }))} />
                    <Field
                        label="整團轉向 °"
                        value={offset.degrees}
                        onChange={(degrees) => change((p) => ({ ...p, degrees }))}
                    />
                </div>
            )}
            <div className={css.row}>
                <input
                    type="file"
                    hidden
                    style={{ display: 'none' }}
                    ref={input}
                    accept=".json,application/json"
                    aria-label="選擇擺位檔"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void openFile(file, demo, reuse, offset);
                    }}
                />
                <button onClick={() => input.current?.click()}>匯入擺位檔</button>
                <button onClick={downloadPlot}>匯出擺位檔</button>
            </div>
            <p className={css.note}>
                {demo
                    ? '練習不會自動儲存，關閉前請匯出。'
                    : reuse
                      ? '用放置表面取代檔案中的固定主台。整團依台面中心、朝向和高度對齊，間距維持公尺原值。'
                      : '只包含模型庫物件與走位，外部連結會換成舞台座標。匯入時另加一份。'}
            </p>
        </div>
    );
}
