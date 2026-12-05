import { soundor } from '@soundor/vitest';
import { defineConfig } from 'vitest/config';

// The UI's tests (`pnpm test`): its React components in Soundor's simulated
// runtime, in Node, with no plugin built and no window.
export default defineConfig({
  plugins: [soundor()],
  test: {
    environment: 'soundor',
    include: ['src/**/__tests__/*.spec.{ts,tsx}'],
  },
});
