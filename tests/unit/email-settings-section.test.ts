import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EmailSettingsSection } from "@/components/settings/email-settings-section";

// The form only needs the action's reference; the real one loads Auth.js.
vi.mock("@/server/actions/email-preference", () => ({ saveEmailPreference: vi.fn() }));

const NOT_AVAILABLE = "Email notifications are not available yet";

function render(props: { available: boolean; email: string | null }): string {
  return renderToStaticMarkup(createElement(EmailSettingsSection, { ...props, enabled: true }));
}

describe("EmailSettingsSection", () => {
  it("names the address when emails can be sent", () => {
    const html = render({ available: true, email: "ana@example.test" });
    expect(html).toContain("Emails go to ana@example.test");
    expect(html).not.toContain(NOT_AVAILABLE);
  });

  it("says so when there is no address", () => {
    expect(render({ available: true, email: null })).toContain("We have no email address");
  });

  it.each(["ana@example.test", null])("without a sender says emails are not available, with a usable control (email %j)", (email) => {
    const html = render({ available: false, email });
    expect(html).toContain(NOT_AVAILABLE);
    expect(html).not.toContain("Emails go to");
    expect(html).toContain('type="checkbox"');
    expect(html).not.toMatch(/ disabled=/);
  });
});
