import { describe, expect, it } from "vitest";
import {
  CALLBACK_ABSENT,
  CALLBACK_PRESENT,
  HAS_CALLBACK_FIELD,
  hasCallbackFieldValue,
  postSignInTarget,
} from "@/app/signin/sign-in-target";

function form(fields: Record<string, string | undefined>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) data.append(key, value);
  }
  return data;
}

const ONBOARDING = "/onboarding?next=%2F";

describe("hasCallbackFieldValue", () => {
  it("is '0' only when the sign-in URL had no callbackUrl at all", () => {
    expect(hasCallbackFieldValue(undefined)).toBe(CALLBACK_ABSENT);
    expect(hasCallbackFieldValue("")).toBe(CALLBACK_PRESENT);
    expect(hasCallbackFieldValue("/")).toBe(CALLBACK_PRESENT);
    expect(hasCallbackFieldValue("https://evil.example.com/")).toBe(CALLBACK_PRESENT);
    expect(hasCallbackFieldValue(["/a", "/b"])).toBe(CALLBACK_PRESENT);
  });
});

describe("postSignInTarget", () => {
  it("no callbackUrl on the sign-in page → onboarding with next=/", () => {
    expect(postSignInTarget(form({ callbackUrl: "/", [HAS_CALLBACK_FIELD]: CALLBACK_ABSENT }))).toBe(ONBOARDING);
  });

  it("an explicit callbackUrl of / → straight to /", () => {
    expect(postSignInTarget(form({ callbackUrl: "/", [HAS_CALLBACK_FIELD]: CALLBACK_PRESENT }))).toBe("/");
  });

  it("an explicit callbackUrl → straight there", () => {
    expect(
      postSignInTarget(form({ callbackUrl: "/settings/profile", [HAS_CALLBACK_FIELD]: CALLBACK_PRESENT })),
    ).toBe("/settings/profile");
  });

  it("an unsafe callbackUrl falls back to / and never leaves the site", () => {
    for (const flag of [CALLBACK_PRESENT, CALLBACK_ABSENT, "forged", undefined]) {
      const target = postSignInTarget(form({ callbackUrl: "https://evil.example.com/", [HAS_CALLBACK_FIELD]: flag }));
      expect(target.startsWith("/")).toBe(true);
      expect(target.startsWith("//")).toBe(false);
      expect(target).not.toContain("evil");
    }
    expect(
      postSignInTarget(form({ callbackUrl: "//evil.example.com", [HAS_CALLBACK_FIELD]: CALLBACK_PRESENT })),
    ).toBe("/");
  });

  it("a missing flag (old form, scripted post) keeps the plain target", () => {
    expect(postSignInTarget(form({ callbackUrl: "/" }))).toBe("/");
  });

  it.each(["", "true", "yes", "2", " 0", "0 ", "/onboarding", "https://evil.example.com/"])(
    "a forged flag %j counts as 'callbackUrl present' (plain target)",
    (flag) => {
      expect(postSignInTarget(form({ callbackUrl: "/", [HAS_CALLBACK_FIELD]: flag }))).toBe("/");
    },
  );

  it("a forged '0' cannot redirect off-site or override an explicit destination", () => {
    expect(postSignInTarget(form({ callbackUrl: "/demos", [HAS_CALLBACK_FIELD]: CALLBACK_ABSENT }))).toBe("/demos");
    expect(
      postSignInTarget(form({ callbackUrl: "https://evil.example.com/x", [HAS_CALLBACK_FIELD]: CALLBACK_ABSENT })),
    ).toBe(ONBOARDING);
  });

  it("a missing callbackUrl is treated as /", () => {
    expect(postSignInTarget(form({ [HAS_CALLBACK_FIELD]: CALLBACK_ABSENT }))).toBe(ONBOARDING);
    expect(postSignInTarget(form({}))).toBe("/");
  });
});
