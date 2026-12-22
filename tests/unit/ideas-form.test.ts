import { describe, expect, it } from "vitest";
import { formatWeekendDate as formatWeekend } from "@/lib/format-date";
import { formDataToIdeaInput, splitStack, upcomingSaturdays } from "@/lib/ideas-form";
import { ideaInputSchema, normaliseStack } from "@/lib/ideas-schema";

const NOW = new Date("2026-01-07T12:00:00.000Z");

describe("formDataToIdeaInput", () => {
  it("reads fields and pairs role ids with names by position", () => {
    const fd = new FormData();
    fd.set("title", "Title here");
    fd.set("problem", "Problem");
    fd.set("stack", "React, , Postgres");
    fd.set("weekendDate", "2026-01-10");
    fd.append("roleId", "slot-1");
    fd.append("roleName", "Frontend");
    fd.append("roleId", "");
    fd.append("roleName", "Backend");
    expect(formDataToIdeaInput(fd)).toEqual({
      title: "Title here",
      problem: "Problem",
      stack: ["React", "Postgres"],
      weekendDate: "2026-01-10",
      roles: [{ id: "slot-1", name: "Frontend" }, { name: "Backend" }],
    });
  });

  it("reads at most four role rows so oversized forms still fail validation", () => {
    const fd = new FormData();
    for (let i = 0; i < 50; i++) fd.append("roleName", `Role ${i}`);
    expect(formDataToIdeaInput(fd).roles).toHaveLength(4);
  });

  it("treats missing fields as empty", () => {
    expect(formDataToIdeaInput(new FormData())).toEqual({ title: "", problem: "", stack: [], weekendDate: "", roles: [] });
  });
});

describe("helpers", () => {
  it("splitStack and normaliseStack clean tags", () => {
    expect(normaliseStack(splitStack(" React ,react,  Next.js ,"))).toEqual(["react", "next.js"]);
  });

  it("upcomingSaturdays starts after today and steps a week", () => {
    expect(upcomingSaturdays(NOW, 3)).toEqual(["2026-01-10", "2026-01-17", "2026-01-24"]);
  });

  it("every offered Saturday passes validation", () => {
    const schema = ideaInputSchema(NOW);
    for (const weekendDate of upcomingSaturdays(NOW)) {
      const result = schema.safeParse({
        title: "Valid title",
        problem: "A long enough problem statement.",
        stack: ["go"],
        weekendDate,
        roles: [{ name: "Backend" }],
      });
      expect(result.success, weekendDate).toBe(true);
    }
  });

  it("formatWeekend is a fixed UTC format", () => {
    expect(formatWeekend("2026-01-10")).toBe("Sat 10 Jan 2026");
  });

  it("empty role rows are ignored and duplicate errors point at the row", () => {
    const result = ideaInputSchema(NOW).safeParse({
      title: "Valid title",
      problem: "A long enough problem statement.",
      stack: ["go"],
      weekendDate: "2026-01-10",
      roles: [{ name: "QA" }, { name: "" }, { name: "qa" }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["roles", 2, "name"]);
  });
});
