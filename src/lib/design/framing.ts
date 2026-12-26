// Only opted-in cameras widen on a narrow display. Untagged legacy shots
// use their authored vertical field of view regardless of device orientation.
export function fitFov(vertical: number, aspect: number, frameAspect?: number) {
    if (!frameAspect || aspect <= 0 || !Number.isFinite(aspect) || aspect >= frameAspect) return vertical;
    return Math.min(120, 360 / Math.PI * Math.atan(Math.tan(vertical * Math.PI / 360) * frameAspect / aspect));
}
