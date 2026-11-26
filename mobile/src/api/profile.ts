// Profile, onboarding and profile editing — the same tables, RPCs, storage
// buckets and save order as the website's features/profile/experience.js
// (mountProfileExperience / saveStep). RLS and the database checks
// (finalize_profile_onboarding, set_onboarding_step, approval locks) stay the
// source of truth; the app only collects and explains.

import * as Crypto from "expo-crypto";

import { canonicalCategory, MARKETPLACE_CATEGORIES } from "@/features/profile/categories";
import {
  blankLanguageEntry,
  companyLogoPath,
  detectTimezone,
  hasEducationValue,
  hasWorkValue,
  languageName,
  minorUnits,
  moneyInput,
  normalizeProfileSlug,
  normalizeSpecialties,
  safeAssetPath,
  stepsForRole,
  validateClientStep,
  validateEducationEntry,
  validateFreelancerStep,
  validateProfileUpload,
  validateWorkHistoryEntry,
  type EducationEntry,
  type LanguageEntry,
  type ProfileRole,
  type WorkEntry,
} from "@/features/profile/onboarding";
import { submissionGapLabels } from "@/features/profile/review";
import { readFileBody, type PickedFile } from "@/lib/files";
import { supabase } from "@/lib/supabase";

import { ApiError, profileApprovalErrorMessage } from "./errors";

export const AVATAR_BUCKET = "profile-avatars";
export const PORTFOLIO_BUCKET = "portfolio-assets";
export const COMPANY_LOGO_BUCKET = "company-logos";

/** A picked image whose bytes are already read (so the size is known). */
export type LocalImage = PickedFile & { body: ArrayBuffer };

export type Skill = { id: string; name: string; category: string };
export type OnboardingInvite = { id: string; company_id: string; company_name: string; role: string; invited_by_name: string };

export type WizardState = {
  userId: string;
  role: ProfileRole;
  accountStatus: string;
  emailVerifiedAt: string | null;
  reviewStatus: string;
  reviewReasons: string[];
  reviewNote: string;
  step: number;
  furthestStep: number;
  complete: boolean;
  portfolioCount: number;
  timezoneDetected: string;
  timezoneTouched: boolean;
  timezoneFromCountry: string;
  skills: Skill[];
  avatarFile: LocalImage | null;
  avatarPreview: string | null;
  companyInvites: OnboardingInvite[];
  shared: {
    displayName: string;
    firstName: string;
    lastName: string;
    countryCode: string;
    city: string;
    phone: string;
    timezone: string;
    region: string;
    locationVisibility: string;
    profileVisibility: string;
    avatarPath: string | null;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
  };
  client: {
    joinedCompany: { name: string; role: string } | null;
    jobTitle: string;
    independentClient: boolean | null;
    companyId: string | null;
    companyName: string;
    companyWebsite: string;
    companyDescription: string;
    companySize: string;
    industry: string;
    companyLogoPath: string | null;
    companyLogoPreview: string | null;
    companyLogoFile: LocalImage | null;
    hiringCategories: string[];
    typicalProjectSize: string;
    preferredEngagementType: string;
    hiringUrgency: string;
    billingCountry: string;
    preferredCurrency: string;
  };
  freelancer: {
    professionalTitle: string;
    bio: string;
    profileSlug: string;
    primaryCategory: string;
    specialties: string;
    yearsExperience: string;
    experienceLevel: string;
    hourlyRate: string;
    currency: string;
    weeklyCapacity: string;
    availabilityStatus: string;
    minimumProject: string;
    verificationStatus: string;
    certifications: string;
    skillIds: string[];
  };
  links: { linkedin: string; website: string; github: string; behance: string };
  workHistory: WorkEntry[];
  educationHistory: EducationEntry[];
  languages: LanguageEntry[];
  removedWorkIds: string[];
  removedEducationIds: string[];
  portfolio: {
    id: string | null;
    title: string;
    description: string;
    projectUrl: string;
    imagePath: string | null;
    imagePreview: string | null;
    isPublished: boolean;
    file: LocalImage | null;
  };
};

/** Error with a message written for members (web: userError). */
export class ProfileUserError extends Error {
  readonly userFacing = true;
}
const userError = (message: string) => new ProfileUserError(message);

type PgError = { code?: string; message?: string; details?: string; hint?: string };

