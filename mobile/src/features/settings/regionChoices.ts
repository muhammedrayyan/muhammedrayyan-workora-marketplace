// Country / timezone choices for the account settings form (web:
// countryOptions / timezoneOptions in shared/regions.js). The lists come from
// the profile package's port of regions.js; names use Intl.DisplayNames when
// the JS engine has it, with English names as the fallback.

import { COUNTRY_CODES, timezoneChoices, timezoneLabel } from "@/features/profile/regions";

import type { Choice } from "./components";

const ENGLISH_NAMES: Record<string, string> = {
  AE: "United Arab Emirates", AR: "Argentina", AT: "Austria", AU: "Australia", BD: "Bangladesh", BE: "Belgium",
  BR: "Brazil", CA: "Canada", CH: "Switzerland", CL: "Chile", CN: "China", CO: "Colombia", CZ: "Czechia",
  DE: "Germany", DK: "Denmark", EG: "Egypt", ES: "Spain", FI: "Finland", FR: "France", GB: "United Kingdom",
  GH: "Ghana", GR: "Greece", HK: "Hong Kong", HU: "Hungary", ID: "Indonesia", IE: "Ireland", IL: "Israel",
  IN: "India", IT: "Italy", JP: "Japan", KE: "Kenya", KR: "South Korea", LK: "Sri Lanka", MA: "Morocco",
  MX: "Mexico", MY: "Malaysia", NG: "Nigeria", NL: "Netherlands", NO: "Norway", NZ: "New Zealand", PE: "Peru",
  PH: "Philippines", PK: "Pakistan", PL: "Poland", PT: "Portugal", RO: "Romania", SA: "Saudi Arabia",
  SE: "Sweden", SG: "Singapore", TH: "Thailand", TR: "Türkiye", TW: "Taiwan", UA: "Ukraine", US: "United States",
  VN: "Vietnam", ZA: "South Africa",
};

let displayNames: Intl.DisplayNames | null | false = null;

export function countryDisplayName(code: string | null | undefined): string {
  const value = String(code || "").trim().toUpperCase();
  if (!value) return "";
  if (displayNames === null) {
    try {
      displayNames = new Intl.DisplayNames(undefined, { type: "region" });
    } catch {
      displayNames = false;
    }
  }
  try {
    const name = displayNames ? displayNames.of(value) : undefined;
    if (name && name !== value) return name;
  } catch {
    // fall through to the English list
  }
  return ENGLISH_NAMES[value] ?? value;
}

/** Sorted by name; keeps a saved code that is not in the list; first row is "Choose a country". */
export function countryChoices(selected: string | null | undefined, emptyLabel = "Choose a country"): Choice[] {
  const current = String(selected || "").trim().toUpperCase();
  const codes: string[] = current && !COUNTRY_CODES.includes(current as never) ? [...COUNTRY_CODES, current] : [...COUNTRY_CODES];
  const rows = codes.map((code) => ({ value: code, label: countryDisplayName(code) })).sort((a, b) => a.label.localeCompare(b.label));
  return [{ value: "", label: emptyLabel }, ...rows];
}

export function timezoneChoiceList(selected: string | null | undefined): Choice[] {
  return timezoneChoices(selected).map((zone) => ({ value: zone, label: timezoneLabel(zone) }));
}
