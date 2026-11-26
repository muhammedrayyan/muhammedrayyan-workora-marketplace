// Client company access, profile and team — the same queries and RPCs as the
// website's shared/client-access.js (loadClientCompanyAccess) and
// pages/account-pages.js (companyContext, companyPage, companyMembersPage).

import { randomUUID } from "expo-crypto";

import { resolveClientAccess, type ClientAccess } from "@/features/client/access";
import { mappedError } from "@/features/client/apiError";
import { companyFriendlyError, companySlug, inviteErrorMessage } from "@/features/client/company/companyRules";
import { supabase } from "@/lib/supabase";

import { ApiError } from "./errors";

export const companyKeys = {
  access: (userId: string) => ["company", userId, "access"] as const,
  profile: (userId: string) => ["company", userId, "profile"] as const,
  members: (userId: string, companyId: string) => ["company", userId, "members", companyId] as const,
  myInvitations: (userId: string) => ["company", userId, "my-invitations"] as const,
};

/** loadClientCompanyAccess(): client_profiles.company_id, companies.owner_user_id, company_members role/status. */
export async function loadClientCompanyAccess(userId: string): Promise<ClientAccess> {
  const profile = await supabase.from("client_profiles").select("company_id").eq("user_id", userId).maybeSingle();
  if (profile.error) throw new ApiError(profile.error);
  const companyId = (profile.data as { company_id?: string | null } | null)?.company_id || null;
  if (!companyId) return resolveClientAccess({ userId, companyId: null });
  const [company, membership] = await Promise.all([
    supabase.from("companies").select("owner_user_id").eq("id", companyId).maybeSingle(),
    supabase.from("company_members").select("role,status").eq("company_id", companyId).eq("user_id", userId).maybeSingle(),
  ]);
  if (company.error) throw new ApiError(company.error);
  if (membership.error) throw new ApiError(membership.error);
  return resolveClientAccess({
    userId,
    companyId,
    ownerUserId: (company.data as { owner_user_id?: string } | null)?.owner_user_id ?? null,
    membership: membership.data as { role?: string; status?: string } | null,
  });
}

export type Company = {
  id: string;
  owner_user_id: string;
  name: string;
  slug: string;
  website: string | null;
  logo_path: string | null;
  description: string | null;
  industry: string | null;
  company_size: string | null;
  country_code: string | null;
  verification_status: string | null;
};

export type CompanyContext = {
  company: Company | null;
  membership: { role: string | null; status: string | null } | null;
  logoUrl: string | null;
};

/** companyContext() from account-pages.js. */
export async function loadCompanyContext(userId: string): Promise<CompanyContext> {
  const profile = await supabase.from("client_profiles").select("company_id").eq("user_id", userId).maybeSingle();
  if (profile.error) throw mappedError(profile.error, companyFriendlyError, "Company information could not be loaded.");
  const companyId = (profile.data as { company_id?: string | null } | null)?.company_id;
  if (!companyId) return { company: null, membership: null, logoUrl: null };
  const [company, membership] = await Promise.all([
    supabase
      .from("companies")
      .select("id,owner_user_id,name,slug,website,logo_path,description,industry,company_size,country_code,verification_status")
      .eq("id", companyId)
      .maybeSingle(),
    supabase.from("company_members").select("role,status").eq("company_id", companyId).eq("user_id", userId).maybeSingle(),
  ]);
  if (company.error) throw mappedError(company.error, companyFriendlyError, "Company information could not be loaded.");
  const row = (company.data as Company | null) ?? null;
  return {
    company: row,
    membership: (membership.data as CompanyContext["membership"]) ?? null,
    logoUrl: companyLogoUrl(row?.logo_path),
  };
}

/** company-logos is a public bucket (same getPublicUrl as the website). */
export function companyLogoUrl(path: string | null | undefined): string | null {
  return path ? supabase.storage.from("company-logos").getPublicUrl(path).data.publicUrl : null;
}

export type CompanyInput = {
  name: string;
  industry: string;
  company_size: string | null;
  country_code: string | null;
  website: string | null;
  description: string;
};

export type LogoFile = { uri: string; name: string; mimeType: string; size: number };

/** Reads a picked file as bytes for Storage uploads (file:// and content:// URIs). */
export async function readFileBytes(uri: string): Promise<ArrayBuffer> {
  const response = await fetch(uri);
  return response.arrayBuffer();
}

