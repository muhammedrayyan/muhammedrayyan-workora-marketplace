// Pure state helpers for the onboarding wizard / profile editor. The wizard
// keeps one WizardState (same shape as the website's state object) and every
// edit produces a fresh copy so React re-renders; picked files are kept by
// reference (their bytes are immutable).

import type { WizardState } from "@/api/profile";

import { primaryTimezoneForCountry } from "./regions";

export function cloneWizard(state: WizardState): WizardState {
  return {
    ...state,
    skills: state.skills,
    companyInvites: [...state.companyInvites],
    reviewReasons: [...state.reviewReasons],
    shared: { ...state.shared },
    client: { ...state.client, hiringCategories: [...state.client.hiringCategories] },
    freelancer: { ...state.freelancer, skillIds: [...state.freelancer.skillIds] },
    links: { ...state.links },
    workHistory: state.workHistory.map((entry) => ({ ...entry })),
    educationHistory: state.educationHistory.map((entry) => ({ ...entry })),
    languages: state.languages.map((entry) => ({ ...entry })),
    removedWorkIds: [...state.removedWorkIds],
    removedEducationIds: [...state.removedEducationIds],
    portfolio: { ...state.portfolio },
  };
}

/**
 * Country change (web: bindFields): until the member picks a timezone
 * themselves, choosing a country sets that country's main timezone.
 */
export function applyCountry(state: WizardState, countryCode: string): WizardState {
  const next = cloneWizard(state);
  next.shared.countryCode = countryCode;
  if (!next.timezoneTouched) {
    const zone = primaryTimezoneForCountry(countryCode);
    if (zone && zone !== next.shared.timezone) {
      next.shared.timezone = zone;
      next.timezoneFromCountry = zone;
    }
  }
  return next;
}

export function applyTimezone(state: WizardState, timezone: string): WizardState {
  const next = cloneWizard(state);
  next.shared.timezone = timezone;
  next.timezoneTouched = true;
  return next;
}

/** Hint under the timezone field (web: locationFields). */
export function timezoneHint(state: Pick<WizardState, "timezoneFromCountry" | "timezoneDetected" | "shared">): string {
  if (state.timezoneFromCountry && state.timezoneFromCountry === state.shared.timezone)
    return "Set from the country you chose. Change it if you work in a different timezone.";
  if (state.timezoneDetected) return `Detected from this device: ${state.timezoneDetected}. Change it if it’s wrong.`;
  return "Used to show clients your local time.";
}

/** Toggle an id in a list, respecting a maximum (skills: 15). */
export function toggleInList(list: string[], value: string, max = Infinity): string[] {
  if (list.includes(value)) return list.filter((item) => item !== value);
  if (list.length >= max) return list;
  return [...list, value];
}

/** Removing an entry remembers saved rows so the next save deletes them (web: data-remove-collection). */
export function removeWork(state: WizardState, index: number): WizardState {
  const next = cloneWizard(state);
  const entry = next.workHistory[index];
  if (!entry) return state;
  if (entry.id && !next.removedWorkIds.includes(entry.id)) next.removedWorkIds.push(entry.id);
  next.workHistory.splice(index, 1);
  return next;
}

export function removeEducation(state: WizardState, index: number): WizardState {
  const next = cloneWizard(state);
  const entry = next.educationHistory[index];
  if (!entry) return state;
  if (entry.id && !next.removedEducationIds.includes(entry.id)) next.removedEducationIds.push(entry.id);
  next.educationHistory.splice(index, 1);
  return next;
}

export const REMOVED_NOTICE = "Removed. Save this step to apply the change.";
export const SAVED_NOTICE = "Saved. You can come back and finish later.";
export const PROFILE_SAVED_NOTICE = "Your profile is saved.";