/** web: fail() */
function failMessage(error: PgError | null | undefined): string {
  if (error?.code === "23505") {
    return /compan/i.test(`${error?.message || ""} ${error?.details || ""}`)
      ? "A company with that web address already exists. Try a slightly different company name."
      : "That public profile URL is already taken. Choose another one.";
  }
  if (error?.message && /session/i.test(error.message)) return error.message;
  return "We couldn’t save that step. Check your details and try again.";
}

/** web: profileSaveError — member-safe text for anything a save throws. */
export function profileSaveError(error: unknown): string {
  if (error instanceof ProfileUserError) return error.message;
  const pg = (error && typeof error === "object" ? error : { message: String(error ?? "") }) as PgError;
  if (pg.code === "23514" && /required profile details/i.test(pg.message || "")) {
    const labels = submissionGapLabels(pg.details || "");
    return labels.length ? `Some required details are missing: ${labels.join(", ")}.` : "Some required details are missing.";
  }
  const approval = profileApprovalErrorMessage(error);
  if (approval) return approval;
  if (/not approved/i.test(pg.message || "")) return "This profile was not approved. Contact GoWorkora support for help.";
  if (/network|fetch|timed out|timeout|offline/i.test(pg.message || ""))
    return "The connection was interrupted. Check your internet connection and try again.";
  return failMessage(pg);
}

const throwIf = (result: { error: unknown }) => {
  if (result.error) throw result.error;
};

async function signedUrl(bucket: string, path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}

/** The signed-in member's profile photo (private bucket, signed for an hour), or null. */
export async function loadMyAvatarUrl(userId: string): Promise<string | null> {
  const { data, error } = await supabase.from("profiles").select("avatar_path").eq("id", userId).maybeSingle();
  if (error) return null;
  return signedUrl(AVATAR_BUCKET, (data as { avatar_path?: string | null } | null)?.avatar_path);
}

export function companyLogoUrl(path: string | null | undefined): string | null {
  return path ? supabase.storage.from(COMPANY_LOGO_BUCKET).getPublicUrl(path).data.publicUrl : null;
}

const initialHiringAs = (client: { company_id?: string | null; independent_client?: boolean | null } | null) => {
  if (client?.company_id) return false;
  if (client?.independent_client) return true;
  return null;
};

