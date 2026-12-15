// Written agreements: offer templates, the filled preview and legal details
// (website features/contracts/offer-agreement.js and agreement-settings.js).

import {
  CLIENT_LEGAL_KEYS,
  FREELANCER_LEGAL_KEYS,
  legalDetailsErrorMessage,
  legalForm,
  type ClientLegalDetails,
  type FreelancerLegalDetails,
  type OfferTemplate,
  type OfferTemplateList,
} from "@/features/agreements/agreementRules";
import { ApiError, safeMarketplaceError } from "@/api/errors";
import { supabase } from "@/lib/supabase";

export const agreementKeys = {
  offerTemplates: (proposalId: string) => ["offer-templates", proposalId] as const,
  legal: (userId: string, role: string) => ["legal-details", userId, role] as const,
};

/** list_offer_templates: the task account's active templates plus the GoWorkora standard one. */
export async function listOfferTemplates(proposalId: string): Promise<OfferTemplateList> {
  const { data, error } = await supabase.rpc("list_offer_templates", { p_proposal_id: proposalId });
  if (error || !data) throw new ApiError(error ?? "empty", "Agreement templates could not be loaded.", safeMarketplaceError);
  const raw = data as Partial<OfferTemplateList>;
  const templates = (Array.isArray(raw.templates) ? raw.templates : []).filter((item): item is OfferTemplate => Boolean(item && item.id));
  return { default_template_id: raw.default_template_id ?? null, can_edit_templates: Boolean(raw.can_edit_templates), templates };
}

/** preview_offer_agreement: the template (or the edited text) filled in for this offer. */
export async function previewOfferAgreement({
  proposalId,
  templateId,
  body,
  rateMinor,
  budgetMinor,
  duration,
}: {
  proposalId: string;
  templateId: string;
  body: string | null;
  rateMinor: number | null;
  budgetMinor: number | null;
  duration: string;
}): Promise<string> {
  const { data, error } = await supabase.rpc("preview_offer_agreement", {
    p_proposal_id: proposalId,
    p_template_id: templateId,
    p_body: body,
    p_offered_rate_minor: rateMinor,
    p_offered_budget_minor: budgetMinor,
    p_estimated_duration: duration.trim() || null,
  });
  if (error) throw new ApiError(error, "The preview could not be prepared.", (cause, fallback) => legalDetailsErrorMessage(cause, fallback ?? ""));
  return String((data as { body?: unknown } | null)?.body ?? "");
}

const legalError = (fallback: string) => (cause: unknown) => new ApiError(cause, fallback, (inner, text) => legalDetailsErrorMessage(inner, text ?? fallback));

export type FreelancerLegal = { details: FreelancerLegalDetails; updatedAt: string | null };
export type ClientLegal = { details: ClientLegalDetails; updatedAt: string | null; updatedBy: string | null; canEdit: boolean; companyName: string | null };

export async function loadFreelancerLegalDetails(): Promise<FreelancerLegal> {
  const { data, error } = await supabase.rpc("get_my_freelancer_legal_details");
  if (error) throw legalError("Your legal details could not be loaded. Pull to refresh and try again.")(error);
  const row = (data ?? {}) as Record<string, unknown>;
  return { details: legalForm(FREELANCER_LEGAL_KEYS, row), updatedAt: (row.updated_at as string | null) ?? null };
}

export async function saveFreelancerLegalDetails(details: FreelancerLegalDetails): Promise<void> {
  const { error } = await supabase.rpc("save_freelancer_legal_details", { p_details: legalForm(FREELANCER_LEGAL_KEYS, details) });
  if (error) throw legalError("Your legal details could not be saved. Try again.")(error);
}

/** get_contract_settings, legal part only (templates are managed on the website). */
export async function loadClientLegalDetails(): Promise<ClientLegal> {
  const { data, error } = await supabase.rpc("get_contract_settings");
  if (error) throw legalError("Your legal details could not be loaded. Pull to refresh and try again.")(error);
  const settings = (data ?? {}) as { account?: { can_edit?: boolean; company_name?: string | null }; legal?: Record<string, unknown> | null };
  return {
    details: legalForm(CLIENT_LEGAL_KEYS, settings.legal),
    updatedAt: (settings.legal?.updated_at as string | null) ?? null,
    updatedBy: (settings.legal?.updated_by as string | null) ?? null,
    canEdit: Boolean(settings.account?.can_edit),
    companyName: settings.account?.company_name ?? null,
  };
}

export async function saveClientLegalDetails(details: ClientLegalDetails): Promise<void> {
  const { error } = await supabase.rpc("save_client_legal_details", { p_details: legalForm(CLIENT_LEGAL_KEYS, details) });
  if (error) throw legalError("Legal details could not be saved. Try again.")(error);
}
