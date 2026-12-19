// No-op stub for Three.js postprocessing passes unused on webOS (TV_RENDERER_OPTIONS sets effects: false).
class PostprocessingStub {
  addPass() {}
  setPixelRatio() {}
  setSize() {}
  render() {}
  dispose() {}
}

export {
  PostprocessingStub as EffectComposer,
  PostprocessingStub as RenderPass,
  PostprocessingStub as UnrealBloomPass,
  PostprocessingStub as OutputPass,
};