/** Everything the onboarding wizard / profile editor needs (web: mountProfileExperience). */
export async function loadProfileWizard(userId: string): Promise<WizardState> {
  const [profileResult, skillsResult] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
    supabase.from("skills").select("id,name,category").eq("is_active", true).order("category").order("name"),
  ]);
  const p = profileResult.data as Record<string, any> | null;
  if (profileResult.error || !p || !["client", "freelancer"].includes(p.role)) {
    throw new ApiError(profileResult.error ?? "profile unavailable", "Your profile could not be loaded. Refresh the page or contact support.");
  }
  const role = p.role as ProfileRole;
  const detected = detectTimezone();
  const useDetected = !p.onboarding_completed && (!p.timezone || p.timezone === "UTC") && detected !== "UTC";
  const maxStep = stepsForRole(role).length;
  const savedStep = Math.min(Math.max(1, Number(p.onboarding_step) || 1), maxStep);
  const nameParts = String(p.full_name || "").trim().split(/\s+/).filter(Boolean);

  const state: WizardState = {
    userId,
    role,
    accountStatus: p.account_status || "pending",
    emailVerifiedAt: p.email_verified_at || null,
    reviewStatus: p.profile_review_status || "draft",
    reviewReasons: p.profile_review_reasons || [],
    reviewNote: p.profile_review_note || "",
    step: savedStep,
    furthestStep: savedStep,
    complete: Boolean(p.onboarding_completed),
    portfolioCount: 0,
    timezoneDetected: useDetected ? detected : "",
    timezoneTouched: Boolean(p.onboarding_completed),
    timezoneFromCountry: "",
    skills: (skillsResult.data as Skill[] | null) || [],
    avatarFile: null,
    avatarPreview: await signedUrl(AVATAR_BUCKET, p.avatar_path),
    companyInvites: [],
    shared: {
      displayName: p.display_name && p.display_name !== p.full_name ? p.display_name : "",
      firstName: p.first_name || (nameParts.length > 1 ? nameParts.slice(0, -1).join(" ") : nameParts[0] || ""),
      lastName: p.last_name || (nameParts.length > 1 ? nameParts.at(-1)! : ""),
      countryCode: p.country_code || "",
      city: p.city || "",
      phone: p.phone || "",
      timezone: useDetected ? detected : p.timezone || "UTC",
      region: p.region || "",
      locationVisibility: p.location_visibility || "country",
      profileVisibility: p.profile_visibility || "marketplace",
      avatarPath: p.avatar_path || null,
      acceptedTerms: Boolean(p.terms_accepted_at),
      acceptedPrivacy: Boolean(p.privacy_accepted_at),
    },
    client: {
      joinedCompany: null,
      jobTitle: "",
      independentClient: null,
      companyId: null,
      companyName: "",
      companyWebsite: "",
      companyDescription: "",
      companySize: "",
      industry: "",
      companyLogoPath: null,
      companyLogoPreview: null,
      companyLogoFile: null,
      hiringCategories: [],
      typicalProjectSize: "",
      preferredEngagementType: "",
      hiringUrgency: "",
      billingCountry: "",
      preferredCurrency: "USD",
    },
    freelancer: {
      professionalTitle: "",
      bio: "",
      profileSlug: "",
      primaryCategory: "",
      specialties: "",
      yearsExperience: "",
      experienceLevel: "intermediate",
      hourlyRate: "",
      currency: "USD",
      weeklyCapacity: "",
      availabilityStatus: "available",
      minimumProject: "",
      verificationStatus: "unverified",
      certifications: "",
      skillIds: [],
    },
    links: { linkedin: "", website: "", github: "", behance: "" },
    workHistory: [],
    educationHistory: [],
    languages: [blankLanguageEntry()],
    removedWorkIds: [],
    removedEducationIds: [],
    portfolio: { id: null, title: "", description: "", projectUrl: "", imagePath: null, imagePreview: null, isPublished: true, file: null },
  };

  if (role === "client") {
    const { data: c } = await supabase.from("client_profiles").select("*").eq("user_id", userId).maybeSingle();
    const clientRow = c as Record<string, any> | null;
    if (clientRow) {
      Object.assign(state.client, {
        jobTitle: clientRow.job_title || "",
        independentClient: initialHiringAs(clientRow),
        companyId: clientRow.company_id,
        hiringCategories: [...new Set(((clientRow.hiring_categories as string[]) || []).map(canonicalCategory))],
        typicalProjectSize: clientRow.typical_project_size || "",
        preferredEngagementType: clientRow.preferred_engagement_type || "",
        hiringUrgency: clientRow.hiring_urgency || "",
        billingCountry: clientRow.billing_country || p.country_code || "",
        preferredCurrency: clientRow.preferred_currency || "USD",
      });
    }
    if (!clientRow?.company_id && !clientRow?.independent_client) {
      const { data: owned } = await supabase.from("companies").select("id").eq("owner_user_id", userId).order("created_at", { ascending: false }).limit(1);
      const ownedId = (owned as { id: string }[] | null)?.[0]?.id;
      if (ownedId) {
        state.client.companyId = ownedId;
        state.client.independentClient = false;
      }
    }
    const loadCompanyId = clientRow?.company_id || state.client.companyId;
    if (loadCompanyId) {
      const { data: company } = await supabase.from("companies").select("*").eq("id", loadCompanyId).maybeSingle();
      const row = company as Record<string, any> | null;
      if (row && row.owner_user_id !== userId) {
        const { data: member } = await supabase.from("company_members").select("role").eq("company_id", row.id).eq("user_id", userId).maybeSingle();
        state.client.joinedCompany = { name: row.name, role: (member as { role?: string } | null)?.role || "member" };
        state.client.independentClient = false;
      }
      if (row) {
        Object.assign(state.client, {
          companyName: row.name,
          companyWebsite: row.website || "",
          companyDescription: row.description || "",
          companySize: row.company_size || "",
          industry: row.industry || "",
          companyLogoPath: row.logo_path || null,
          companyLogoPreview: companyLogoUrl(row.logo_path),
        });
      }
    }
    if (!state.client.joinedCompany) {
      const invites = await supabase.rpc("list_my_company_invitations");
      state.companyInvites = invites.error ? [] : ((invites.data as OnboardingInvite[]) || []);
    }
  } else {
    const [fr, skillLinks, work, education, languages, portfolio, portfolioCount] = await Promise.all([
      supabase.from("freelancer_profiles").select("*").eq("user_id", userId).maybeSingle(),
      supabase.from("freelancer_skills").select("skill_id").eq("freelancer_user_id", userId),
      supabase.from("work_experience").select("*").eq("freelancer_user_id", userId).order("start_date", { ascending: false }),
      supabase.from("education").select("*").eq("freelancer_user_id", userId).order("end_year", { ascending: false }),
      supabase.from("freelancer_languages").select("*").eq("freelancer_user_id", userId).order("language_name"),
      supabase.from("portfolio_items").select("*").eq("freelancer_user_id", userId).order("display_order").limit(1),
      supabase.from("portfolio_items").select("id", { count: "exact", head: true }).eq("freelancer_user_id", userId).eq("is_published", true),
    ]);
    const f = fr.data as Record<string, any> | null;
    state.portfolioCount = Number(portfolioCount.count || 0);
    if (f) {
      Object.assign(state.freelancer, {
        professionalTitle: f.professional_title || "",
        bio: f.bio || "",
        profileSlug: f.profile_slug || "",
        primaryCategory: canonicalCategory(f.primary_category) || "",
        specialties: ((f.specialties as string[]) || []).join(", "),
        yearsExperience: f.years_experience == null ? "" : String(f.years_experience),
        experienceLevel: f.experience_level || "intermediate",
        hourlyRate: moneyInput(f.hourly_rate_minor),
        currency: f.currency || "USD",
        weeklyCapacity: f.weekly_capacity_hours ? String(f.weekly_capacity_hours) : "",
        availabilityStatus: f.availability_status || "available",
        minimumProject: moneyInput(f.minimum_project_minor),
        verificationStatus: f.verification_status || "unverified",
        certifications: f.certifications || "",
        skillIds: ((skillLinks.data as { skill_id: string }[] | null) || []).map((item) => item.skill_id),
      });
      Object.assign(state.links, {
        linkedin: f.linkedin_url || "",
        website: f.website_url || "",
        github: f.github_url || "",
        behance: f.behance_url || "",
      });
    }
    state.workHistory = ((work.data as Record<string, any>[] | null) || []).map((entry) => ({
      id: entry.id,
      companyName: entry.company_name || "",
      jobTitle: entry.job_title || "",
      startDate: entry.start_date || "",
      endDate: entry.end_date || "",
      currentlyWorking: Boolean(entry.currently_working),
      description: entry.description || "",
    }));
    state.educationHistory = ((education.data as Record<string, any>[] | null) || []).map((entry) => ({
      id: entry.id,
      institution: entry.institution || "",
      qualification: entry.qualification || "",
      fieldOfStudy: entry.field_of_study || "",
      startYear: entry.start_year ? String(entry.start_year) : "",
      endYear: entry.end_year ? String(entry.end_year) : "",
    }));
    const savedLanguages = ((languages.data as Record<string, any>[] | null) || []).map((entry) => ({
      originalCode: entry.language_code,
      code: entry.language_code,
      proficiency: entry.proficiency_level,
    }));
    if (savedLanguages.length) state.languages = savedLanguages;
    const item = (portfolio.data as Record<string, any>[] | null)?.[0];
    if (item) {
      Object.assign(state.portfolio, {
        id: item.id,
        title: item.title || "",
        description: item.description || "",
        projectUrl: item.project_url || "",
        imagePath: item.image_path,
        isPublished: item.is_published,
        imagePreview: await signedUrl(PORTFOLIO_BUCKET, item.image_path),
      });
    }
  }
  return state;
}

