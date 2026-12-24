import { useRef, useState, type ReactNode } from 'react';
import { parseRigNumber } from '@/lib/rig-utils';
import { useStore, type StageObject } from '@/store/useStore';
import { followsCue } from '@/lib/stage-cue';
import { edit, usePlot } from './session';
import css from './plot.module.css';

export function CueCheck({ object, children }: { object: StageObject; children?: ReactNode }) {
    const active = usePlot((p) => p.active);
    return (
        <label className="flex items-center gap-2 min-h-10 cursor-pointer text-sm text-gray-200">
            <input
                className="size-5 accent-violet-400"
                type="checkbox"
                checked={followsCue(object)}
                onChange={(e) => {
                    const change = () =>
                        useStore.getState().updateObject(object.id, { cueTransform: e.target.checked });
                    if (active) edit(change);
                    else change();
                }}
            />
            {children ?? '跟隨 Cue 走位'}
        </label>
    );
}

// Preserve intermediate text such as a minus sign while typing. Only commit a
// complete number on Enter or blur, so typing one coordinate is one undo step.
export function Field({
    label,
    value,
    onChange,
    min = -1000,
    max = 1000,
    digits = 3,
}: {
    label: string;
    value: number;
    onChange: (n: number) => void;
    min?: number;
    max?: number;
    digits?: number;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const escape = useRef(false);
    const signed = min < 0 && max > 0;
    function flip() {
        const n = draft === null ? value : parseRigNumber(draft);
        if (n === undefined || !n || -n < min || -n > max) return;
        setDraft(null);
        onChange(-n);
    }
    return (
        <div className={css.numeric} data-signed={signed}>
            <label>
                <span>{label}</span>
                <input
                    aria-label={label}
                    inputMode="decimal"
                    type="text"
                    autoComplete="off"
                    value={draft ?? Number(value.toFixed(digits)).toString()}
                    onFocus={(e) => {
                        escape.current = false;
                        e.currentTarget.select();
                    }}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => {
                        const n = draft === null ? undefined : parseRigNumber(draft);
                        setDraft(null);
                        if (!escape.current && n !== undefined && n !== value && n >= min && n <= max) onChange(n);
                    }}
                    onKeyDown={(e) => {
                        if (!e.nativeEvent.isComposing && (e.key === 'Escape' || e.key === 'Enter')) {
                            escape.current = e.key === 'Escape';
                            e.preventDefault();
                            e.stopPropagation();
                            e.currentTarget.blur();
                        }
                    }}
                />
            </label>
            {signed && (
                <button
                    type="button"
                    aria-label={label + ' 切換正負'}
                    title="切換正負"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={flip}
                >
                    ±
                </button>
            )}
        </div>
    );
}
