import * as T from 'three';
import { DEFAULT_SPILL } from '@/lib/stage-lighting';
import { applyFinish, finishAtlas, skinLayer } from '@/lib/procedural/finishes';
import { addShaderPatch } from '@/lib/shader-patch';

// Safari WebGL uses the same native renderer and material atlas as the main viewer.
// Keep the venue, camera, textures, light controls and instance buffers.
// Zone values are stored as square roots in the same 16 by 1 texture as the GPU path.
const signal = `
uniform sampler2D sourceMap;
uniform float sourceVideo, fromFile, enabledLED, phase;
vec3 signalColor(vec2 p) {
    vec4 s = texture2D(sourceMap,p);
    if (sourceVideo > .5) s = sRGBTransferEOTF(s);
    return s.rgb * s.a;
}
vec3 gradientLED(float x) {
    return mix(vec3(.015,.18,1.),vec3(1.,.045,.19),smoothstep(.18,.82,x+sin(phase)*.2));
}
vec3 screenColor(vec2 p) {
    if (fromFile>.5) return signalColor(p);
    float wave = sin(p.x*7.+phase)*.18+sin(p.x*13.-phase)*.06+.48;
    float d=abs(p.y-wave);
    float stripes=pow(sin(d*110.-phase*4.)*.5+.5,6.);
    return gradientLED(p.x)*(.035+.045/(d+.045)+stripes*.32)
        +vec3(1.,.65,.4)*(1.-smoothstep(0.,.028,d));
}`;

// Reproject across the closest two faces of a four-sided screen.
const lighting = `
uniform vec3 wall, trunk;
uniform float span, powerLED, propLED;
uniform sampler2D samplesLED;
varying vec3 vStage;
vec3 foldStage(vec3 d,vec2 face) {
    return vec3(d.x*face.y-d.z*face.x,d.y,dot(d.xz,face)+span*.5);
}
vec3 spillAt(vec3 d,vec2 face,vec3 n) {
    float u=clamp(-d.x/span+.5,.06,.94);
    vec3 ray=d+vec3((u-.5)*span,0.,0.);
    float falloff=1./(1.+dot(ray,ray)/(span*span*.24));
    vec3 dir=normalize(ray);
    vec3 worldRay=vec3(dir.x*face.y+dir.z*face.x,dir.y,dir.z*face.y-dir.x*face.x);
    float facing=max(0.,dot(n,worldRay))*.88+.12;
    vec3 s=texture2D(samplesLED,vec2(u,.5)).rgb;
    vec3 tint=fromFile>.5 ? s*s : gradientLED(u)*.32;
    return tint*falloff*facing*(.02+.98*smoothstep(-.1,.18,-dir.z));
}`;

