// Country and timezone choices for signed-in account forms. Values are stored
// as ISO 3166-1 alpha-2 codes and IANA zone names; people see names.

export const COUNTRY_CODES = Object.freeze([
  "AE", "AR", "AT", "AU", "BD", "BE", "BR", "CA", "CH", "CL", "CN", "CO", "CZ", "DE", "DK", "EG", "ES", "FI", "FR",
  "GB", "GH", "GR", "HK", "HU", "ID", "IE", "IL", "IN", "IT", "JP", "KE", "KR", "LK", "MA", "MX", "MY", "NG", "NL",
  "NO", "NZ", "PE", "PH", "PK", "PL", "PT", "RO", "SA", "SE", "SG", "TH", "TR", "TW", "UA", "US", "VN", "ZA",
]);

export const TIMEZONES = Object.freeze([
  "UTC", "Pacific/Auckland", "Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Adelaide",
  "Australia/Perth", "Asia/Tokyo", "Asia/Seoul", "Asia/Shanghai", "Asia/Hong_Kong", "Asia/Singapore", "Asia/Manila",
  "Asia/Jakarta", "Asia/Bangkok", "Asia/Dhaka", "Asia/Kolkata", "Asia/Karachi", "Asia/Dubai", "Africa/Nairobi",
  "Africa/Johannesburg", "Africa/Cairo", "Africa/Lagos", "Europe/Istanbul", "Europe/Athens", "Europe/Berlin",
  "Europe/Paris", "Europe/Madrid", "Europe/Amsterdam", "Europe/Stockholm", "Europe/London", "Europe/Dublin",
  "America/Sao_Paulo", "America/Buenos_Aires", "America/New_York", "America/Toronto", "America/Chicago",
  "America/Mexico_City", "America/Denver", "America/Los_Angeles", "America/Vancouver", "Pacific/Honolulu",
]);

/** Main (most populous) IANA timezone for each supported country. */
export const COUNTRY_PRIMARY_TIMEZONES = Object.freeze({
  AE: "Asia/Dubai", AR: "America/Buenos_Aires", AT: "Europe/Vienna", AU: "Australia/Sydney", BD: "Asia/Dhaka",
  BE: "Europe/Brussels", BR: "America/Sao_Paulo", CA: "America/Toronto", CH: "Europe/Zurich", CL: "America/Santiago",
  CN: "Asia/Shanghai", CO: "America/Bogota", CZ: "Europe/Prague", DE: "Europe/Berlin", DK: "Europe/Copenhagen",
  EG: "Africa/Cairo", ES: "Europe/Madrid", FI: "Europe/Helsinki", FR: "Europe/Paris", GB: "Europe/London",
  GH: "Africa/Accra", GR: "Europe/Athens", HK: "Asia/Hong_Kong", HU: "Europe/Budapest", ID: "Asia/Jakarta",
  IE: "Europe/Dublin", IL: "Asia/Jerusalem", IN: "Asia/Kolkata", IT: "Europe/Rome", JP: "Asia/Tokyo",
  KE: "Africa/Nairobi", KR: "Asia/Seoul", LK: "Asia/Colombo", MA: "Africa/Casablanca", MX: "America/Mexico_City",
  MY: "Asia/Kuala_Lumpur", NG: "Africa/Lagos", NL: "Europe/Amsterdam", NO: "Europe/Oslo", NZ: "Pacific/Auckland",
  PE: "America/Lima", PH: "Asia/Manila", PK: "Asia/Karachi", PL: "Europe/Warsaw", PT: "Europe/Lisbon",
  RO: "Europe/Bucharest", SA: "Asia/Riyadh", SE: "Europe/Stockholm", SG: "Asia/Singapore", TH: "Asia/Bangkok",
  TR: "Europe/Istanbul", TW: "Asia/Taipei", UA: "Europe/Kyiv", US: "America/New_York", VN: "Asia/Ho_Chi_Minh",
  ZA: "Africa/Johannesburg",
});

/** "NZ" → "Pacific/Auckland"; empty string for unknown countries. */
export function primaryTimezoneForCountry(code) {
  return COUNTRY_PRIMARY_TIMEZONES[String(code || "").trim().toUpperCase()] || "";
}

let displayNames = null;
function regionNames() {
  if (displayNames === null) {
    try { displayNames = new Intl.DisplayNames(undefined, { type: "region" }); } catch { displayNames = false; }
  }
  return displayNames || null;
}

/** "CA" → "Canada"; unknown or empty values fall back to the code or a dash. */
export function countryName(code) {
  const value = String(code || "").trim().toUpperCase();
  if (!value) return "";
  try { return regionNames()?.of(value) || value; } catch { return value; }
}

function escapeAttribute(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
}

/** <option> list sorted by country name; keeps a saved code that is not in the list. */
export function countryOptions(selected, emptyLabel = "Choose a country") {
  const current = String(selected || "").trim().toUpperCase();
  const codes = current && !COUNTRY_CODES.includes(current) ? [...COUNTRY_CODES, current] : [...COUNTRY_CODES];
  const rows = codes.map((code) => [code, countryName(code)]).sort((a, b) => a[1].localeCompare(b[1]));
  return `<option value="">${escapeAttribute(emptyLabel)}</option>${rows.map(([code, name]) => `<option value="${code}" ${code === current ? "selected" : ""}>${escapeAttribute(name)}</option>`).join("")}`;
}

/** <option> list of supported timezones; keeps a saved zone that is not in the list. */
export function timezoneOptions(selected) {
  const current = String(selected || "UTC");
  const zones = TIMEZONES.includes(current) ? TIMEZONES : [current, ...TIMEZONES];
  return zones.map((zone) => `<option value="${escapeAttribute(zone)}" ${zone === current ? "selected" : ""}>${escapeAttribute(zone.replaceAll("_", " "))}</option>`).join("");
}
