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
