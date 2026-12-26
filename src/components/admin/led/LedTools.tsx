'use client';

import { useState, type ReactNode } from 'react';

const paths = {
    board: 'M3 4h18v16H3zM3 10h18M9 10v10M15 4v6',
    undo:'M4 10h10a6 6 0 0 1 0 12h-2M9 5l-5 5 5 5',
    redo:'M20 10H10a6 6 0 0 0 0 12h2m3-17 5 5-5 5',
    plus:'M5 12h14M12 5v14', close:'M6 6l12 12M18 6 6 18',
    copy:'M8 8h13v13H8zM16 4H4v12',
    down:'M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5',
    up:'M4 15v5h16v-5M12 16V3m-5 5 5-5 5 5',
    save:'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-7h9v7',
    check:'m4 13 5 5L20 6',
    snap:'M4 3v10a8 8 0 1 0 16 0V3h-5v10a3 3 0 0 1-6 0V3zM4 8h5m6 0h5',
    left:'M3 3v18M7 6h14v4H7zM7 14h8v4H7z',
    right:'M21 3v18M3 6h14v4H3zM9 14h8v4H9z',
    top:'M3 3h18M6 7h4v14H6zM14 7h4v8h-4z',
    bottom:'M3 21h18M6 3h4v14H6zM14 9h4v8h-4z',
    centerX:'M12 2v20M3 6h18v4H3zM7 14h10v4H7z',
    centerY:'M2 12h20M6 3h4v18H6zM14 7h4v10h-4z',
    distributeX:'M3 4v16M21 4v16M10 6h4v12h-4zM3 12h7m4 0h7',
    distributeY:'M4 3h16M4 21h16M6 10h12v4H6zM12 3v7m0 4v7',
    row:'M3 7h5v10H3zM11 7h4v10h-4zM18 7h3v10h-3z',
    column:'M7 3h10v5H7zM7 11h10v4H7zM7 18h10v3H7z',
    wrap:'M3 4h8v6H3zM14 4h7v6h-7zM3 14h12v6H3zM18 14h3v6h-3z',
    image:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M16 8h1v1h-1z',
    help:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9 9a3 3 0 1 1 4.5 2.6q-1.5.8-1.5 2.4m0 3v.1',
    eye:'M2 12S5 5 12 5s10 7 10 7-3 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    off:'m3 3 18 18M5 7q-2 2-3 5s3 7 10 7q2 0 4-1M9 5q2-.5 3 0 6 0 10 7l-2 3',
    bin:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    panels:'M3 4h18v16H3zM9 4v16',
    rules:'M5 5h14M5 12h14M5 19h14M9 3v4m6 3v4M9 17v4',
};
export type Glyph = keyof typeof paths;
export function Svg({ name, size=16 }: { name:Glyph; size?:number }) {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}

export function Tool({ icon, children, label, active, onClick, disabled, test, className, buttonRef }: {
    buttonRef?: React.Ref<HTMLButtonElement>;
    icon?: Glyph; children?:ReactNode; label:string; active?:boolean; onClick:()=>void;
    disabled?:boolean; test?:string; className?:string;
}) {
    return <button type="button" ref={buttonRef} title={label} aria-label={label} aria-pressed={active} data-testid={test}
        className={className} onClick={onClick} disabled={disabled}>{icon && <Svg name={icon}/>}{children}</button>;
}

export function Field({ label, value, min=1, max=32768, commit, disabled, test, name }: {
    label:string; value:number; min?:number; max?:number; commit:(n:number)=>void;
    disabled?:boolean; test?:string; name?:string;
}) {
    const [text,setText] = useState<string>();
    return <label><span>{label}</span>
        <input type="number" inputMode={min<0 ? 'text' : 'numeric'} min={min} max={max} step={1}
            aria-label={name || label} value={text ?? value} data-testid={test} disabled={disabled}
            onChange={e => setText(e.target.value)} onFocus={e => e.target.select()}
            onBlur={e => {
                const v = e.currentTarget.valueAsNumber;
                if (text !== undefined && Number.isInteger(v) && v >= min && v <= max && v !== value) commit(v);
                setText(undefined);
            }} onKeyDown={e => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') { e.preventDefault();e.currentTarget.blur(); }
                if (e.key === 'Escape') { e.preventDefault();e.stopPropagation(); setText(undefined); }
            }}/>
    </label>;
}

export function TextField({label, value, commit, test, disabled}:{label:string;value:string;commit:(s:string)=>void;test?:string;disabled?:boolean}) {
    const [text,setText] = useState<string>();
    return <input type="text" aria-label={label} title={label} data-testid={test} value={text ?? value} disabled={disabled}
        maxLength={90} onChange={e=>setText(e.target.value)} onBlur={e=>{
            const next=e.target.value.trim();
            if (text!==undefined && next && next!==value) commit(next);
            setText(undefined);
        }} onKeyDown={e=>{
            if (e.nativeEvent.isComposing) return;
            if (e.key==='Enter') e.currentTarget.blur();
            if (e.key==='Escape') { e.preventDefault();e.stopPropagation();setText(undefined); }
        }}/>;
}