// Floor reflections and contact shadows are limited to the deck batch.
const receive = `
vec3 nStage=inverseTransformDirection(normal,viewMatrix);
vec3 deltaLED=wall-vStage;
vec3 eyeStage=vStage-cameraPosition;
#ifdef FOUR_SIDED
    vec2 sides=1.-2.*step(vec2(0.),deltaLED.xz);
    vec2 faceX=vec2(sides.x,0.), faceZ=vec2(0.,sides.y);
    float band=max(.001,min(span*.55,max(abs(deltaLED.x),abs(deltaLED.z))));
    vec3 stageLight=mix(spillAt(foldStage(deltaLED,faceZ),faceZ,nStage),
        spillAt(foldStage(deltaLED,faceX),faceX,nStage),
        smoothstep(-band,band,abs(deltaLED.x)-abs(deltaLED.z)));
    vec2 face=abs(deltaLED.x)>=abs(deltaLED.z)?faceX:faceZ;
    deltaLED=foldStage(deltaLED,face);
    eyeStage=vec3(eyeStage.x*face.y-eyeStage.z*face.x,eyeStage.y,dot(eyeStage.xz,face));
#else
    vec3 stageLight=spillAt(deltaLED,vec2(0.,1.),nStage);
#endif
float intensityLED=enabledLED*powerLED;
stageLight*=intensityLED*(.45+.55*smoothstep(.3,1.,powerLED));
#ifdef CASE_LED
    float hardwareMask=smoothstep(.26,.66,metalnessFactor);
    stageLight*=propLED*(.2+.75*hardwareMask);
    float yLight=reflect(normalize(vStage-cameraPosition),nStage).y;
    float edgeLight=1.-abs(dot(normalize(vStage-cameraPosition),nStage));
    float rimLight=1.-smoothstep(.025,.25,abs(yLight-.26));
    stageLight+=vec3(.021,.028,.038)*hardwareMask*(1.-roughnessFactor)*(.21+.45*edgeLight+1.55*rimLight);
#else
    stageLight*=venueSurface.a*(venueSurface.r*.8+.35);
#endif
#ifdef DECK_LED
    vec3 slope=eyeStage*vec3(1.,-1.,1.);
    vec3 hit=slope*(deltaLED.z/min(-.01,slope.z))-deltaLED;
    vec2 coord=hit.xy/vec2(span,span*.43)+.5;
    vec2 edge=abs(coord-.5);
    float mask=(1.-smoothstep(.455,.55,max(edge.x,edge.y)))*smoothstep(.1,1.,-eyeStage.z)
        *smoothstep(0.,.1,-deltaLED.z)*smoothstep(.9,.98,nStage.y)*venueSurface.a;
    stageLight+=screenColor(clamp(coord,0.,1.))*mask*(1.-venueSurface.g)*venueSurface.r*.36*intensityLED;
    vec2 q=abs(vStage.xz-trunk.xz)-vec2(.9,.75);
    float contact=.3+.7*smoothstep(0.,.65,length(max(q,0.)));
    outgoingLight*=contact;
    stageLight*=contact;
#endif
outgoingLight+=stageLight;
`;

// Same brushed edges, hardware, lid and recessed handle as the node material.
const caseSkin = `
vec2 fc=abs(vCaseUv-.5);
float rim=smoothstep(.469,.478,max(fc.x,fc.y));
float corner=smoothstep(.424,.431,min(fc.x,fc.y));
float lid=1.-smoothstep(.023,.031,abs(vCaseY-.34));
float latch=1.-smoothstep(.034,.041,max(abs(fc.x-.31),abs(vCaseY-.34)*.32));
float handle=max(fc.x*.63,abs(vCaseY+.04));
float bezel=1.-smoothstep(.106,.116,handle);
float recess=1.-smoothstep(.087,.096,handle);
float grip=1.-smoothstep(.013,.021,max(fc.x*.14,abs(vCaseY+.04)));
float hardware=max(max(rim,corner),max(max(lid,latch),bezel-recess+grip));
float grain=texture(venueMap,vec3(vCaseUv*3.,${skinLayer('shell')}.0)).r;
diffuseColor.rgb=mix(vec3(.027,.031,.042)*grain*(1.-recess*.85),
    vec3(.32,.35,.4)*grain*(1.+corner*.55+latch*.4),hardware);
`;

