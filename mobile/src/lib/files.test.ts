import { friendlyFileName, isGeneratedFileName } from "./files";

describe("friendlyFileName (QA N-7)", () => {
  const at = new Date(2026, 10, 26, 14, 5);

  it("keeps real names chosen by the member", () => {
    expect(friendlyFileName("Project brief v2.pdf", "application/pdf", "File", at)).toBe("Project brief v2.pdf");
    expect(friendlyFileName("sh-photo.jpg", "image/jpeg", "Photo", at)).toBe("sh-photo.jpg");
    expect(friendlyFileName("/cache/ImagePicker/Holiday 2025.png", "image/png", "Photo", at)).toBe("Holiday 2025.png");
  });

  it("replaces media-store ids, cache UUIDs and camera defaults", () => {
    expect(isGeneratedFileName("1000000021.png")).toBe(true);
    expect(isGeneratedFileName("3F2504E0-4F89-11D3-9A0C-0305E82C3301.jpeg")).toBe(true);
    expect(isGeneratedFileName("photo.jpg")).toBe(true);
    expect(isGeneratedFileName("Receipt 4411.pdf")).toBe(false);
    expect(friendlyFileName("1000000021.png", "image/png", "Photo", at)).toBe("Photo 2026-11-26 14.05.png");
    expect(friendlyFileName("3F2504E0-4F89-11D3-9A0C-0305E82C3301.jpeg", "image/jpeg", "Photo", at)).toBe("Photo 2026-11-26 14.05.jpg");
    expect(friendlyFileName(null, "image/webp", "Photo", at)).toBe("Photo 2026-11-26 14.05.webp");
    expect(friendlyFileName("", "application/pdf", "File", at)).toBe("File 2026-11-26 14.05.pdf");
  });
});
