const PALETTE = {
  space: "#05060f",
  violet: "#7b5cff",
  cyan: "#00e5ff",
  pink: "#ff5ecb",
  danger: "#ff4d6d",
  success: "#2ef2c4"
};
const GALAXY_CORE = {
  inner: "#ffc98a",
  hot: "#fff1dc"
};
const STRENGTH_COLORS = {
  0: "#ff4d6d",
  1: "#ff7a45",
  2: "#ffb020",
  3: "#34d399",
  4: "#00e5ff"
};
const coreColor = (tone) => {
  if (tone === "idle")
    return PALETTE.violet;
  if (tone === "success")
    return PALETTE.success;
  return STRENGTH_COLORS[tone];
};
export {
  GALAXY_CORE,
  PALETTE,
  STRENGTH_COLORS,
  coreColor
};
