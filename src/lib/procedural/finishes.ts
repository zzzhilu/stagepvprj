import * as T from 'three';
import { addShaderPatch } from '../shader-patch';

export const finishNames = {
    graphite: '石墨巡演',
    walnut: '胡桃木劇場',
    pearl: '銀灰音樂廳',
};
export type Finish = keyof typeof finishNames;
export function defaultFinish(id: string): Finish {
    return id === 'tmc' ? 'pearl' : id === 'tour-club' ? 'walnut' : 'graphite';
}

// Independent array layers keep coarse mip levels from bleeding across materials.
// Each texel stores linear reflectance, roughness, metalness and LED response.
const skins = {
    acoustic: [2.4, 3.6, 0.86, 0.02, 0.46],
    wood: [1.6, 3.2, 0.61, 0.04, 0.44],
    deck: [2.4, 1.2, 0.39, 0.09, 0.84],
    concrete: [3.6, 3.6, 0.79, 0.02, 0.42],
    drape: [2.4, 6, 0.98, 0, 0.12],
    truss: [0.6, 0.6, 0.34, 0.66, 0.57],
    shell: [0.48, 0.48, 0.76, 0.06, 0.25],
    grille: [0.24, 0.24, 0.52, 0.48, 0.26],
    velvet: [0.46, 0.46, 0.94, 0, 0.3],
    carpet: [0.9, 0.9, 0.96, 0, 0.21],
    panel: [2.4, 1.2, 0.48, 0.28, 0.52],
} as const;
export type Skin = keyof typeof skins;
const names = Object.keys(skins) as Skin[];
export function skinLayer(skin: Skin) {
    return names.indexOf(skin);
}
const N = 256;
let atlas: T.DataArrayTexture | undefined;
export function finishAtlas() {
    if (atlas) return atlas;
    const bytes = new Uint8ClampedArray(N * N * 4 * names.length);
    let seed = 20261223;
    const grain = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296 - 0.5;
    };
    const tau = 2 * Math.PI;
    for (const [layer, name] of names.entries()) {
        const [, , rough, metal, response] = skins[name];
        for (let y = 0; y < N; y++) {
            const brushing = grain();
            for (let x = 0; x < N; x++) {
                const u = x / N,
                    v = y / N,
                    n = grain(),
                    a = x % 128,
                    b = y % 128;
                let light = 0.8 + n * 0.09,
                    r = rough + n * 0.06;
                switch (name) {
                    case 'acoustic': {
                        const rib = x % 8;
                        light = (rib === 0 ? 0.19 : rib === 1 ? 0.91 : 0.64) + n * 0.1;
                        if (a < 3 || b < 2) light = 0.075;
                        else if (a === 3 || b === 2) light = 0.98;
                        break;
                    }
                    case 'wood': {
                        const slat = x % 16;
                        const warp = Math.sin(v * tau + u * tau * 4) * 0.64 + Math.cos(v * tau * 3) * 0.16;
                        light =
                            0.69 +
                            0.085 * Math.sin(77 * u * tau + warp) +
                            0.1 * Math.sin(Math.floor(x / 16) * 37) +
                            n * 0.06;
                        if (slat < 3 || y < 2) light = 0.055;
                        else if (slat === 3) light = 0.98;
                        break;
                    }
                    case 'deck': {
                        const scuff = Math.sin(v * 87 * tau + 0.8 * Math.cos(u * tau * 2));
                        light = 0.73 + 0.06 * scuff + n * 0.09;
                        r += scuff * 0.045 + brushing * 0.06;
                        if (x < 2 || y < 3) {
                            light = 0.045;
                            r = 0.94;
                        } else if (x === 2 || y === 3) light = 1;
                        const d = Math.hypot(Math.min(x, N - x) - 7, (Math.min(y, N - y) - 11) * 0.5);
                        if (d < 2) {
                            light = d < 1 ? 0.12 : 0.92;
                            r = 0.24;
                        }
                        break;
                    }
                    case 'concrete':
                        light =
                            0.71 +
                            n * 0.18 +
                            0.035 * Math.cos(u * 7 * tau + Math.sin(v * 9 * tau)) +
                            0.045 * Math.sin(v * tau * 3 + Math.cos(u * tau * 4));
                        if (x < 2 || y < 2) light = 0.29;
                        if (n < -0.492) light *= 0.46;
                        break;
                    case 'drape': {
                        const fold = u * 8 * tau + 0.55 * Math.sin(u * 3 * tau) + 0.14 * Math.sin(v * tau);
                        light = 0.46 + 0.32 * Math.sin(fold) + 0.13 * Math.sin(fold * 2 - 0.6) + n * 0.045;
                        break;
                    }
                    case 'truss':
                        light = 0.79 + brushing * 0.24 + n * 0.065;
                        r += brushing * 0.1;
                        break;
                    case 'shell':
                        light = 0.72 + n * 0.25;
                        break;
                    case 'grille': {
                        const dx = ((x + 4 * (Math.floor(y / 8) % 2)) % 8) - 4,
                            dy = (y % 8) - 4;
                        light = dx * dx + dy * dy < 10 ? 0.035 : dy < 0 ? 0.86 : 0.55;
                        break;
                    }
                    case 'velvet': {
                        const edge = Math.min(x, N - 1 - x, y, N - 1 - y);
                        light = 0.6 + 0.25 * v + n * 0.15 + 0.045 * Math.sin(((x + y) * Math.PI) / 2);
                        if (edge < 8) light *= 0.46;
                        else if (edge < 11) light = 0.99;
                        else if (edge < 17) light *= 0.68;
                        break;
                    }
                    case 'carpet':
                        light = 0.66 + 0.24 * n + 0.07 * ((x + y) % 2);
                        break;
                    case 'panel':
                        light =
                            x < 2 || y < 3 ? 0.13 : x === 2 || y === 3 ? 0.97 : 0.71 + 0.1 * brushing + n * 0.05;
                        break;
                }
                const i = ((layer * N + y) * N + x) * 4;
                bytes[i] = light * 255;
                bytes[i + 1] = r * 255;
                bytes[i + 2] = metal * 255;
                bytes[i + 3] = response * 255;
            }
        }
    }
    atlas = new T.DataArrayTexture(new Uint8Array(bytes.buffer), N, N, names.length);
    atlas.wrapS = atlas.wrapT = T.RepeatWrapping;
    atlas.magFilter = T.LinearFilter;
    atlas.minFilter = T.LinearMipmapLinearFilter;
    atlas.generateMipmaps = true;
    atlas.needsUpdate = true;
    return atlas;
}

