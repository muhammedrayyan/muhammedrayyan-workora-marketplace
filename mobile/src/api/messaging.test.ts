import {
  attachmentPath,
  attachmentSignedUrl,
  listConversationMessages,
  listFavoriteConversationIds,
  reportConversationMessage,
  resolveConversationId,
  sendConversationMessage,
} from "./messaging";

const mock_rpc = jest.fn();
const mock_upload = jest.fn();
const mock_remove = jest.fn();
const mock_createSignedUrl = jest.fn();

jest.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mock_rpc(...args),
    storage: { from: () => ({ upload: mock_upload, remove: mock_remove, createSignedUrl: mock_createSignedUrl }) },
  },
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "11111111-2222-3333-4444-555555555555" }));
jest.mock("@/lib/files", () => ({ readFileBody: async () => new ArrayBuffer(8) }));

beforeEach(() => {
  mock_rpc.mockReset();
  mock_upload.mockReset();
  mock_remove.mockReset();
  mock_createSignedUrl.mockReset();
});

describe("messaging API", () => {
  it("loads a page oldest-first and reports older pages", async () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({ message_id: String(40 - index), created_at: `t${40 - index}`, attachments: null }));
    mock_rpc.mockResolvedValueOnce({ data: rows, error: null });
    const page = await listConversationMessages("c1", "2026-01-01");
    expect(mock_rpc).toHaveBeenCalledWith("list_conversation_messages", { p_conversation_id: "c1", p_before: "2026-01-01", p_limit: 40 });
    expect(page.messages[0]?.message_id).toBe("1");
    expect(page.messages[0]?.attachments).toEqual([]);
    expect(page.hasOlder).toBe(true);
  });

  it("uses the web's storage path scheme", () => {
    expect(attachmentPath("conv", "user", "My CV (final).pdf")).toBe("conv/user/11111111-2222-3333-4444-555555555555-My-CV-final-.pdf");
  });

  it("uploads attachments then sends with send_conversation_message", async () => {
    mock_upload.mockResolvedValue({ error: null });
    mock_rpc.mockResolvedValueOnce({ data: "m1", error: null });
    const progress: number[] = [];
    const id = await sendConversationMessage({
      conversationId: "conv",
      userId: "user",
      body: "Here you go",
      clientGeneratedId: "client-1",
      files: [{ uri: "file:///a.pdf", name: "a.pdf", type: "application/pdf", size: 8 }],
      onProgress: (value) => progress.push(value),
    });
    expect(id).toBe("m1");
    expect(mock_upload).toHaveBeenCalledWith(expect.stringMatching(/^conv\/user\/.+-a\.pdf$/), expect.any(ArrayBuffer), { contentType: "application/pdf", upsert: false });
    expect(mock_rpc).toHaveBeenCalledWith("send_conversation_message", {
      p_conversation_id: "conv",
      p_body: "Here you go",
      p_client_generated_id: "client-1",
      p_reply_to_message_id: null,
      p_attachments: [{ file_path: expect.stringMatching(/^conv\/user\//), file_name: "a.pdf", content_type: "application/pdf", size_bytes: 8 }],
    });
    expect(progress).toEqual([100]);
  });

  it("removes uploaded files and explains the failure when sending fails", async () => {
    mock_upload.mockResolvedValue({ error: null });
    mock_rpc.mockResolvedValueOnce({ data: null, error: { message: "Recipient participant is unavailable" } });
    await expect(
      sendConversationMessage({
        conversationId: "conv",
        userId: "user",
        body: "x",
        clientGeneratedId: "c",
        files: [{ uri: "file:///a.png", name: "a.png", type: "image/png", size: 8 }],
      }),
    ).rejects.toMatchObject({ message: "Messaging is unavailable for this account right now." });
    expect(mock_remove).toHaveBeenCalledWith([expect.stringMatching(/^conv\/user\//)]);
  });

  it("treats a missing favourites function as no favourites", async () => {
    mock_rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    await expect(listFavoriteConversationIds()).resolves.toEqual(new Set());
    mock_rpc.mockResolvedValueOnce({ data: [{ conversation_id: "a" }], error: null });
    await expect(listFavoriteConversationIds()).resolves.toEqual(new Set(["a"]));
  });

  it("resolves merged conversations and falls back to the same id", async () => {
    mock_rpc.mockResolvedValueOnce({ data: "canonical", error: null });
    await expect(resolveConversationId("old")).resolves.toBe("canonical");
    mock_rpc.mockResolvedValueOnce({ data: null, error: { message: "nope" } });
    await expect(resolveConversationId("old")).resolves.toBe("old");
  });

  it("signs attachment URLs for five minutes, with the original name for downloads", async () => {
    mock_createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://signed" }, error: null });
    await attachmentSignedUrl("p", "Original Name.pdf");
    expect(mock_createSignedUrl).toHaveBeenCalledWith("p", 300, { download: "Original Name.pdf" });
    mock_createSignedUrl.mockResolvedValue({ data: null, error: { message: "Object not found" } });
    await expect(attachmentSignedUrl("p")).rejects.toMatchObject({ message: "This attachment is unavailable or you no longer have access." });
  });

  it("reports with the web's RPC and wording", async () => {
    mock_rpc.mockResolvedValueOnce({ data: "r1", error: null });
    await reportConversationMessage("m1", "spam", "details");
    expect(mock_rpc).toHaveBeenCalledWith("report_conversation_message", { p_message_id: "m1", p_reason: "spam", p_details: "details" });
    mock_rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    await expect(reportConversationMessage("m1", "spam", "")).rejects.toMatchObject({ message: "The report could not be submitted." });
  });
});
