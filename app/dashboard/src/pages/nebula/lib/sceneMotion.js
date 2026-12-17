import { damp } from "./math";
const SPEED = { idle: 1, focused: 1.9, pending: 5.2 };
const BASE_ANGULAR_SPEED = 0.16;
const FLIP_KICK = 7;
const PULSE_RATES = {
  0: 2.4,
  1: 2,
  2: 1.5,
  3: 1.1,
  4: 0.8
};
const IDLE_PULSE_RATE = 0.9;
const STATIC_PHASE = 0.9;
const ORBIT = {
  rigid: 0.55,
  shear: 0.35,
  shearRate: 0.3,
  swirlTwist: 2.2
};
function orbitAngle(baseAngle, radius, maxRadius, phase, swirl = 0) {
  const centre = 1 - Math.min(Math.max(radius / maxRadius, 0), 1);
  return baseAngle + phase * ORBIT.rigid + ORBIT.shear * centre * centre * Math.sin(phase * ORBIT.shearRate) + swirl * ORBIT.swirlTwist * centre * centre;
}
class SceneDirector {
  motion = {
    speed: SPEED.idle,
    kick: 0,
    phase: 0,
    swirl: 0,
    burst: 0,
    flash: 0,
    energy: 0,
    parallaxX: 0,
    parallaxY: 0
  };
  #focused = false;
  #pending = false;
  #succeeded = false;
  #strength = null;
  get coreTone() {
    if (this.#succeeded)
      return "success";
    return this.#strength ?? "idle";
  }
  get pulseRate() {
    const tone = this.coreTone;
    return tone === "idle" || tone === "success" ? IDLE_PULSE_RATE : PULSE_RATES[tone];
  }
  cue(cue) {
    switch (cue) {
      case "focus":
        this.#focused = true;
        break;
      case "blur":
        this.#focused = false;
        break;
      case "pending":
        this.#pending = true;
        break;
      case "success":
        this.#pending = false;
        this.#succeeded = true;
        this.motion.burst = 1;
        break;
      case "error":
        this.#pending = false;
        this.motion.flash = 1;
        break;
      case "flip":
        this.motion.kick = 1;
        break;
      case "reset":
        this.#succeeded = false;
        break;
    }
  }
  strength(score) {
    this.#strength = score;
    this.#succeeded = false;
  }
  step(dt, pointerX, pointerY) {
    const motion = this.motion;
    const pending = this.#pending;
    const targetSpeed = pending ? SPEED.pending : this.#focused ? SPEED.focused : SPEED.idle;
    motion.speed = damp(motion.speed, targetSpeed, pending ? 1.6 : 1.1, dt);
    motion.kick = damp(motion.kick, 0, 2.2, dt);
    motion.phase += dt * BASE_ANGULAR_SPEED * (motion.speed + motion.kick * FLIP_KICK);
    motion.swirl = damp(motion.swirl, pending ? 1 : 0, pending ? 1.4 : 1.8, dt);
    motion.energy = damp(motion.energy, pending ? 1 : 0, 3, dt);
    motion.burst = damp(motion.burst, 0, 1.1, dt);
    motion.flash = damp(motion.flash, 0, 2.6, dt);
    motion.parallaxX = damp(motion.parallaxX, pointerX, 2.4, dt);
    motion.parallaxY = damp(motion.parallaxY, pointerY, 2.4, dt);
  }
  settle() {
    Object.assign(this.motion, {
      kick: 0,
      phase: STATIC_PHASE,
      swirl: 0,
      burst: 0,
      flash: 0,
      parallaxX: 0,
      parallaxY: 0
    });
  }
}
export {
  BASE_ANGULAR_SPEED,
  FLIP_KICK,
  IDLE_PULSE_RATE,
  ORBIT,
  PULSE_RATES,
  SPEED,
  STATIC_PHASE,
  SceneDirector,
  orbitAngle
};
