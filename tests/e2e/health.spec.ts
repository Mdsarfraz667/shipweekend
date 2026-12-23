import { expect, test } from "@playwright/test";

// The first request compiles the route in `next dev`.
test.describe.configure({ timeout: 120_000 });

for (const { path, body } of [
  { path: "/health", body: { status: "ok", checks: { database: "ok" }, timestamp: expect.any(String) } },
  { path: "/health/live", body: { status: "ok", timestamp: expect.any(String) } },
]) {
  test(`${path} answers signed-out visitors with uncached JSON and no redirect`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0, timeout: 90_000 });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/json");
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.json()).toEqual(body);

    const head = await request.head(path, { maxRedirects: 0 });
    expect(head.status()).toBe(200);
    expect(await head.text()).toBe("");
  });
}
