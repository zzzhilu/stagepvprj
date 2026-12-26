import * as T from 'three';
import { addShaderPatch } from './shader-patch';

// One tiny linear-light atlas per canvas. The source textures remain owned by the LED meshes.
// A four-sided screen with two independently movable front doors has five
// sources. Column 9 caches the broad colour formerly sampled per fragment.
const LIMIT = 5;
type Source = { map: T.Texture; group: T.Object3D; bounds: T.Box3 };
export class LedField {
    sources = new Set<Source>();
    receivers = new Set<T.Material>();
    private target = new T.WebGLRenderTarget(9, LIMIT, { depthBuffer: false });
    // Pixel samples depend on the texture frame and UVs, not the world pose.
    // A moving LED still updates its irradiance position on every frame.
    private rows = Array.from({ length: LIMIT }, () => ({
        id: -1, version: -1, matrix: new T.Matrix3(),
    }));
    private canvas?: HTMLCanvasElement;
    private clearRows = () => { for (const row of this.rows) row.id = -1; };
    private centers = Array.from({ length: LIMIT }, () => new T.Vector4());
    private axes = Array.from({ length: LIMIT }, () => new T.Vector3());
    private uniforms = {
        ledAtlas: { value: this.target.texture },
        ledCenters: { value: this.centers },
        ledAxes: { value: this.axes },
        ledCount: { value: 0 },
        ledPower: { value: 0 },
    };
    // Reflection capture also depends on motion and visibility, even if the
    // irradiance atlas stayed cached. Check every panel, including those past
    // the spill budget. Orbiting a static scene never dirties it.
    private probeSources = new WeakMap<Source, { world: T.Matrix4; uv: T.Matrix3; version: number; visible: boolean }>();
    private probeCount = -1;
    probeChanged() {
        let changed = this.probeCount !== this.sources.size;
        this.probeCount = this.sources.size;
        for (const source of this.sources) {
            const { group, map } = source;
            let visible = true;
            for (let p: T.Object3D | null = group; p; p = p.parent) {
                if (!p.visible) { visible = false; break; }
            }
            group.updateWorldMatrix(true, false);
            if (map.matrixAutoUpdate) map.updateMatrix();
            const row = this.probeSources.get(source);
            if (!row) {
                this.probeSources.set(source, { world: group.matrixWorld.clone(), uv: map.matrix.clone(),
                    version: map.source.version, visible });
                changed = true;
            } else if (row.visible !== visible || !row.world.equals(group.matrixWorld) ||
                !row.uv.equals(map.matrix) || row.version !== map.source.version) {
                row.visible = visible;
                row.version = map.source.version;
                row.world.copy(group.matrixWorld);
                row.uv.copy(map.matrix);
                changed = true;
            }
        }
        return changed;
    }
    private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    private quad = new T.Mesh(
        new T.PlaneGeometry(2, 2),
        new T.ShaderMaterial({
            depthTest: false,
            depthWrite: false,
            uniforms: {
                sourceMap: { value: null },
                transformUV: { value: new T.Matrix3() },
                videoSRGB: { value: false },
            },
            vertexShader: `varying vec2 coord;
            void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}`,
            fragmentShader: `varying vec2 coord;
            uniform sampler2D sourceMap;
            uniform mat3 transformUV;
            uniform bool videoSRGB;
            vec3 sampleZone(float x){
                vec3 sum=vec3(0.);
                for(int i=0;i<4;i++) for(int j=0;j<8;j++){
                    vec2 uv=vec2(x+(float(i)-1.5)/32.,(float(j)+0.5)/8.);
                    vec4 texel=texture2D(sourceMap,(transformUV*vec3(uv,1.)).xy);
                    sum+=(videoSRGB?sRGBTransferEOTF(texel):texel).rgb*texel.a;
                }
                return sum/32.;
            }
            void main(){
                float x=coord.x*(9./8.);
                vec3 result;
                if(x<1.){
                    result=sampleZone(x);
                } else {
                    // Original bilinear samples at 1/4 and 3/4 use zones
                    // 1,2,5,6. Offsets retain the same texture derivatives.
                    result=.25*(sampleZone(x-.875)+sampleZone(x-.75)+
                                sampleZone(x-.375)+sampleZone(x-.25));
                }
                gl_FragColor=vec4(result,1.);
            }`,
        }),
    );
    private center = new T.Vector3();
    private vertical = new T.Vector3();
    private size = new T.Vector3();
    private ranked: Source[] = [];
    private areas = new Float64Array(LIMIT);
    private available({ map, group, bounds }: Source) {
        if (!map.image || (map.image as HTMLVideoElement).readyState < 2 || bounds.isEmpty()) return false;
        for (let p: T.Object3D | null = group; p; p = p.parent) if (!p.visible) return false;
        return true;
    }

