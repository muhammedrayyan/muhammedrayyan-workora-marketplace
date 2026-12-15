import { sendProposalOffer } from "./clientJobs";
import { listOfferTemplates, loadClientLegalDetails, saveFreelancerLegalDetails } from "./agreements";

const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));

beforeEach(() => mockRpc.mockReset());

describe("offer agreements API", () => {
  it("sends the chosen template and the per-offer text with the offer", async () => {
    mockRpc.mockResolvedValue({ data: "offer-1", error: null });
    await sendProposalOffer({ proposalId: "p1", hourly: false, amountMinor: 150000, duration: " 3 weeks ", terms: " Scope ", templateId: "t1", agreementBody: "Edited" });
    expect(mockRpc).toHaveBeenCalledWith("send_proposal_offer", {
      p_proposal_id: "p1",
      p_offered_rate_minor: null,
      p_offered_budget_minor: 150000,
      p_estimated_duration: "3 weeks",
      p_terms: "Scope",
      p_template_id: "t1",
      p_agreement_body: "Edited",
    });
  });

  it("sends no agreement body without a template", async () => {
    mockRpc.mockResolvedValue({ data: "offer-1", error: null });
    await sendProposalOffer({ proposalId: "p1", hourly: true, amountMinor: 5000, duration: "", terms: "", agreementBody: "stray" });
    expect(mockRpc.mock.calls[0][1]).toMatchObject({ p_offered_rate_minor: 5000, p_template_id: null, p_agreement_body: null });
  });

  it("shows the database's agreement message when an offer is refused", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "Unknown merge fields: {{client.nickname}}", code: "23514" } });
    await expect(sendProposalOffer({ proposalId: "p1", hourly: false, amountMinor: 1, duration: "", terms: "", templateId: "t1" })).rejects.toThrow(
      "Unknown merge fields: {{client.nickname}}",
    );
  });

  it("normalises the template list", async () => {
    mockRpc.mockResolvedValue({ data: { default_template_id: "t1", templates: [{ id: "t1", name: "Mine" }, null] }, error: null });
    await expect(listOfferTemplates("p1")).resolves.toEqual({ default_template_id: "t1", can_edit_templates: false, templates: [{ id: "t1", name: "Mine" }] });
    expect(mockRpc).toHaveBeenCalledWith("list_offer_templates", { p_proposal_id: "p1" });
  });
});

describe("legal details API", () => {
  it("saves trimmed freelancer details", async () => {
    mockRpc.mockResolvedValue({ data: {}, error: null });
    await saveFreelancerLegalDetails({ legal_name: " Dana ", business_name: "", tax_id: "", address: "", country_code: "NZ" });
    expect(mockRpc).toHaveBeenCalledWith("save_freelancer_legal_details", { p_details: { legal_name: "Dana", business_name: "", tax_id: "", address: "", country_code: "NZ" } });
  });

  it("reads the client's legal details and edit right from get_contract_settings", async () => {
    mockRpc.mockResolvedValue({
      data: { account: { can_edit: false, company_name: "Harbourline" }, legal: { legal_name: "Harbourline Pty Ltd", updated_at: "2026-11-30T00:00:00Z", updated_by: "Clara" } },
      error: null,
    });
    const legal = await loadClientLegalDetails();
    expect(legal).toMatchObject({ canEdit: false, companyName: "Harbourline", updatedBy: "Clara", details: { legal_name: "Harbourline Pty Ltd", notices_email: "" } });
  });

  it("explains a company role without access", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "Your company role cannot view contract templates", code: "42501" } });
    await expect(loadClientLegalDetails()).rejects.toThrow(/company role does not include agreements/);
  });
});
