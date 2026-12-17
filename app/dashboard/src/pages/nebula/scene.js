/* Decorative scene adapted from Nebula Auth (MIT). See LICENSE and README.md. */
import { Color, NeutralToneMapping, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer } from "three";
import { Galaxy, POINT_SIZE } from "./scene/galaxy";
import { Starfield } from "./scene/starfield";
import { createGlowTexture } from "./scene/textures";
import { createPostProcessing } from "./scene/postprocessing";
import { PALETTE } from "./scene/palette";
import { resolveQuality } from "./lib/quality";

export function startGalaxy(canvas, onReady) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const hints = navigator;
  const quality = resolveQuality({
    viewportWidth: window.innerWidth, devicePixelRatio: window.devicePixelRatio || 1,
    coarsePointer: window.matchMedia("(pointer: coarse)").matches,
    hardwareConcurrency: hints.hardwareConcurrency, deviceMemory: hints.deviceMemory,
    saveData: hints.connection?.saveData, reducedMotion: media.matches,
  });
  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 1, .1, 120);
  const target = new Vector3();
  const renderer = new WebGLRenderer({canvas, alpha: false, antialias: false, powerPreference: "default"});
  let galaxy, stars, glow, post, observer;
  let frame = 0, last = 0, phase = .9, clock = 0, stopped = false, lost = false, announced = false;
  const mobile = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;
  let cameraDistance = 8, ratioCap = mobile ? quality.maxPixelRatio : Math.min(quality.maxPixelRatio, 1.5), slowFrames = 0;
  let px = 0, py = 0, x = 0, y = 0, active = 0, strength = 0;
  const abort = new AbortController();
  const opts = {signal: abort.signal, passive: true};
  const dispose = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    abort.abort();
    observer?.disconnect();
    post?.dispose(); galaxy?.dispose(); stars?.dispose(); glow?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  const fail = () => {
    onReady(false);
    dispose();
  };
  try {
    renderer.debug.onShaderError = fail;
    scene.background = new Color(PALETTE.space);
    renderer.toneMapping = NeutralToneMapping;
    renderer.toneMappingExposure = 1.05;
    glow = createGlowTexture();
    galaxy = new Galaxy({count: quality.particleCount, intensity: quality.bloom ? 1.1 : 1.35,
      sprite: glow, pointSize: quality.tier === "high" ? POINT_SIZE : POINT_SIZE * 1.3});
    galaxy.points.rotation.set(.62, 0, -.32);
    stars = new Starfield(quality.tier === "low" ? 600 : 1400, glow);
    scene.add(stars.points, galaxy.points);
    const uniforms = galaxy.points.material.uniforms;
    uniforms.uPointer = {value: new Vector2()};
    uniforms.uPointerStrength = {value: 0};
    uniforms.uAspect = {value: 1};
    const resize = () => {
      if (stopped || lost) return;
      const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
      const aspect = w / h, portrait = aspect < 1.1;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratioCap));
      renderer.setSize(w, h, false);
      post?.setPixelRatio(renderer.getPixelRatio());
      post?.setSize(w, h);
      cameraDistance = 8 + (aspect < 1 ? (1 - aspect) * 4 : 0);
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      camera.position.set(0,0,cameraDistance);
      camera.lookAt(0,0,0);
      camera.updateMatrixWorld();
      // Put the luminous core beside the center login, not under its input fields.
      const card = canvas.parentElement?.querySelector(".nebula-ring")?.getBoundingClientRect();
      const bounds = canvas.getBoundingClientRect();
      const coreX = portrait ? w * .5 : Math.max(w * .20, (card ? card.left - bounds.left : w * .5 - 240) - 65);
      const coreY = h * (portrait ? .76 : .61);
      const units = 2 * (cameraDistance + .6) * Math.tan(25 * Math.PI / 180) / h;
      target.set((coreX - w/2)*units, (h/2-coreY)*units, -.6);
      galaxy.points.position.copy(target);
      galaxy.setViewportScale(renderer.getDrawingBufferSize(new Vector2()).y / 1000);
      uniforms.uAspect.value = aspect;
    };
    resize();
    // Bloom is cosmetic; stay functional if floating-point render targets are unavailable.
    if (quality.bloom && renderer.extensions.has("EXT_color_buffer_float")) {
      try {post = createPostProcessing(renderer, scene, camera); resize();}
      catch {post = undefined; galaxy.setIntensity(1.35);}
    } else galaxy.setIntensity(1.35);
    const move = event => {
      if (event.pointerType === "touch" || media.matches) return;
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      px = Math.max(-1, Math.min(1, (event.clientX - r.left)/r.width*2-1));
      py = Math.max(-1, Math.min(1, 1-(event.clientY-r.top)/r.height*2));
      active = 1;
    };
    const reset = () => {px = py = active = 0;};
    const draw = (time) => {
      frame = 0;
      if (stopped || lost || document.hidden) return;
      try {
        const elapsed = last ? (time-last)/1000 : 1/60;
        const dt = Math.min(.05, elapsed);
        last = time;
        if (!media.matches) {
          phase += dt * .16; clock += dt;
          const ease = 1-Math.exp(-4*dt);
          x += (px-x)*ease; y += (py-y)*ease; strength += (active-strength)*ease;
          // Sustained slow rendering: first drop bloom, then reduce pixel ratio.
          slowFrames = elapsed > .042 ? slowFrames + 1 : Math.max(0,slowFrames-1);
          if (slowFrames > 75 && (post || ratioCap > 1)) {
            if (post) {post.dispose(); post = undefined; galaxy.setIntensity(1.35);}
            else {ratioCap = Math.max(1, ratioCap - .5); resize();}
            slowFrames = 0;
          }
        } else {phase = .9; clock = x = y = strength = 0;}
        galaxy.update({phase, clock, swirl: 0, burst: 0, flash: 0});
        uniforms.uPointer.value.set(x,y);
        uniforms.uPointerStrength.value = strength;
        camera.position.set(x*.60,y*.40,cameraDistance);
        camera.lookAt(0,0,0);
        if (post) post.render(dt); else renderer.render(scene,camera);
        if (stopped) return;
        if (!announced) {announced = true; onReady(true);}
        if (!media.matches) frame = requestAnimationFrame(draw);
      } catch {fail();}
    };
    const schedule = () => {
      if (!stopped && !lost && !document.hidden && !frame) {last = 0; frame = requestAnimationFrame(draw);}
    };
    const invalidate = () => {resize(); schedule();};
    observer = new ResizeObserver(invalidate);
    observer.observe(canvas);
    window.addEventListener("nebula-device-tilt",event => {
      if (media.matches) return;
      px = event.detail.x; py = -event.detail.y;
      active = Math.min(1, Math.hypot(px,py));
    },opts);
    window.addEventListener("pointermove",move,opts);
    window.addEventListener("blur",reset,opts);
    document.addEventListener("pointerleave",reset,opts);
    document.addEventListener("visibilitychange",() => {
      if (document.hidden) {cancelAnimationFrame(frame); frame = 0; reset();}
      else schedule();
    },opts);
    media.addEventListener("change",() => {reset(); cancelAnimationFrame(frame); frame=0; schedule();},opts);
    canvas.addEventListener("webglcontextlost",event => {
      event.preventDefault(); lost = true; cancelAnimationFrame(frame); frame=0; announced=false; onReady(false);
    },opts);
    canvas.addEventListener("webglcontextrestored",() => {
      lost=false; resize(); schedule();
    },opts);
    schedule();
    return dispose;
  } catch (error) {
    fail();
    throw error;
  }
}
