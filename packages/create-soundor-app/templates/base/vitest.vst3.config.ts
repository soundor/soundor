import { soundor } from '@soundor/vitest-e2e';
import { defineConfig } from 'vitest/config';

// The end-to-end tests (`pnpm test:vst3`): the Debug VST3, which the script
// builds first, in Soundor's VST3 host, its UI and its audio together. Tests
// with the editor open need a display (on Linux without one, run them with
// `xvfb-run -a pnpm test:vst3`).
export default defineConfig({
  plugins: [soundor({ vst3: '.soundor/debug/vst3/__VST3_BUNDLE__.vst3' })],
  test: { include: ['e2e/vst3/**/*.test.ts'] },
});
