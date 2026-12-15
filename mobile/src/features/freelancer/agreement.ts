// Written agreement text as blocks for React Native (the website renders the
// same "# heading / 4.2 clause / - bullet" format in features/contracts/agreements.js).
// Text is shown with <Text>, so nothing in it is ever interpreted as markup.

export type AgreementBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "clause"; number: string; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "paragraph"; text: string };

export const AGREE_LABEL = "I have read and agree to this agreement";

export const AGREEMENT_ACCEPT_CONFIRMATION = {
  title: "Accept this offer?",
  message: "Accepting signs the written agreement and creates the contract on these terms. The client funds milestones before work starts.",
  confirmLabel: "Accept offer",
  cancelLabel: "Not yet",
} as const;

/** **bold** markers are dropped; the words stay. */
const plain = (text: string) => text.replace(/\*\*([^*\n]+)\*\*/g, "$1");

export function agreementBlocks(text: string | null | undefined): AgreementBlock[] {
  const blocks: AgreementBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: "paragraph", text: plain(paragraph.join("\n")) });
    paragraph = [];
  };
  for (const raw of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", level: (heading[1] ?? "#").length as 1 | 2 | 3, text: plain(heading[2] ?? "") });
      continue;
    }
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flush();
      blocks.push({ kind: "bullet", text: plain(bullet[1] ?? "") });
      continue;
    }
    const clause = line.match(/^(\d+(?:\.\d+)*\.?)\s+(.*)$/);
    if (clause) {
      flush();
      blocks.push({ kind: "clause", number: clause[1] ?? "", text: plain(clause[2] ?? "") });
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}
