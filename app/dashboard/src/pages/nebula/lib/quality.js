const QUALITY_TIERS = ["high", "medium", "low"];
const PARTICLE_COUNTS = {
  high: 3e4,
  medium: 16e3,
  low: 8e3
};
const MAX_PIXEL_RATIO = { desktop: 2, mobile: 2.5, low: 1 };
const TRANSMISSION_SCALE = {
  high: 0.5,
  medium: 0.35,
  low: 0
};
const MIN_TRANSMISSION_SCALE = 0.25;
const MOBILE_BREAKPOINT = 768;
const isMobile = (signals) => signals.coarsePointer || signals.viewportWidth < MOBILE_BREAKPOINT;
function detectTier(signals) {
  const cores = signals.hardwareConcurrency ?? 4;
  const memory = signals.deviceMemory ?? 8;
  if (signals.saveData === true || cores <= 2 || memory <= 2)
    return "low";
  if (cores <= 4 || memory <= 4)
    return "medium";
  return "high";
}
const effectivePixelRatio = (devicePixelRatio, maxPixelRatio) => Math.max(1, Math.min(devicePixelRatio, maxPixelRatio));
function resolveQuality(signals, overrides = {}) {
  const tier = overrides.tier ?? detectTier(signals);
  let maxPixelRatio = isMobile(signals) ? MAX_PIXEL_RATIO.mobile : MAX_PIXEL_RATIO.desktop;
  if (tier === "low")
    maxPixelRatio = MAX_PIXEL_RATIO.low;
  const mobile = isMobile(signals);
  if (mobile && tier === "medium") maxPixelRatio = 2;
  const bloom = tier === "high" && !signals.reducedMotion;
  return {
    tier,
    particleCount: mobile && tier === "medium" ? 24000 : PARTICLE_COUNTS[tier],
    pixelRatio: effectivePixelRatio(signals.devicePixelRatio, maxPixelRatio),
    maxPixelRatio,
    bloom,
    antialias: tier !== "low" && !bloom && signals.devicePixelRatio < 2,
    transmission: TRANSMISSION_SCALE[tier],
    adaptive: overrides.tier === void 0
  };
}
function degradeQuality(profile) {
  if (profile.bloom)
    return { ...profile, bloom: false };
  if (profile.transmission > MIN_TRANSMISSION_SCALE) {
    return { ...profile, transmission: MIN_TRANSMISSION_SCALE };
  }
  if (profile.pixelRatio > 1) {
    const maxPixelRatio = Math.max(1, Math.round((profile.pixelRatio - 0.5) * 2) / 2);
    return { ...profile, maxPixelRatio, pixelRatio: maxPixelRatio };
  }
  return null;
}
export {
  MAX_PIXEL_RATIO,
  PARTICLE_COUNTS,
  QUALITY_TIERS,
  TRANSMISSION_SCALE,
  degradeQuality,
  detectTier,
  effectivePixelRatio,
  resolveQuality
};