// ---------------------------------------------------------------------------
// Images

/** Reads the picked image so its real size is known, then validates it like the web. */
export async function prepareImage(file: PickedFile, kind: "avatar" | "portfolio"): Promise<LocalImage> {
  const body = await readFileBody(file);
  const image = { ...file, size: body.byteLength || file.size, body };
  const error = validateProfileUpload(image, kind);
  if (error) throw userError(error);
  return image;
}

async function uploadImage(bucket: string, path: string, file: LocalImage) {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.access_token) throw userError("Your session expired. Log in again before uploading.");
  const { error } = await supabase.storage.from(bucket).upload(path, file.body, { contentType: file.type, upsert: false });
  if (error) throw userError("The image could not be uploaded.");
}

async function saveUpload(state: WizardState, kind: "avatar" | "portfolio"): Promise<string | null> {
  const file = kind === "avatar" ? state.avatarFile : state.portfolio.file;
  if (!file) return null;
  const bucket = kind === "avatar" ? AVATAR_BUCKET : PORTFOLIO_BUCKET;
  const path = safeAssetPath(state.userId, file, kind, Crypto.randomUUID());
  await uploadImage(bucket, path, file);
  return path;
}

// ---------------------------------------------------------------------------
// Saving (web: saveStep and its helpers). Mutates `state` exactly as the web
// does so a later failure never duplicates rows (company id, entry ids…).