    // A set with many moving strips can register the main wall last. Keep the
    // largest visible emitters within the same five atlas rows. Equal areas
    // retain insertion order. No per-frame sorting or geometry allocation.
    private emitters() {
        const selected = this.ranked;
        selected.length = 0;
        if (this.sources.size <= LIMIT) return this.sources;
        for (const source of this.sources) {
            if (!this.available(source)) continue;
            const {group, bounds} = source;
            group.updateWorldMatrix(true, false);
            bounds.getSize(this.size);
            const world = group.matrixWorld;
            const width = Math.max(
                this.size.x * this.vertical.setFromMatrixColumn(world, 0).length(),
                this.size.z * this.vertical.setFromMatrixColumn(world, 2).length(),
            );
            const area = width * this.size.y * this.vertical.setFromMatrixColumn(world, 1).length();
            let slot = selected.length;
            while (slot && area > this.areas[slot - 1] + 0.0001) slot--;
            if (slot === LIMIT) continue;
            for (let j = Math.min(LIMIT - 1, selected.length); j > slot; j--) {
                selected[j] = selected[j - 1];
                this.areas[j] = this.areas[j - 1];
            }
            selected[slot] = source;
            this.areas[slot] = area;
        }
        return selected;
    }

    update(gl: T.WebGLRenderer, power: number) {
        this.uniforms.ledCount.value = 0;
        this.uniforms.ledPower.value = power;
        if (!this.receivers.size || !this.sources.size || power <= 0) return;
        const previous = gl.getRenderTarget(),
            clear = gl.autoClear;
        const face = gl.getActiveCubeFace(),
            mip = gl.getActiveMipmapLevel();
        if (this.canvas !== gl.domElement) {
            this.canvas?.removeEventListener('webglcontextrestored', this.clearRows);
            this.canvas = gl.domElement;
            this.canvas.addEventListener('webglcontextrestored', this.clearRows);
            this.clearRows();
        }
        let changed = false;
        let i = 0;
        try {
            const emitters = this.emitters();
            for (const source of emitters) {
                const { map, group, bounds } = source;
                if (emitters === this.sources) {
                    if (!this.available(source)) continue;
                    group.updateWorldMatrix(true, false);
                }
                const world = group.matrixWorld;
                bounds.getCenter(this.center).applyMatrix4(world);
                bounds.getSize(this.size);
                const axis = this.axes[i].setFromMatrixColumn(world, this.size.x >= this.size.z ? 0 : 2);
                axis.multiplyScalar(Math.max(this.size.x, this.size.z));
                this.centers[i].set(
                    this.center.x,
                    this.center.y,
                    this.center.z,
                    Math.max(
                        1,
                        axis.length() * this.size.y * this.vertical.setFromMatrixColumn(world, 1).length(),
                    ),
                );
                const u = this.quad.material.uniforms;
                if (map.matrixAutoUpdate) map.updateMatrix();
                const row = this.rows[i];
                // Only request a new atlas row on a new decoded frame, a new
                // source or a mapping edit. Paused video and stills are free.
                if (row.id === map.id && row.version === map.source.version && row.matrix.equals(map.matrix)) {
                    if (++i === LIMIT) break;
                    continue;
                }
                changed = true;
                gl.autoClear = false;
                u.sourceMap.value = map;
                u.transformUV.value.copy(map.matrix);
                u.videoSRGB.value =
                    !!(map as T.VideoTexture).isVideoTexture && map.colorSpace === T.SRGBColorSpace;
                this.target.viewport.set(0, i, 9, 1);
                gl.setRenderTarget(this.target);
                gl.render(this.quad, this.camera);
                row.id = map.id;
                row.version = map.source.version;
                row.matrix.copy(map.matrix);
                if (++i === LIMIT) break;
            }
            this.uniforms.ledCount.value = i;
        } finally {
            this.ranked.length = 0;
            this.quad.material.uniforms.sourceMap.value = null;
            if (changed) {
                gl.setRenderTarget(previous, face, mip);
                gl.autoClear = clear;
            }
        }
    }

