// Wire format for the stage's projected image, not the source movie texture.
// Quantized x/y pairs stay flat so the same value is valid in Firestore.
export const INK_GRID = 10_000;
export const INK_COLORS = ['#FFD166', '#FF707B', '#72E6CD', '#FFFFFF'] as const;
export const INK_TOOLS = ['pen', 'arrow', 'box', 'oval'] as const;
export const MAX_INK_POINTS = 1900;
export const MAX_INK_STROKES = 96;
export const MAX_INK_BYTES = 24 * 1024;

export type FeedbackLens = {
    position: [number, number, number];
    quaternion: [number, number, number, number];
    fov: number;
    aspect: number;
};
export type InkStroke = {
    tool: typeof INK_TOOLS[number];
    color: typeof INK_COLORS[number];
    points: number[];
};
export type FeedbackInk = { camera: FeedbackLens; strokes: InkStroke[] };

// A single pen tap is a dot. Other tools need a visible drag or an
// ink-only comment could be saved with nothing to display.
export function hasInkExtent(tool: InkStroke['tool'], points: number[]) {
    if (tool === 'pen') return true;
    const x = points[0] !== points[2], y = points[1] !== points[3];
    return tool === 'arrow' ? x || y : x && y;
}

function shape(value: unknown, keys: string[]): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

function finite(value: unknown, min: number, max: number): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function validFeedbackLens(value: unknown): value is FeedbackLens {
    if (!shape(value, ['position', 'quaternion', 'fov', 'aspect'])) return false;
    const { position, quaternion, fov, aspect } = value;
    return Array.isArray(position) && position.length === 3 && [...position].every(n => finite(n, -100000, 100000)) &&
        Array.isArray(quaternion) && quaternion.length === 4 && [...quaternion].every(n => finite(n, -1.0001, 1.0001)) &&
        Math.abs(Math.hypot(...quaternion) - 1) < .0001 && finite(fov, 1, 160) && finite(aspect, .1, 10);
}

// Both server and viewer use this parser. Never spread arbitrary input into
// the stored value or turn a string from a comment into SVG markup.
export function parseFeedbackInk(value: unknown): FeedbackInk | null {
    if (!shape(value, ['camera', 'strokes']) || !validFeedbackLens(value.camera) ||
        !Array.isArray(value.strokes) || !value.strokes.length || value.strokes.length > MAX_INK_STROKES) return null;
    const { position, quaternion, fov, aspect } = value.camera;
    const ink: FeedbackInk = {
        camera: { position: [...position], quaternion: [...quaternion], fov, aspect },
        strokes: [],
    };
    let count = 0;
    for (const stroke of value.strokes) {
        if (!shape(stroke, ['tool', 'color', 'points'])) return null;
        const tool = INK_TOOLS.find(t => t === stroke.tool);
        const color = INK_COLORS.find(c => c === stroke.color);
        const p = stroke.points;
        if (!tool || !color || !Array.isArray(p) || !p.length || p.length % 2 ||
            (tool !== 'pen' && p.length !== 4) || !hasInkExtent(tool, p)) return null;
        count += p.length / 2;
        if (count > MAX_INK_POINTS) return null;
        for (const n of p) if (!finite(n, 0, INK_GRID) || !Number.isInteger(n)) return null;
        ink.strokes.push({ tool, color, points: [...p] });
    }
    // The canonical form contains only ASCII keys, enum values and numbers.
    return JSON.stringify(ink).length <= MAX_INK_BYTES ? ink : null;
}

export type InkRect = { left: number; top: number; width: number; height: number };

// Keep the exact source frustum in a centered window, including on a narrow
// portrait device. tan(vFov / 2) scales with the visible height of a plane.
// Extra rows/columns outside the author's frame are covered by the overlay.
export function fitInkFrame(camera: FeedbackLens, canvas: InkRect, area: InkRect) {
    const cx = canvas.left + canvas.width / 2;
    const cy = canvas.top + canvas.height / 2;
    const maxW = Math.min(canvas.width, 2 * (cx - area.left), 2 * (area.left + area.width - cx));
    const maxH = Math.min(canvas.height, 2 * (cy - area.top), 2 * (area.top + area.height - cy));
    const height = Math.min(maxH, maxW / camera.aspect);
    if (!Number.isFinite(height) || height < 1) return null;
    const width = height * camera.aspect;
    const fov = Math.atan(Math.tan(camera.fov * Math.PI / 360) * canvas.height / height) * 360 / Math.PI;
    return { left: cx - width / 2, top: cy - height / 2, width, height, fov };
}
