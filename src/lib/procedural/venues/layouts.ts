import type { VenueLayout, VenueLayoutOption } from '../types';

export const DOME = 'taipei-dome';
export const ARENA = 'taipei-arena';

export interface ConcertPlan extends VenueLayoutOption {
    /** House-space downstage edge, in metres. */
    front: number;
    reversed?: boolean;
}

const dome: ConcertPlan[] = [
    { id: 'end', name: '內野遠端 · 座席', stage: [24, 16, 1.6], front: 29.1, floor: '地面排椅' },
    {
        id: 'standing',
        name: '內野遠端 · 站席',
        stage: [24, 16, 1.6],
        front: 29.1,
        floor: '站席分區圍欄',
        note: '六區站席以圍欄表示，座椅數只列看台。',
    },
    { id: 'near', name: '內野近端', stage: [24, 16, 1.6], front: 67.7, floor: '地面排椅' },
    { id: 'center', name: '中央四面', stage: [24, 24, 1.6], front: 77.15, floor: '地面排椅' },
    {
        id: 'theatre',
        name: '外野劇場',
        stage: [24, 16, 1.6],
        front: 53.2,
        reversed: true,
        floor: '地面排椅',
        note: '圖面總計標示 3,244 席。模型按分區圖含兩側各 294 席，共 3,832 張地面椅。',
    },
];

const arena: ConcertPlan[] = [
    { id: 'end', name: '遠端', stage: [24, 14, 1.4], front: -19, floor: '示意排椅' },
    { id: 'center', name: '中央四面', stage: [16, 16, 1.4], front: 8, floor: '示意排椅' },
];

export function concertPlans(id: string) {
    return id === DOME ? dome : id === ARENA ? arena : undefined;
}

export function concertPlan(id: string, layout?: VenueLayout | string | null) {
    const plans = concertPlans(id);
    return plans?.find((p) => p.id === layout) ?? plans?.[0];
}
type XYZ = [number, number, number];
export type ConcertView = { eye: XYZ; target: XYZ; v: number; h: number };

// Half-angle tangents keep the same framing in portrait without moving
// the eye behind the arena wall. All cameras share the same stage origin.
export function concertViews(id: string, plan: ConcertPlan): ConcertView[] {
    const dome = id === DOME;
    const center = plan.id === 'center';
    const far = plan.id === 'end' || plan.id === 'standing';
    const [w, d, h] = plan.stage;
    const aim: XYZ = [0, center ? (dome ? 7.7 : 6.45) : 6.5, -d * 0.52];
    const rigZ = dome ? (65.15 - plan.front) * (plan.reversed ? -1 : 1) : -d / 2;
    const high = dome ? 29 : 16;
    return [
        { eye: [0, center ? 5.7 : 4.7, w * 1.21], target: aim, v: 0.425, h: 0.62 },
        { eye: [-w * 0.9, 8.3, w * 0.73], target: aim, v: 0.465, h: 0.68 },
        { eye: [0, h + 1.82, -2.2], target: [0, dome ? 10.1 : 7, dome ? 48 : 27], v: 0.6, h: 1.12 },
        {
            eye: [center ? 0.85 : 2.1, h + 1.65, center ? 1.55 : -0.55],
            target: [center ? 0.2 : 1.45, h, -d * 0.32],
            v: 0.49,
            h: 0.85,
        },
        { eye: [-2, h + 1, rigZ + (far && dome ? -15 : 6)], target: [0, dome ? 40 : 22, rigZ], v: 0.69, h: 0.88 },
        {
            eye: dome ? [far ? 38 : 28, high, far ? 81 : 46] : [15.5, high, center ? 21 : 40],
            target: [0, dome ? 10 : 7, center ? -d * 0.5 : -1],
            v: 0.6,
            h: 0.92,
        },
    ];
}
