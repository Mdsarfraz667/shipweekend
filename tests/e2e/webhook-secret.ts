/**
 * Fake GitHub webhook secret for the Playwright servers only (F-16). Not a real value:
 * playwright.config.ts passes it to the server it starts, and tests/e2e/webhooks.spec.ts signs its
 * mocked deliveries with it.
 */
export const E2E_WEBHOOK_SECRET = "test-webhook-secret-not-real-0000";