const fullNameOf = (shared: WizardState["shared"]) => `${String(shared.firstName || "").trim()} ${String(shared.lastName || "").trim()}`.trim();
export const publicNameOf = (shared: WizardState["shared"]) => String(shared.displayName || "").trim() || fullNameOf(shared);

export function availableCategories(state: Pick<WizardState, "skills">): string[] {
  return [...new Set([...MARKETPLACE_CATEGORIES, ...state.skills.map((skill) => skill.category)])];
}

/** Values the web passes to validate/strength helpers (web: strengthValues). */
export function strengthValues(state: WizardState): Record<string, unknown> {
  return {
    ...state.shared,
    ...state.client,
    ...state.freelancer,
    hasAvatar: Boolean(state.shared.avatarPath || state.avatarFile),
    languages: state.languages,
    links: state.links,
    workCount: state.workHistory.filter(hasWorkValue).length,
    educationCount: state.educationHistory.filter(hasEducationValue).length,
    portfolioCount: Number(state.portfolioCount || 0) + (state.portfolio.file && !state.portfolio.id ? 1 : 0),
  };
}

/** Validation for the current step, without saving (same order as saveStep). */
export function validateCurrentStep(state: WizardState): string | null {
  if (state.role === "client") {
    if (state.step === 2 && state.client.joinedCompany) return null;
    return validateClientStep(state.step, { ...state.shared, ...state.client });
  }
  return validateFreelancerStep(state.step, {
    ...state.shared,
    ...state.freelancer,
    hasAvatar: Boolean(state.shared.avatarPath || state.avatarFile),
    languages: state.languages,
    links: state.links,
    availableCategories: availableCategories(state),
  });
}

async function saveShared(state: WizardState) {
  const r = await supabase
    .from("profiles")
    .update({
      display_name: publicNameOf(state.shared),
      full_name: fullNameOf(state.shared),
      first_name: state.shared.firstName.trim(),
      last_name: state.shared.lastName.trim(),
      country_code: state.shared.countryCode || null,
      city: String(state.shared.city || "").trim() || null,
      phone: String(state.shared.phone || "").trim() || null,
      timezone: state.shared.timezone,
      location_visibility: state.shared.locationVisibility,
      profile_visibility: state.shared.profileVisibility,
    })
    .eq("id", state.userId);
  throwIf(r);
  if (state.avatarFile) {
    const path = await saveUpload(state, "avatar");
    const previous = state.shared.avatarPath;
    const update = await supabase.from("profiles").update({ avatar_path: path }).eq("id", state.userId);
    throwIf(update);
    if (previous) await supabase.storage.from(AVATAR_BUCKET).remove([previous]);
    state.shared.avatarPath = path;
    state.avatarFile = null;
  }
}

async function createCompany(state: WizardState, payload: Record<string, unknown>): Promise<string> {
  const stem = (normalizeProfileSlug(payload.name) || "company").slice(0, 60).replace(/-+$/, "") || "company";
  const owner = state.userId.replaceAll("-", "").slice(0, 8);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const slug = attempt ? `${stem}-${owner}-${Math.random().toString(36).slice(2, 6) || "x"}` : `${stem}-${owner}`;
    const result = await supabase
      .from("companies")
      .insert({ ...payload, owner_user_id: state.userId, slug })
      .select("id")
      .single();
    if (!result.error) return (result.data as { id: string }).id;
    if (result.error.code !== "23505") throw result.error;
  }
  throw userError("We couldn’t create a unique web address for this company. Try a slightly different company name.");
}

async function saveCompanyLogo(state: WizardState, companyId: string) {
  const file = state.client.companyLogoFile!;
  const path = companyLogoPath(companyId, file.type, Crypto.randomUUID());
  const previous = state.client.companyLogoPath;
  await uploadImage(COMPANY_LOGO_BUCKET, path, file);
  const logoUpdate = await supabase.from("companies").update({ logo_path: path }).eq("id", companyId);
  if (logoUpdate.error) {
    await supabase.storage.from(COMPANY_LOGO_BUCKET).remove([path]);
    throw logoUpdate.error;
  }
  if (previous && previous !== path) await supabase.storage.from(COMPANY_LOGO_BUCKET).remove([previous]);
  state.client.companyLogoPath = path;
  state.client.companyLogoPreview = companyLogoUrl(path);
  state.client.companyLogoFile = null;
}

