const { defineConfig } = require('@playwright/test');

if (!process.env.CRM_API_BASE_URL || process.env.CRM_API_DISPOSABLE !== 'true') {
  throw new Error('Set CRM_API_BASE_URL and CRM_API_DISPOSABLE=true for an isolated test server.');
}

module.exports = defineConfig({
  testDir: './tests',
  forbidOnly: true,
  retries: 0,
  reporter: [['list'], ['junit', { outputFile: 'test-results/results.xml' }]],
  use: {
    baseURL: process.env.CRM_API_BASE_URL,
  },
});