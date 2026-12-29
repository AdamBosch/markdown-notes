import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: 4,
  projects: [
    { name: 'app', grepInvert: /@clipboard/ },
    // All running apps share the computer's one clipboard, so tests that use it run alone.
    { name: 'clipboard', grep: /@clipboard/, workers: 1, dependencies: ['app'] },
  ],
});