const neutral = {
    deck: 0x42454e,
    concrete: 0x515258,
    drape: 0x35333d,
    truss: 0xa3acb9,
    shell: 0x25282e,
    grille: 0x484d56,
    carpet: 0x303039,
    panel: 0x756e67,
    wood: 0x9e6a47,
    acoustic: 0x545965,
    velvet: 0x3d4b62,
};
const palettes: Record<Finish, Record<Skin, number>> = {
    graphite: neutral,
    walnut: {
        ...neutral,
        concrete: 0x594e46,
        deck: 0x4e443e,
        truss: 0x93897d,
        velvet: 0x295651,
        carpet: 0x393332,
        panel: 0x97714d,
    },
    pearl: { ...neutral, acoustic: 0x87848a, panel: 0xb2a699, velvet: 0x813642, carpet: 0x40343b, deck: 0x3f3c42 },
};

// Use the dominant face axis in metres. This also fixes the normalized box UVs
// stretching a single panel across a 35 metre wall.
export function dress(g: T.BufferGeometry, role: Skin, finish: Finish, chair = false, guide = false) {
    const pos = g.attributes.position,
        normal = g.attributes.normal;
    const coords = new Float32Array(pos.count * 3),
        colors = new Uint8Array(pos.count * 4);
    const tones = palettes[finish];
    // All vertices of a panel share a finish. Convert the palette from sRGB
    // once per skin rather than evaluating the transfer curve per vertex.
    const primary = role === 'acoustic' && finish === 'walnut' ? 'wood' : role;
    const tint = new T.Color(tones[primary]);
    const edge = role === 'deck' ? new T.Color(tones.shell) : tint;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i),
            y = pos.getY(i),
            z = pos.getZ(i);
        const nx = Math.abs(normal.getX(i)),
            ny = Math.abs(normal.getY(i)),
            nz = Math.abs(normal.getZ(i));
        const horizontal = ny >= nx && ny >= nz;
        const skin = primary === 'deck' && !horizontal ? 'shell' : primary;
        const [w, h] = skins[skin];
        const u = chair ? g.attributes.uv.getX(i) : (nx > nz && !horizontal ? z : x) / w;
        const v = chair ? g.attributes.uv.getY(i) : (horizontal ? z : y) / h;
        coords[i * 3] = u;
        coords[i * 3 + 1] = v;
        coords[i * 3 + 2] = skinLayer(skin);
        const color = skin === primary ? tint : edge;
        // Darker toe kicks and wall bases suggest contact without a shadow pass.
        const shade = chair
            ? Math.min(1, 0.52 + Math.max(0, y - 0.38) * 1.05)
            : !horizontal
              ? Math.min(1, 0.5 + Math.max(0, y) * 0.19)
              : normal.getY(i) < 0
                ? 0.53
                : 1;
        colors[i * 4] = Math.round(255 * color.r * shade);
        colors[i * 4 + 1] = Math.round(255 * color.g * shade);
        colors[i * 4 + 2] = Math.round(255 * color.b * shade);
        colors[i * 4 + 3] = guide ? 255 : 0;
    }
    g.setAttribute('finishUV', new T.BufferAttribute(coords, 3));
    g.setAttribute('finishTint', new T.BufferAttribute(colors, 4, true));
    return g;
}

