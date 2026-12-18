import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { clearApiCache } from '../lib/apiClient.js';

// apiClient caches settings/services/staff for the session — each test mocks fetch with
// its own data, so never let one test's cached response leak into the next.
afterEach(() => {
  clearApiCache();
});
