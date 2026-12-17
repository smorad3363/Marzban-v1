import { Color } from "three";
import { smoothstep } from "../lib/math";
import { GALAXY_CORE, PALETTE } from "./palette";
const DEFAULT_GALAXY = {
  radius: 5.6,
  branches: 3,
  spin: 1.15,
  randomness: 0.42,
  randomnessPower: 2.8
};
const CENTRE_BOOST = 1.6;
const CENTRE_EXTENT = 0.08;
const PINK_SHARE = 0.1;
const CYAN_SHARE = 0.05;
const BIG_STAR_SHARE = 4e-3;
function armSpine(params, branch, distance) {
  const angle = branch / params.branches * Math.PI * 2 + distance * params.spin;
  return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance };
}
function generateGalaxy(params, random) {
  const { count, radius: maxRadius, branches, randomness, randomnessPower } = params;
  const positions = new Float32Array(count * 3);
  const offsets = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const inner = new Color(GALAXY_CORE.inner);
  const hot = new Color(GALAXY_CORE.hot);
  const middle = new Color(PALETTE.violet);
  const outer = new Color(PALETTE.cyan);
  const pink = new Color(PALETTE.pink);
  const color = new Color();
  const scatter = (distance) => Math.pow(random(), randomnessPower) * (random() < 0.5 ? 1 : -1) * randomness * (0.35 + distance * 0.55);
  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3;
    const distance = Math.pow(random(), 1.5) * maxRadius + 0.05;
    const spine = armSpine(params, i % branches, distance);
    positions[i3] = spine.x;
    positions[i3 + 1] = 0;
    positions[i3 + 2] = spine.z;
    offsets[i3] = scatter(distance);
    offsets[i3 + 1] = scatter(distance) * (0.25 + 0.55 * (1 - distance / maxRadius));
    offsets[i3 + 2] = scatter(distance);
    const t = distance / maxRadius;
    color.copy(hot).lerp(inner, smoothstep(0, CENTRE_EXTENT, t));
    color.lerp(middle, smoothstep(0.06, 0.6, t));
    color.lerp(outer, smoothstep(0.7, 1, t));
    const accent = random();
    if (accent < PINK_SHARE)
      color.lerp(pink, 0.85);
    else if (accent < PINK_SHARE + CYAN_SHARE)
      color.lerp(outer, 0.7);
    const brightness = (0.55 + random() * 0.45) * (0.4 + 0.6 * smoothstep(0, 0.35, t)) * (1 + (CENTRE_BOOST - 1) * (1 - smoothstep(0, CENTRE_EXTENT, t)));
    colors[i3] = color.r * brightness;
    colors[i3 + 1] = color.g * brightness;
    colors[i3 + 2] = color.b * brightness;
    scales[i] = random() < BIG_STAR_SHARE ? 1.2 + random() * 0.6 : 0.35 + random() * 0.85;
  }
  return { positions, offsets, colors, scales };
}
export {
  CENTRE_BOOST,
  DEFAULT_GALAXY,
  armSpine,
  generateGalaxy
};