export function applyFinish(mat: T.MeshStandardMaterial, serviceLights: 'ambient' | 'constant' = 'ambient') {
    const patchKey = serviceLights === 'constant' ? 'venue-pbr-2-constant' : 'venue-pbr-2';
    const added = addShaderPatch(mat, patchKey, (shader) => {
        shader.uniforms.venueMap = { value: finishAtlas() };
        shader.vertexShader =
            `attribute vec3 finishUV; attribute vec4 finishTint;
            varying vec3 vFinishUV; varying vec4 vFinishTint;
        ` +
            shader.vertexShader.replace(
                '#include <begin_vertex>',
                `
            #include <begin_vertex>
            vFinishUV=finishUV;vFinishTint=finishTint;`,
            );
        shader.fragmentShader =
            `#define VENUE_FINISHED
            uniform highp sampler2DArray venueMap;
            varying vec3 vFinishUV; varying vec4 vFinishTint;
        ` +
            shader.fragmentShader
                .replace(
                    '#include <color_fragment>',
                    `
            #include <color_fragment>
            vec4 venueSurface=texture(venueMap,vFinishUV);
            diffuseColor.rgb=vFinishTint.rgb*venueSurface.r;`,
                )
                .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=venueSurface.g;')
                .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=venueSurface.b;')
                .replace(
                    '#include <opaque_fragment>',
                    `
            // Cheap angular reflection of the dim house lights. Zero ambient
            // also extinguishes this term. Match /v2's view-dependent band.
            vec3 eyeRay = -normalize(vViewPosition);
            float reflectedY = inverseTransformDirection(reflect(eyeRay,normal),viewMatrix).y;
            float grazing = 1.0 - abs(dot(eyeRay,normal));
            float strip = 1.0 - smoothstep(.025,.25,abs(reflectedY-.26));
            float metal = smoothstep(.26,.66,venueSurface.b);
            vec3 houseLevel = ${serviceLights === 'constant' ? 'vec3(1.)' : 'min(ambientLightColor * 100.,vec3(1.))'};
            // The editor's direct ACES output compresses near-black values.
            #ifdef TONE_MAPPING
                houseLevel *= 2.1;
            #endif
            outgoingLight += vec3(.078,.05,.026) * vFinishTint.a * houseLevel;
            vec3 serviceLight = vec3(.021,.028,.038) * houseLevel;
            outgoingLight += serviceLight * metal * (1. - venueSurface.g) * (.21 + .45*grazing + 1.55*strip);
            #include <opaque_fragment>`,
                );
    });
    if (added) mat.needsUpdate = true;
}
