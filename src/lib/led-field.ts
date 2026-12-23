import * as T from 'three';
import { addShaderPatch } from './shader-patch';

// One tiny linear-light atlas per canvas. The source textures remain owned by the LED meshes.
const LIMIT = 4;
type Source = { map: T.Texture; group: T.Object3D; bounds: T.Box3 };
export class LedField {
    sources = new Set<Source>();
    receivers = new Set<T.Material>();
    private target = new T.WebGLRenderTarget(8, LIMIT, { depthBuffer: false });
    private centers = Array.from({ length: LIMIT }, () => new T.Vector4());
    private axes = Array.from({ length: LIMIT }, () => new T.Vector3());
    private uniforms = {
        ledAtlas: { value: this.target.texture },
        ledCenters: { value: this.centers },
        ledAxes: { value: this.axes },
        ledCount: { value: 0 },
        ledPower: { value: 0 },
    };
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
            void main(){
                vec3 sum=vec3(0.);
                for(int i=0;i<4;i++) for(int j=0;j<8;j++){
                    vec2 uv=vec2(coord.x+(float(i)-1.5)/32.,(float(j)+0.5)/8.);
                    vec4 texel=texture2D(sourceMap,(transformUV*vec3(uv,1.)).xy);
                    sum+=(videoSRGB?sRGBTransferEOTF(texel):texel).rgb*texel.a;
                }
                gl_FragColor=vec4(sum/32.,1.);
            }`,
        }),
    );
    private center = new T.Vector3();
    private vertical = new T.Vector3();
    private size = new T.Vector3();

    update(gl: T.WebGLRenderer, power: number) {
        this.uniforms.ledCount.value = 0;
        this.uniforms.ledPower.value = power;
        if (!this.receivers.size || !this.sources.size || power <= 0) return;
        const previous = gl.getRenderTarget(),
            clear = gl.autoClear;
        const face = gl.getActiveCubeFace(),
            mip = gl.getActiveMipmapLevel();
        gl.autoClear = false;
        let i = 0;
        try {
            for (const { map, group, bounds } of this.sources) {
                let visible = true;
                for (let node: T.Object3D | null = group; node; node = node.parent) {
                    if (!node.visible) {
                        visible = false;
                        break;
                    }
                }
                if (!map.image || (map.image as HTMLVideoElement).readyState < 2 || !visible || bounds.isEmpty())
                    continue;
                group.updateWorldMatrix(true, false);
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
                u.sourceMap.value = map;
                u.transformUV.value.copy(map.matrix);
                u.videoSRGB.value =
                    !!(map as T.VideoTexture).isVideoTexture && map.colorSpace === T.SRGBColorSpace;
                this.target.viewport.set(0, i, 8, 1);
                gl.setRenderTarget(this.target);
                gl.render(this.quad, this.camera);
                if (++i === LIMIT) break;
            }
            this.uniforms.ledCount.value = i;
        } finally {
            this.quad.material.uniforms.sourceMap.value = null;
            gl.setRenderTarget(previous, face, mip);
            gl.autoClear = clear;
        }
    }

    bind(mat: T.Material) {
        const enabled = { value: 1 };
        this.receivers.add(mat);
        const added = addShaderPatch(mat, 'led-field-v2', (shader) => {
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
                uniform vec4 ledCenters[4];
                uniform vec3 ledAxes[4];
                uniform int ledCount;
                uniform float ledPower, ledReceive;
            ` +
                shader.fragmentShader.replace(
                    '#include <opaque_fragment>',
                    `
                if (ledReceive * ledPower > 0.) {
                    vec3 nWorld = inverseTransformDirection(normal, viewMatrix);
                    vec3 spill = vec3(0.);
                    for(int j=0;j<4;j++){
                        if(j>=ledCount) break;
                        vec3 delta = ledCenters[j].xyz - fieldPos;
                        vec3 axis = ledAxes[j];
                        float t = clamp(-dot(delta,axis)/max(dot(axis,axis),.01),-.4375,.4375);
                        vec3 ray = delta + axis*t;
                        float d2 = max(dot(ray,ray),.01);
                        float area = ledCenters[j].w;
                        float incidence = max(dot(nWorld,ray)*inversesqrt(d2),0.);
                        float row = (float(j)+.5)/4.;
                        vec3 nearColor = texture2D(ledAtlas,vec2(.5+t,row)).rgb;
                        vec3 wideColor = .5*(texture2D(ledAtlas,vec2(.25,row)).rgb+texture2D(ledAtlas,vec2(.75,row)).rgb);
                        spill += mix(nearColor,wideColor,d2/(area+d2)) * (.12+.88*incidence) * area/(area+3.*d2);
                    }
                    #ifdef VENUE_FINISHED
                        spill *= venueSurface.a * 1.8;
                    #endif
                    outgoingLight += spill * ledPower * (diffuseColor.rgb + vec3(.045)) * 2.;
                }
                #include <opaque_fragment>`,
                );
        });
        if (added) {
            this.switches.set(mat, enabled);
            mat.needsUpdate = true;
        }
        const toggle = this.switches.get(mat)!;
        toggle.value = 1;
        return () => {
            toggle.value = 0;
            this.receivers.delete(mat);
        };
    }
    private switches = new WeakMap<T.Material, { value: number }>();
    dispose() {
        this.target.dispose();
        this.quad.material.dispose();
        this.quad.geometry.dispose();
    }
}
