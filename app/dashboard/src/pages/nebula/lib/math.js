const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (from, to, t) => from + (to - from) * t;
function damp(current, target, lambda, dt) {
  if (dt <= 0)
    return current;
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
function toNdc(x, y, width, height) {
  return [x / width * 2 - 1, 1 - y / height * 2];
}
export {
  clamp,
  damp,
  lerp,
  smoothstep,
  toNdc
};
