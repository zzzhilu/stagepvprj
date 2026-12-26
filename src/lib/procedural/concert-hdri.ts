import { DataTexture, DataUtils, HalfFloatType, RGBAFormat, EquirectangularReflectionMapping,
    LinearSRGBColorSpace, LinearFilter, RepeatWrapping } from 'three';

// A linear, half-float panorama. Narrow side galleries, dim catwalk strips
// and a high back light give metal edges definition without filling the hall.
// Generated once per mounted environment, independent of the scene and LEDs.
export function concertHdri() {
    const w = 256, h = w / 2;
    const pixels = new Uint16Array(w * h * 4);
    const half = DataUtils.toHalfFloat;
    const band = (a: number) => Math.max(0, 1 - a * a) ** 2;
    for (let j = 0; j < h; j++) {
        const v = (j + .5) / h - .5;
        for (let i = 0; i < w; i++) {
            const u = (i + .5) / w;
            const side = Math.abs(Math.abs(u - .5) - .25);
            const rail = band((v - .06) / .012) * (Math.cos(48 * Math.PI * u) > .1 ? 1.3 : .02);
            const wing = band((v - .17) / .022) * band(side / .092) * 6;
            const roof = band((v - .32) / .024) * band((u - .5) / .11) * 4;
            const cool = (v > 0 ? .036 : .009) + wing + roof;
            const k = (j * w + i) * 4;
            pixels[k] = half(cool * .78 + rail);
            pixels[k + 1] = half(cool * .875 + rail * .82);
            pixels[k + 2] = half(cool + rail * .68);
            pixels[k + 3] = half(1);
        }
    }
    const map = new DataTexture(pixels, w, h, RGBAFormat, HalfFloatType);
    map.name = 'StagePV / Concert';
    map.colorSpace = LinearSRGBColorSpace;
    map.mapping = EquirectangularReflectionMapping;
    map.wrapS = RepeatWrapping;
    map.magFilter = map.minFilter = LinearFilter;
    map.needsUpdate = true;
    return map;
}
