// TV-specific framing and renderer budget for the shared @house-control/visuals world.
// The scene, camera, picking and animation loop stay in the shared package; this module
// only describes how the webOS build uses them.

export const TV_RENDERER_OPTIONS = Object.freeze({
  background: '#000000',
  // The TV chip cannot afford the Mac renderer's bloom and MSAA passes.
  effects: false,
  lampShadows: false,
  shadowMapSize: 1024,
  frameInterval: 30,
  // A D-pad keeps the plan's own view instead of a full 360° orbit.
  orbitLimit: 40,
  elevationRange: [26, 70],
  zoomRange: [0.55, 1.2],
  allowPan: false,
  staticWalls: true,
  staticShadows: true,
  renderer: { antialias: true },
});