async function saveSkills(state: WizardState) {
  const existing = await supabase.from("freelancer_skills").select("skill_id").eq("freelancer_user_id", state.userId);
  throwIf(existing);
  const removed = ((existing.data as { skill_id: string }[]) || []).map((item) => item.skill_id).filter((id) => !state.freelancer.skillIds.includes(id));
  if (state.freelancer.skillIds.length) {
    const r = await supabase.from("freelancer_skills").upsert(
      state.freelancer.skillIds.map((skill_id) => ({
        freelancer_user_id: state.userId,
        skill_id,
        proficiency_level: "advanced",
        years_experience: Number(state.freelancer.yearsExperience),
      })),
      { onConflict: "freelancer_user_id,skill_id" },
    );
    throwIf(r);
  }
  if (removed.length) {
    const r = await supabase.from("freelancer_skills").delete().eq("freelancer_user_id", state.userId).in("skill_id", removed);
    throwIf(r);
  }
}

async function saveLanguages(state: WizardState) {
  const chosen = state.languages.filter((entry) => entry.code);
  const codes = chosen.map((entry) => entry.code);
  if (new Set(codes).size !== codes.length) throw userError("Each language can be added only once.");
  const existing = await supabase.from("freelancer_languages").select("language_code").eq("freelancer_user_id", state.userId);
  throwIf(existing);
  const stale = ((existing.data as { language_code: string }[]) || []).map((item) => item.language_code).filter((code) => !codes.includes(code));
  for (const entry of chosen) {
    const result = await supabase.from("freelancer_languages").upsert(
      {
        freelancer_user_id: state.userId,
        language_code: entry.code,
        language_name: languageName(entry.code),
        proficiency_level: entry.proficiency || "professional",
      },
      { onConflict: "freelancer_user_id,language_code" },
    );
    throwIf(result);
    entry.originalCode = entry.code;
  }
  if (stale.length) {
    const result = await supabase.from("freelancer_languages").delete().eq("freelancer_user_id", state.userId).in("language_code", stale);
    throwIf(result);
  }
}

async function saveOptionalHistory(state: WizardState) {
  for (const entry of state.workHistory) {
    const error = validateWorkHistoryEntry(entry);
    if (error) throw userError(error);
  }
  for (const entry of state.educationHistory) {
    const error = validateEducationEntry(entry);
    if (error) throw userError(error);
  }
  for (const entry of state.workHistory.filter(hasWorkValue)) {
    const payload = {
      freelancer_user_id: state.userId,
      company_name: entry.companyName.trim(),
      job_title: entry.jobTitle.trim(),
      start_date: entry.startDate,
      end_date: entry.currentlyWorking ? null : entry.endDate || null,
      currently_working: Boolean(entry.currentlyWorking),
      description: entry.description.trim(),
    };
    if (entry.id) {
      throwIf(await supabase.from("work_experience").update(payload).eq("id", entry.id).eq("freelancer_user_id", state.userId));
    } else {
      const result = await supabase.from("work_experience").insert(payload).select("id").single();
      throwIf(result);
      entry.id = (result.data as { id: string }).id;
    }
  }
  for (const entry of state.educationHistory.filter(hasEducationValue)) {
    const payload = {
      freelancer_user_id: state.userId,
      institution: entry.institution.trim(),
      qualification: entry.qualification.trim(),
      field_of_study: entry.fieldOfStudy.trim(),
      start_year: entry.startYear === "" ? null : Number(entry.startYear),
      end_year: entry.endYear === "" ? null : Number(entry.endYear),
    };
    if (entry.id) {
      throwIf(await supabase.from("education").update(payload).eq("id", entry.id).eq("freelancer_user_id", state.userId));
    } else {
      const result = await supabase.from("education").insert(payload).select("id").single();
      throwIf(result);
      entry.id = (result.data as { id: string }).id;
    }
  }
  if (state.removedWorkIds.length) {
    throwIf(await supabase.from("work_experience").delete().eq("freelancer_user_id", state.userId).in("id", state.removedWorkIds));
    state.removedWorkIds = [];
  }
  if (state.removedEducationIds.length) {
    throwIf(await supabase.from("education").delete().eq("freelancer_user_id", state.userId).in("id", state.removedEducationIds));
    state.removedEducationIds = [];
  }
}