    bind(mat: T.Material, response = 1) {
        const enabled = { value: 1 };
        this.receivers.add(mat);
        const added = addShaderPatch(mat, 'led-field-v3', (shader) => {
            Object.assign(shader.uniforms, this.uniforms, { ledReceive: enabled });
            shader.vertexShader =
                'varying vec3 fieldPos;\n' +
                shader.vertexShader.replace(
                    '#include <project_vertex>',
                    `
                #include <project_vertex>
                vec4 fieldVertex = vec4(transformed,1.);
                #ifdef USE_INSTANCING
                    fieldVertex = instanceMatrix * fieldVertex;
                #endif
                fieldPos = (modelMatrix * fieldVertex).xyz;`,
                );
            shader.fragmentShader =
                `
                varying vec3 fieldPos;
                uniform sampler2D ledAtlas;
                uniform vec4 ledCenters[${LIMIT}];
                uniform vec3 ledAxes[${LIMIT}];
                uniform int ledCount;
                uniform float ledPower, ledReceive;
            ` +
                shader.fragmentShader.replace(
                    '#include <opaque_fragment>',
                    `
                if (ledReceive * ledPower > 0.) {
                    vec3 nWorld = inverseTransformDirection(normal, viewMatrix);
                    vec3 spill = vec3(0.);
                    for(int j=0;j<${LIMIT};j++){
                        if(j>=ledCount) break;
                        vec3 delta = ledCenters[j].xyz - fieldPos;
                        vec3 axis = ledAxes[j];
                        float t = clamp(-dot(delta,axis)/max(dot(axis,axis),.01),-.4375,.4375);
                        vec3 ray = delta + axis*t;
                        float d2 = max(dot(ray,ray),.01);
                        float area = ledCenters[j].w;
                        float incidence = max(dot(nWorld,ray)*inversesqrt(d2),0.);
                        float row = (float(j)+.5)/${LIMIT}.;
                        vec3 nearColor = texture2D(ledAtlas,vec2((.5+t)*(8./9.),row)).rgb;
                        vec3 wideColor = texture2D(ledAtlas,vec2(8.5/9.,row)).rgb;
                        spill += mix(nearColor,wideColor,d2/(area+d2)) * (.12+.88*incidence) * area/(area+3.*d2);
                    }
                    #ifdef VENUE_FINISHED
                        spill *= venueSurface.a * 1.8;
                    #endif
                    outgoingLight += spill * ledPower * ledReceive * (diffuseColor.rgb + vec3(.045)) * 2.;
                }
                #include <opaque_fragment>`,
                );
        });
        if (added) {
            this.switches.set(mat, enabled);
            mat.needsUpdate = true;
        }
        const toggle = this.switches.get(mat)!;
        toggle.value = Number.isFinite(response) ? T.MathUtils.clamp(response, 0, 1) : 1;
        return () => {
            toggle.value = 0;
            this.receivers.delete(mat);
        };
    }
    private switches = new WeakMap<T.Material, { value: number }>();
    dispose() {
        this.canvas?.removeEventListener('webglcontextrestored', this.clearRows);
        this.canvas = undefined;
        this.clearRows();
        this.target.dispose();
        this.quad.material.dispose();
        this.quad.geometry.dispose();
    }
}
