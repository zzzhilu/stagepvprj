import type { CSSProperties } from 'react';

const paths = {
    comment: 'M8 19H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6l-5 3zM7 9h10m-10 4h6',
    plus: 'M5 12h14M12 5v14',
    pen: 'M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5Zm10-10 4 4M12 21h9',
    close: 'm6 6 12 12M18 6 6 18',
    pin: 'm14 3 7 7-3 1-3.5 4 .5 4L5 9l4 .5L13 6zM10 14l-7 7',
    refresh: 'M20 5v5h-5M4 19v-5h5m11-4A8.4 8.4 0 0 0 5 7m-1 7a8.4 8.4 0 0 0 15 3',
    check: 'm4 12 5 5L20 6',
    reply: 'm10 5-7 6 7 6v-4q8 0 11 6 0-11-11-11z',
    menu: 'M5 12h.3m6.5 0h.3m6.5 0h.3',
    time: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
    send: 'm4 5 17 7-17 7 3-7-3-7Zm3 7h13',
    chevron: 'm6 9 6 6 6-6',
    movie: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM10 8l6 4-6 4z',
    bin: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
};
export function Icon({ name, size=16, style }: { name:keyof typeof paths; size?:number; style?:CSSProperties }) {
    return <svg width={size} height={size} style={style} viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth={name==='menu'?3.3:1.8} strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true"><path d={paths[name]} /></svg>;
}
