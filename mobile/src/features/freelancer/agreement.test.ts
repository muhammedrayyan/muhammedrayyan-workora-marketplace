import { agreementBlocks } from "./agreement";

describe("agreementBlocks", () => {
  it("splits headings, numbered clauses, bullets and paragraphs", () => {
    const blocks = agreementBlocks("# Title\n\nIntro line one\nline two\n\n## 1. Parties\n\n1.1 The Client\n\n- Name: Acme\n- Tax ID: **123**\n");
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "Title" },
      { kind: "paragraph", text: "Intro line one\nline two" },
      { kind: "heading", level: 2, text: "1. Parties" },
      { kind: "clause", number: "1.1", text: "The Client" },
      { kind: "bullet", text: "Name: Acme" },
      { kind: "bullet", text: "Tax ID: 123" },
    ]);
  });

  it("keeps markup-looking text as plain words", () => {
    expect(agreementBlocks("<script>alert(1)</script>")).toEqual([{ kind: "paragraph", text: "<script>alert(1)</script>" }]);
    expect(agreementBlocks(null)).toEqual([]);
  });
});