export function glPreview(mobile: boolean, webkit: boolean) {
    const renderer = new T.WebGLRenderer({ antialias: !mobile, preserveDrawingBuffer: webkit });
    const clock = new T.Uniform(0),
        power = new T.Uniform<number>(DEFAULT_SPILL),
        screenOn = new T.Uniform(1),
        propPower = new T.Uniform(1),
        custom = new T.Uniform(0),
        center = new T.Uniform(new T.Vector3()),
        width = new T.Uniform(18),
        caseCenter = new T.Uniform(new T.Vector3());
    const placeholder = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    placeholder.needsUpdate = true;
    placeholder.colorSpace = T.SRGBColorSpace;
    const inputs = {
        sourceMap: new T.Uniform<T.Texture>(placeholder),
        phase: clock,
        fromFile: custom,
        enabledLED: screenOn,
        powerLED: power,
        propLED: propPower,
        wall: center,
        trunk: caseCenter,
        span: width,
    };
    const target = new T.WebGLRenderTarget(16, 1, { depthBuffer: false, stencilBuffer: false });
    const u = { ...inputs, samplesLED: { value: target.texture }, sourceVideo: { value: 0 } };
    const reduce = new T.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: u,
        vertexShader: 'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:
            signal +
            `
            varying vec2 coord;
            void main(){
                vec3 sum=vec3(0.);
                for(int i=0;i<16;i++)sum+=signalColor(vec2(coord.x+(i%2==1?1.:-1.)/64.,(float(i)+.5)/16.));
                gl_FragColor=vec4(sqrt(sum/16.),1.);
            }`,
    });
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2), reduce);
    quad.frustumCulled = false;
    const lens = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const wall = new T.ShaderMaterial({
        side: T.DoubleSide,
        uniforms: u,
        vertexShader: `varying vec2 coord;
            void main(){coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader:
            signal +
            `
            varying vec2 coord;
            void main(){
                gl_FragColor=vec4(screenColor(coord)*enabledLED,1.);
                #include <colorspace_fragment>
            }`,
    });
    function surface(kind: 'base' | 'deck' | 'prop', inRound: boolean) {
        const material = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.78 });
        const prop = kind === 'prop';
        if (!prop) applyFinish(material, 'constant');
        addShaderPatch(material, 'quick-' + kind + '-' + inRound, (shader) => {
            Object.assign(shader.uniforms, u);
            const common = 'varying vec2 vCaseUv; varying float vCaseY;\n';
            shader.vertexShader =
                (prop ? common : '') +
                'varying vec3 vStage;\n' +
                shader.vertexShader.replace(
                    '#include <project_vertex>',
                    `
                    #include <project_vertex>
                    vec4 stagePos=vec4(transformed,1.);
                    #ifdef USE_INSTANCING
                        stagePos=instanceMatrix*stagePos;
                    #endif
                    vStage=(modelMatrix*stagePos).xyz;
                    ${prop ? 'vCaseUv=uv;vCaseY=position.y;' : ''}`,
                );
            if (prop) {
                shader.uniforms.venueMap = { value: finishAtlas() };
                shader.fragmentShader =
                    common +
                    'uniform highp sampler2DArray venueMap;\n' +
                    shader.fragmentShader
                        .replace('#include <color_fragment>', caseSkin)
                        .replace(
                            '#include <roughnessmap_fragment>',
                            'float roughnessFactor=mix(.84,.36,hardware);',
                        )
                        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=.55*hardware;');
            }
            const defs =
                (prop ? '#define CASE_LED\n' : '') +
                (kind === 'deck' ? '#define DECK_LED\n' : '') +
                (inRound ? '#define FOUR_SIDED\n' : '');
            shader.fragmentShader =
                defs +
                signal +
                lighting +
                '\n' +
                shader.fragmentShader.replace(
                    '#include <opaque_fragment>',
                    receive + '\n#include <opaque_fragment>',
                );
        });
        return material;
    }
    return {
        renderer,
        gpu: false,
        clock,
        power,
        screenOn,
        propPower,
        center,
        width,
        caseCenter,
        custom,
        placeholder,
        screenMat: wall,
        base: surface('base', false),
        deck: surface('deck', false),
        endProp: surface('prop', false),
        round: { base: surface('base', true), deck: surface('deck', true), prop: surface('prop', true) },
        body: new T.MeshStandardMaterial({ color: 0x16181c, roughness: 0.72 }),
        setSource(tex: T.Texture) {
            inputs.sourceMap.value = tex;
            custom.value = +(tex !== placeholder);
            u.sourceVideo.value = +(tex instanceof T.VideoTexture);
        },
        reduceSignal() {
            renderer.setRenderTarget(target);
            try {
                renderer.render(quad, lens);
            } finally {
                renderer.setRenderTarget(null);
            }
        },
        dispose() {
            target.dispose();
            reduce.dispose();
            quad.geometry.dispose();
            renderer.dispose();
            renderer.forceContextLoss();
        },
    };
}
