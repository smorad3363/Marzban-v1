import {
  HalfFloatType,
  Vector2,
  WebGLRenderTarget
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
const BLOOM = { strength: 0.5, radius: 0.35, threshold: 0.6 };
function createPostProcessing(renderer, scene, camera) {
  const size = renderer.getSize(new Vector2());
  const pixelRatio = renderer.getPixelRatio();
  const target = new WebGLRenderTarget(size.x * pixelRatio, size.y * pixelRatio, {
    type: HalfFloatType,
    samples: pixelRatio < 2 ? 4 : 0
  });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(size.x, size.y);
  const bloom = new UnrealBloomPass(size, BLOOM.strength, BLOOM.radius, BLOOM.threshold);
  const renderPass = new RenderPass(scene, camera);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(outputPass);
  return {
    target,
    render: (deltaSeconds) => {
      composer.render(deltaSeconds);
    },
    setSize: (width, height) => {
      composer.setSize(width, height);
    },
    setPixelRatio: (pixelRatio2) => {
      composer.setPixelRatio(pixelRatio2);
    },
    dispose: () => {
      renderPass.dispose();
      bloom.dispose();
      outputPass.dispose();
      composer.dispose();
    }
  };
}
export {
  createPostProcessing
};
