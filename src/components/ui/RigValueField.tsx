'use client';

import { useRef, useState } from 'react';
import { parseRigNumber } from '@/lib/rig-utils';
import { useStore, type RigControl } from '@/store/useStore';

// Preserve double click on desktop. Touch users can tap once and enter a signed
// value even on a decimal keyboard that has no minus key.
export function RigValueField({ rig, value, color }: { rig: RigControl; value: number; color?: string }) {
    const [text, setText] = useState<string | null>(null);
    const cancel = useRef(false);
    const edit = () => { cancel.current = false; setText(String(value)); };
    const label = rig.name + ' 數值';
    if (text !== null) {
        return (
            <span className="flex items-center gap-1">
                {Math.min(rig.min, rig.max) < 0 && (
                    <button type="button" aria-label="切換正負號" tabIndex={-1}
                        className="text-xs text-white px-1.5 py-1 rounded bg-white/15"
                        onMouseDown={e => e.preventDefault()}
                        onPointerDown={e => {
                            e.preventDefault();
                            setText(text.startsWith('-') ? text.slice(1) : '-' + text.replace(/^\+/, ''));
                        }}>±</button>
                )}
                <input autoFocus inputMode="decimal" aria-label={label} value={text}
                    onChange={e => setText(e.currentTarget.value)} onFocus={e => e.currentTarget.select()}
                    onBlur={() => {
                        const n = parseRigNumber(text);
                        if (!cancel.current && n !== undefined) useStore.getState().setRigValue(rig.id, n);
                        setText(null);
                    }}
                    onKeyDown={e => {
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === 'Escape') cancel.current = true;
                        if (e.key === 'Escape' || e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                        }
                    }}
                    className="w-16 text-xs font-mono text-white bg-gray-900 border border-white/30 rounded px-1 text-right"
                    style={{ color }} />
            </span>
        );
    }
    const places = rig.type === 'translation' ? 2 : 0;
    const short = value.toFixed(places);
    const display = Number(short) === value ? short : Number(value.toFixed(4));
    return (
        <button type="button" className="text-xs text-gray-300 font-mono cursor-text select-none text-right shrink-0"
            style={{ color }} aria-label={label} title="雙擊輸入數值"
            onDoubleClick={edit}
            onPointerUp={e => { if (e.pointerType === 'touch' || e.pointerType === 'pen') edit(); }}
            onClick={e => { if (e.detail === 0) edit(); }}>
            {display}{rig.type === 'translation' ? 'm' : '°'}
        </button>
    );
}