/** Create or update the company, then upload the logo (web companyPage submit). */
export async function saveCompanyProfile({
  userId,
  existing,
  input,
  logo,
}: {
  userId: string;
  existing: Company | null;
  input: CompanyInput;
  logo: LogoFile | null;
}): Promise<void> {
  const fail = (error: unknown) => mappedError(error, companyFriendlyError, "The company profile could not be saved.");
  let companyId = existing?.id ?? null;
  if (existing) {
    const { error } = await supabase.from("companies").update(input).eq("id", existing.id);
    if (error) throw fail(error);
  } else {
    const created = await supabase
      .from("companies")
      .insert({ ...input, owner_user_id: userId, slug: companySlug(input.name) })
      .select("id")
      .single();
    if (created.error) throw fail(created.error);
    companyId = (created.data as { id: string }).id;
    const linked = await supabase.from("client_profiles").update({ company_id: companyId }).eq("user_id", userId);
    if (linked.error) throw fail(linked.error);
  }
  if (companyId && logo) {
    const extension = String(logo.name).split(".").pop()?.toLowerCase() || "png";
    const path = `${companyId}/${randomUUID()}.${extension}`;
    const bytes = await readFileBytes(logo.uri);
    const upload = await supabase.storage.from("company-logos").upload(path, bytes, { contentType: logo.mimeType, upsert: false });
    if (upload.error) throw fail(upload.error);
    const update = await supabase.from("companies").update({ logo_path: path }).eq("id", companyId);
    if (update.error) throw fail(update.error);
    if (existing?.logo_path) await supabase.storage.from("company-logos").remove([existing.logo_path]);
  }
}

export type CompanyMember = {
  user_id: string;
  display_name: string | null;
  role: string;
  status: string;
  created_at: string;
};

export type CompanyInvitation = {
  id: string;
  email: string;
  role: string;
  status: string;
  invited_by_name: string;
  created_at: string;
  expires_at: string;
};

export async function listCompanyMembers(companyId: string): Promise<CompanyMember[]> {
  const { data, error } = await supabase.rpc("list_company_members_secure", { p_company_id: companyId });
  if (error) throw mappedError(error, companyFriendlyError, "Company members could not be loaded.");
  return (data as CompanyMember[]) ?? [];
}

export async function listCompanyInvitations(companyId: string): Promise<CompanyInvitation[]> {
  const { data, error } = await supabase.rpc("list_company_invitations", { p_company_id: companyId });
  if (error) throw mappedError(error, companyFriendlyError, "Invitations could not be loaded.");
  return (data as CompanyInvitation[]) ?? [];
}

export async function inviteCompanyMember(companyId: string, email: string, role: string): Promise<void> {
  const { error } = await supabase.rpc("invite_company_member", { p_company_id: companyId, p_email: email, p_role: role || "viewer" });
  if (error) throw mappedError(error, inviteErrorMessage);
}

export async function revokeCompanyInvitation(invitationId: string): Promise<void> {
  const { error } = await supabase.rpc("revoke_company_invitation", { p_invitation_id: invitationId });
  if (error) throw mappedError(error, companyFriendlyError, "The invitation could not be cancelled.");
}

export async function updateCompanyMemberAccess(companyId: string, userId: string, role: string, status: string): Promise<void> {
  const { error } = await supabase.rpc("update_company_member_access", { p_company_id: companyId, p_user_id: userId, p_role: role, p_status: status });
  if (error) {
    const message = String(error.message || "");
    throw mappedError(error, (cause) => (/new invitation/i.test(message) ? message : companyFriendlyError(cause, "Company access could not be updated.")));
  }
}

export type MyCompanyInvitation = {
  id: string;
  company_name: string;
  company_logo_path: string | null;
  role: string;
  invited_by_name: string;
  expires_at: string;
};

export async function listMyCompanyInvitations(): Promise<MyCompanyInvitation[]> {
  const { data, error } = await supabase.rpc("list_my_company_invitations");
  return error ? [] : ((data as MyCompanyInvitation[]) ?? []);
}

export async function respondCompanyInvitation(invitationId: string, accept: boolean): Promise<void> {
  const { error } = await supabase.rpc("respond_company_invitation", { p_invitation_id: invitationId, p_accept: accept });
  if (error) {
    const message = String(error.message || "");
    throw mappedError(error, (cause) =>
      /expired|no longer available/i.test(message) ? message : companyFriendlyError(cause, "We couldn’t answer that invitation. Please try again."),
    );
  }
}
