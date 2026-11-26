import { prioritiseSkillsByCategory } from "./jobRules";

describe("prioritiseSkillsByCategory (QA N-10)", () => {
  const skills = [
    { id: "1", name: "Bookkeeping", category: "Finance & Accounting" },
    { id: "2", name: "Figma", category: "Design & Creative" },
    { id: "3", name: "React", category: "Development & IT" },
    { id: "4", name: "Illustration", category: "Design & Creative" },
  ];

  it("lists the job category's skills first, keeping order", () => {
    expect(prioritiseSkillsByCategory(skills, "Design & Creative").map((skill) => skill.id)).toEqual(["2", "4", "1", "3"]);
  });

  it("leaves the list alone without a category or matches", () => {
    expect(prioritiseSkillsByCategory(skills, "")).toBe(skills);
    expect(prioritiseSkillsByCategory(skills, "Healthcare")).toBe(skills);
  });
});