async function saveFeaturedPortfolio(state: WizardState) {
  if (!state.portfolio.title && !state.portfolio.file) return;
  if (!state.portfolio.title) throw userError("Add a title to your portfolio project.");
  const payload = {
    freelancer_user_id: state.userId,
    title: state.portfolio.title,
    description: state.portfolio.description,
    project_url: state.portfolio.projectUrl || null,
    is_published: state.portfolio.isPublished,
    display_order: 0,
  };
  const r = state.portfolio.id
    ? await supabase.from("portfolio_items").update(payload).eq("id", state.portfolio.id).select("id").single()
    : await supabase.from("portfolio_items").insert(payload).select("id").single();
  throwIf(r);
  const id = (r.data as { id: string }).id;
  if (!state.portfolio.id && state.portfolio.isPublished) state.portfolioCount += 1;
  state.portfolio.id = id;
  if (state.portfolio.file) {
    const path = await saveUpload(state, "portfolio");
    const previous = state.portfolio.imagePath;
    throwIf(await supabase.from("portfolio_items").update({ image_path: path }).eq("id", id));
    if (previous) await supabase.storage.from(PORTFOLIO_BUCKET).remove([previous]);
    state.portfolio.imagePath = path;
    state.portfolio.file = null;
  }
}

export type SaveOutcome = {
  /** finalize_profile_onboarding ran: the profile is complete and pending review. */
  submitted: boolean;
  /** Last step saved on an already-submitted, approved profile ("Your profile is saved."). */
  savedOnly: boolean;
  /** Company saved but the logo upload failed (web: logoWarning). */
  logoWarning: string;
};

/** Saves the current step (web: saveStep). Throws errors for profileSaveError(). */
export async function saveStep(state: WizardState): Promise<SaveOutcome> {
  const outcome: SaveOutcome = { submitted: false, savedOnly: false, logoWarning: "" };
  const now = new Date().toISOString();
  const lastStep = stepsForRole(state.role).length;
  const error = validateCurrentStep(state);
  if (error) throw userError(error);

  if (state.role === "client") {
    const client = state.client;
    if (state.step === 1) {
      await saveShared(state);
      throwIf(await supabase.from("client_profiles").upsert({ user_id: state.userId, job_title: client.jobTitle.trim() }, { onConflict: "user_id" }));
    }
    if (state.step === 2 && client.joinedCompany) {
      throwIf(
        await supabase
          .from("client_profiles")
          .upsert({ user_id: state.userId, company_id: client.companyId, independent_client: false }, { onConflict: "user_id" }),
      );
    } else if (state.step === 2) {
      let companyId = client.companyId;
      if (!client.independentClient) {
        const payload = {
          name: client.companyName.trim(),
          website: client.companyWebsite.trim() || null,
          description: client.companyDescription.trim(),
          company_size: client.companySize,
          industry: client.industry.trim(),
          country_code: state.shared.countryCode || null,
        };
        if (companyId) {
          throwIf(await supabase.from("companies").update(payload).eq("id", companyId).select("id").single());
        } else {
          companyId = await createCompany(state, payload);
        }
        // Remember the company straight away so a later failure never creates a second one.
        client.companyId = companyId;
      }
      throwIf(
        await supabase
          .from("client_profiles")
          .upsert(
            { user_id: state.userId, company_id: client.independentClient ? null : companyId, independent_client: Boolean(client.independentClient) },
            { onConflict: "user_id" },
          ),
      );
      client.companyId = client.independentClient ? null : companyId;
      if (!client.independentClient && client.companyLogoFile && companyId) {
        try {
          await saveCompanyLogo(state, companyId);
        } catch {
          client.companyLogoFile = null;
          client.companyLogoPreview = companyLogoUrl(client.companyLogoPath);
          outcome.logoWarning = "Your company details are saved, but the logo couldn’t be uploaded. You can add it later from your company profile.";
        }
      }
    }
    if (state.step === 3) {
      throwIf(
        await supabase
          .from("client_profiles")
          .update({
            hiring_categories: client.hiringCategories,
            typical_project_size: client.typicalProjectSize,
            preferred_engagement_type: client.preferredEngagementType,
            hiring_urgency: client.hiringUrgency,
          })
          .eq("user_id", state.userId),
      );
    }
    if (state.step === 4) {
      throwIf(
        await supabase
          .from("client_profiles")
          .update({ billing_country: client.billingCountry, preferred_currency: client.preferredCurrency })
          .eq("user_id", state.userId),
      );
    }
  } else {
    const freelancer = state.freelancer;
    if (state.step === 1) {
      await saveShared(state);
      const slug =
        !freelancer.profileSlug || freelancer.profileSlug.startsWith("freelancer-")
          ? `${normalizeProfileSlug(fullNameOf(state.shared)) || "freelancer"}-${state.userId.replaceAll("-", "").slice(0, 6)}`
          : freelancer.profileSlug;
      throwIf(
        await supabase
          .from("freelancer_profiles")
          .upsert(
            { user_id: state.userId, country_code: state.shared.countryCode, timezone: state.shared.timezone, profile_slug: slug },
            { onConflict: "user_id" },
          ),
      );
      freelancer.profileSlug = slug;
    }
    if (state.step === 2) {
      throwIf(
        await supabase
          .from("freelancer_profiles")
          .update({
            primary_category: freelancer.primaryCategory,
            specialties: normalizeSpecialties(freelancer.specialties),
            professional_title: freelancer.professionalTitle.trim(),
            experience_level: freelancer.experienceLevel,
            years_experience: Number(freelancer.yearsExperience),
          })
          .eq("user_id", state.userId),
      );
      await saveSkills(state);
    }
    if (state.step === 3) {
      throwIf(
        await supabase
          .from("freelancer_profiles")
          .update({
            bio: freelancer.bio.trim(),
            hourly_rate_minor: minorUnits(freelancer.hourlyRate),
            currency: freelancer.currency,
            availability_status: freelancer.availabilityStatus,
            weekly_capacity_hours: Number(freelancer.weeklyCapacity),
            minimum_project_minor: freelancer.minimumProject ? minorUnits(freelancer.minimumProject) : null,
          })
          .eq("user_id", state.userId),
      );
      await saveLanguages(state);
    }
    if (state.step === 4) {
      await saveOptionalHistory(state);
      await saveFeaturedPortfolio(state);
      const links = Object.fromEntries(Object.entries(state.links).map(([key, value]) => [key, String(value || "").trim() || null]));
      throwIf(
        await supabase
          .from("freelancer_profiles")
          .update({
            linkedin_url: links.linkedin,
            website_url: links.website,
            github_url: links.github,
            behance_url: links.behance,
            certifications: String(freelancer.certifications || "").trim(),
          })
          .eq("user_id", state.userId),
      );
    }
  }

  if (state.step !== lastStep) return outcome;
  throwIf(await supabase.from("profiles").update({ terms_accepted_at: now, privacy_accepted_at: now }).eq("id", state.userId));
  const shouldSubmit = !state.complete || ["draft", "changes_requested"].includes(state.reviewStatus);
  if (!shouldSubmit) {
    outcome.savedOnly = true;
    return outcome;
  }
  throwIf(await supabase.rpc("finalize_profile_onboarding"));
  state.complete = true;
  state.reviewStatus = "pending";
  outcome.submitted = true;
  return outcome;
}

