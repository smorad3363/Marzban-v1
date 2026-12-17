import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Points,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector4
} from "three";
import { mulberry32 } from "../lib/random";
import { ORBIT } from "../lib/sceneMotion";
import { armSpine, DEFAULT_GALAXY, generateGalaxy } from "./galaxyData";
import { PALETTE } from "./palette";
import fragmentShader from "./shaders/galaxy.frag.glsl?raw";
import vertexShader from "./shaders/galaxy.vert.glsl?raw";
const GALAXY_SEED = 20260101;
const DUST_SEED = 424242;
const DUST_CLOUDS = 12;
const POINT_SIZE = 40;
class Galaxy {
  points;
  #uniforms;
  #dust = new Group();
  constructor({ count, intensity, sprite, pointSize = POINT_SIZE }) {
    const params = { ...DEFAULT_GALAXY, count };
    const data = generateGalaxy(params, mulberry32(GALAXY_SEED));
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
    geometry.setAttribute("aOffset", new BufferAttribute(data.offsets, 3));
    geometry.setAttribute("aColor", new BufferAttribute(data.colors, 3));
    geometry.setAttribute("aScale", new BufferAttribute(data.scales, 1));
    this.#uniforms = {
      uPhase: { value: 0 },
      uClock: { value: 0 },
      uSize: { value: pointSize },
      uViewportScale: { value: 1 },
      uRadius: { value: params.radius },
      uOrbit: { value: new Vector4(ORBIT.rigid, ORBIT.shear, ORBIT.shearRate, ORBIT.swirlTwist) },
      uSwirl: { value: 0 },
      uBurst: { value: 0 },
      uFlash: { value: 0 },
      uIntensity: { value: intensity },
      uFlashColor: { value: new Color(PALETTE.danger) },
      uBurstColor: { value: new Color(PALETTE.success) }
    };
    const material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: this.#uniforms,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: false
    });
    this.points = new Points(geometry, material);
    this.points.frustumCulled = false;
    this.#createDust(params, sprite);
    this.points.add(this.#dust);
  }
  setViewportScale(scale) {
    this.#uniforms.uViewportScale.value = scale;
  }
  setIntensity(intensity) {
    this.#uniforms.uIntensity.value = intensity;
  }
  update(frame) {
    const uniforms = this.#uniforms;
    uniforms.uPhase.value = frame.phase;
    uniforms.uClock.value = frame.clock;
    uniforms.uSwirl.value = frame.swirl;
    uniforms.uBurst.value = frame.burst;
    uniforms.uFlash.value = frame.flash;
    this.#dust.rotation.y = -frame.phase * ORBIT.rigid;
  }
  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
    for (const cloud of this.#dust.children) {
      if (cloud instanceof Sprite)
        cloud.material.dispose();
    }
  }
  #createDust(params, sprite) {
    const random = mulberry32(DUST_SEED);
    const violet = new Color(PALETTE.violet);
    const pink = new Color(PALETTE.pink);
    for (let i = 0; i < DUST_CLOUDS; i += 1) {
      const distance = 1.3 + random() * (params.radius * 0.62);
      const spine = armSpine(params, i % params.branches, distance);
      const cloud = new Sprite(
        new SpriteMaterial({
          map: sprite,
          color: i % 2 === 0 ? violet : pink,
          blending: AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0.06 + random() * 0.06
        })
      );
      cloud.position.set(spine.x, (random() - 0.5) * 0.2, spine.z);
      cloud.scale.setScalar(3 + random() * 2);
      this.#dust.add(cloud);
    }
  }
}
export {
  Galaxy,
  POINT_SIZE
};
