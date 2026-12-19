import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const appInfo = JSON.parse(readFileSync(resolve(import.meta.dirname, 'webos/appinfo.json'), 'utf8'));
const postprocessingNoop = resolve(import.meta.dirname, 'src/vendor/three/postprocessing-noop.js');

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appInfo.version),
  },
  resolve: {
    alias: {
      'three/addons/postprocessing/EffectComposer.js': postprocessingNoop,
      'three/addons/postprocessing/RenderPass.js': postprocessingNoop,
      'three/addons/postprocessing/UnrealBloomPass.js': postprocessingNoop,
      'three/addons/postprocessing/OutputPass.js': postprocessingNoop,
    },
  },
  build: {
    rolldownOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
      },
    },
  },
});
