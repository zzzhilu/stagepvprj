// Shared starting point for new projects and the stand-alone preview.
// Store the values individually so older projects can still override each channel.
export const CONCERT_LIGHTS = {
    ambientIntensity: 0.01,
    directionalIntensity: 0.04,
    envIntensity: 0.01,
} as const;

export const WORK_LIGHTS = {
    ambientIntensity: 2.55,
    directionalIntensity: 3.2,
    envIntensity: 1,
} as const;

export const DEFAULT_SPILL = 0.3;

// Only applied at creation. Previous projects keep their saved environment
// (including an explicit zero) and their historical fallback values.
export const DARK_HOUSE = {
    ambientIntensity: 0.045,
    directionalIntensity: 0.13,
    envIntensity: 0.48,
} as const;

export const NEW_PROJECT_LIGHTING = {
    ...DARK_HOUSE,
    envPreset: 'concert',
    perfectRenderEnabled: false, // Local HDRI works in the lightweight renderer.
    perfectLightScale: .9,
    contactShadow: false,
    ledSpillIntensity: .68,
} as const;
