export type Point2 = [number, number];
export type Anchor = { pixel: Point2; world: Point2 };
export type Registration = {
    size: Point2;
    anchors: Anchor[];
    y: number;
    opacity: number;
};

export function within(point: Point2, size: Point2) {
    return point.every((v, i) => Number.isFinite(v) && v >= 0 && v <= size[i]);
}

export function span([x,z]: Point2, [a,b]: Point2) {
    return Math.hypot(x-a, z-b);
}

// Image origin is top left. Positive v maps to positive Z (audience).
// The first two anchors determine a rigid, uniform XZ similarity. Independent
// check points never silently stretch the drawing to hide a discrepancy.
export function registerPlan(plan: Registration) {
    const { size, anchors, y, opacity } = plan;
    if (size.length !== 2 || !size.every(v => Number.isInteger(v) && v >= 2 && v <= 65535))
        throw new Error('請提供原圖的像素寬度與高度。');
    if (anchors.length < 2 || anchors.length > 8) throw new Error('請準備兩個基準點，可再加一至六個檢核點。');
    if (!Number.isFinite(y) || Math.abs(y) > 200 || !(opacity >= 0.05 && opacity <= 1))
        throw new Error('請檢查平面高度與透明度。');
    for (const {pixel, world} of anchors) {
        if (pixel.length !== 2 || !within(pixel, size)) throw new Error('有定位點落在原圖之外。');
        if (world.length !== 2 || !world.every(v => Number.isFinite(v) && Math.abs(v) <= 1000))
            throw new Error('請輸入有效的場館 X、Z 座標。');
    }
    const [a, b] = anchors;
    const pixels = span(a.pixel, b.pixel), metres = span(a.world, b.world);
    if (pixels < 2 || metres < .01) throw new Error('A、B 兩點太近，請選距離較遠的兩個已知點。');
    const ratio = metres / pixels;
    if (Math.max(...size)*ratio > 2000) throw new Error('比例超出場館範圍，請確認世界座標以公尺填寫。');
    const bearing = (a: Point2,b: Point2) => Math.atan2(b[1]-a[1], b[0]-a[0]);
    const angle = bearing(a.world, b.world) - bearing(a.pixel, b.pixel);
    const c = Math.cos(angle), s = Math.sin(angle);
    function world([u,v]: Point2): Point2 {
        const x = (u - a.pixel[0])*ratio, z = (v - a.pixel[1])*ratio;
        return [a.world[0]+x*c-z*s, a.world[1]+x*s+z*c];
    }
    function pixel([x,z]: Point2): Point2 {
        const dx = (x-a.world[0])/ratio, dz = (z-a.world[1])/ratio;
        return [a.pixel[0]+dx*c+dz*s, a.pixel[1]-dx*s+dz*c];
    }
    const errors = anchors.slice(2).map(anchor => span(anchor.world, world(anchor.pixel)));
    return {
        ratio, yaw: Math.atan2(-s,c), world, pixel, errors, residual: Math.max(0, ...errors),
        width: ratio*size[0], depth: ratio*size[1], center: world([size[0]/2,size[1]/2]),
    };
}
