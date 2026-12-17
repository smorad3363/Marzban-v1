import { useEffect, useState } from "react";

type Tilt = { x: number; y: number };
type OrientationWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};
const clamp = (n: number) => Math.max(-1, Math.min(1, n));
export const TILT_EVENT = "nebula-device-tilt";
export function useDeviceTilt() {
  const [permission, setPermission] = useState<"hidden" | "required" | "enabled" | "denied">("hidden");
  useEffect(() => {
    const mobile = window.matchMedia("(pointer: coarse)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sensor = window.DeviceOrientationEvent as OrientationWithPermission | undefined;
    let base: { beta: number; gamma: number } | null = null;
    let x = 0, y = 0;
    const emit = (detail: Tilt) => window.dispatchEvent(new CustomEvent<Tilt>(TILT_EVENT, { detail }));
    const reset = () => { base = null; x = y = 0; emit({x:0,y:0}); };
    const update = () => {
      reset();
      setPermission(!mobile.matches || reduced.matches || !sensor || !window.isSecureContext
        ? "hidden" : typeof sensor.requestPermission === "function" ? "required" : "enabled");
    };
    const move = (event: DeviceOrientationEvent) => {
      if (!mobile.matches || reduced.matches || document.hidden || !window.isSecureContext) return;
      if (event.beta === null || event.gamma === null || !Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return;
      if (!base) base = {beta:event.beta, gamma:event.gamma};
      const delta = (a: number,b: number) => ((a-b+540)%360)-180;
      const dx = delta(event.gamma,base.gamma);
      const dy = delta(event.beta,base.beta);
      const angle = (window.screen.orientation?.angle ?? (window as Window & {orientation?:number}).orientation ?? 0) * Math.PI / 180;
      const tx = clamp((dx*Math.cos(angle)+dy*Math.sin(angle))/25);
      const ty = clamp((dy*Math.cos(angle)-dx*Math.sin(angle))/25);
      x += (tx-x)*.24; y += (ty-y)*.24;
      emit({x,y});
    };
    update();
    window.addEventListener("deviceorientation",move,{passive:true});
    window.addEventListener("orientationchange",reset);
    document.addEventListener("visibilitychange",reset);
    mobile.addEventListener("change",update);
    reduced.addEventListener("change",update);
    return () => {
      window.removeEventListener("deviceorientation",move);
      window.removeEventListener("orientationchange",reset);
      document.removeEventListener("visibilitychange",reset);
      mobile.removeEventListener("change",update);
      reduced.removeEventListener("change",update);
      reset();
    };
  }, []);
  const enable = async () => {
    const sensor = window.DeviceOrientationEvent as OrientationWithPermission | undefined;
    if (!sensor?.requestPermission) return;
    try {
      setPermission(await sensor.requestPermission() === "granted" ? "enabled" : "denied");
    } catch { setPermission("denied"); }
  };
  return {permission, enable};
}