/** Remembers how far onboarding got so it resumes there (web: set_onboarding_step). */
export async function setOnboardingStep(step: number): Promise<void> {
  throwIf(await supabase.rpc("set_onboarding_step", { p_step: step }));
}

export async function deleteAvatar(state: WizardState): Promise<void> {
  if (!state.shared.avatarPath) return;
  const previous = state.shared.avatarPath;
  const update = await supabase.from("profiles").update({ avatar_path: null }).eq("id", state.userId);
  if (update.error) throw userError("The photo could not be removed.");
  await supabase.storage.from(AVATAR_BUCKET).remove([previous]);
}

export async function deletePortfolio(state: WizardState): Promise<void> {
  if (!state.portfolio.id) return;
  const { error } = await supabase.from("portfolio_items").delete().eq("id", state.portfolio.id);
  if (error) throw userError("The portfolio project could not be deleted.");
  if (state.portfolio.imagePath) await supabase.storage.from(PORTFOLIO_BUCKET).remove([state.portfolio.imagePath]);
}

/** Join from the onboarding company step (web: handlers.joinInvite). */
export async function acceptOnboardingInvite(invitationId: string): Promise<void> {
  const { error } = await supabase.rpc("respond_company_invitation", { p_invitation_id: invitationId, p_accept: true });
  if (error) throw userError(/expired|no longer available/i.test(error.message || "") ? error.message : "We couldn’t join that company. Try again.");
}

export async function declineOnboardingInvite(invitationId: string): Promise<void> {
  const { error } = await supabase.rpc("respond_company_invitation", { p_invitation_id: invitationId, p_accept: false });
  if (error) throw userError("We couldn’t decline that invitation. Try again.");
}
