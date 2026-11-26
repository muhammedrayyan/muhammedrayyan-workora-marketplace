// Port of public/goworkora/features/auth/otp-security.js: the client-side OTP
// request cooldown and verification lock. Supabase Auth enforces the real
// limits; this keeps the app from hammering it and matches the web timings.
// State is kept per email (hashed) in the device store.

import * as Crypto from "expo-crypto";

import { deviceStore } from "@/lib/secureStorage";

export const OTP_REQUEST_COOLDOWN_SECONDS = 60;
export const OTP_FAILURE_WINDOW_MS = 10 * 60 * 1000;
export const OTP_MAX_CLIENT_FAILURES = 5;
export const OTP_CLIENT_LOCK_MS = 10 * 60 * 1000;
// SecureStore keys allow only [A-Za-z0-9._-], so ":" from the web prefix becomes ".".
export const OTP_STORAGE_PREFIX = "goworkora.otp-security.v1.";

export type OtpSecurityState = {
  lastRequestedAt: number;
  failedAttempts: number[];
  lockedUntil: number;
};

export const emptyOtpSecurityState = (): OtpSecurityState => ({ lastRequestedAt: 0, failedAttempts: [], lockedUntil: 0 });

function finiteTimestamp(value: unknown): number {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
}

export function normalizeOtpSecurityState(value: unknown, now = Date.now()): OtpSecurityState {
  const source = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof OtpSecurityState, unknown>>;
  const failedAttempts = Array.isArray(source.failedAttempts)
    ? source.failedAttempts
        .map(finiteTimestamp)
        .filter((timestamp) => timestamp > now - OTP_FAILURE_WINDOW_MS && timestamp <= now)
        .slice(-OTP_MAX_CLIENT_FAILURES)
    : [];
  return {
    lastRequestedAt: finiteTimestamp(source.lastRequestedAt),
    failedAttempts,
    lockedUntil: finiteTimestamp(source.lockedUntil),
  };
}

export function otpRequestGate(state: unknown, now = Date.now()) {
  const normalized = normalizeOtpSecurityState(state, now);
  const waitMs = normalized.lastRequestedAt ? normalized.lastRequestedAt + OTP_REQUEST_COOLDOWN_SECONDS * 1000 - now : 0;
  return { allowed: waitMs <= 0, retryAfterSeconds: Math.max(0, Math.ceil(waitMs / 1000)) };
}

export function otpVerificationGate(state: unknown, now = Date.now()) {
  const normalized = normalizeOtpSecurityState(state, now);
  const lockedUntil =
    normalized.lockedUntil > now
      ? normalized.lockedUntil
      : normalized.failedAttempts.length >= OTP_MAX_CLIENT_FAILURES
        ? now + OTP_CLIENT_LOCK_MS
        : 0;
  return {
    allowed: lockedUntil <= now,
    retryAfterSeconds: Math.max(0, Math.ceil((lockedUntil - now) / 1000)),
    attemptsRemaining: Math.max(0, OTP_MAX_CLIENT_FAILURES - normalized.failedAttempts.length),
  };
}

export function markOtpRequested(state: unknown, now = Date.now()): OtpSecurityState {
  return { ...normalizeOtpSecurityState(state, now), lastRequestedAt: now };
}

export function markOtpFailure(state: unknown, now = Date.now()): OtpSecurityState {
  const normalized = normalizeOtpSecurityState(state, now);
  const failedAttempts = [...normalized.failedAttempts, now].slice(-OTP_MAX_CLIENT_FAILURES);
  return {
    ...normalized,
    failedAttempts,
    lockedUntil: failedAttempts.length >= OTP_MAX_CLIENT_FAILURES ? now + OTP_CLIENT_LOCK_MS : normalized.lockedUntil,
  };
}

export function markOtpSuccess(state: unknown, now = Date.now()): OtpSecurityState {
  return { ...normalizeOtpSecurityState(state, now), failedAttempts: [], lockedUntil: 0 };
}

export function lockedMessage(seconds: number): string {
  return `Too many unsuccessful verification attempts. Try again in ${seconds} seconds.`;
}

export function requestWaitMessage(seconds: number): string {
  return `Please wait ${seconds} seconds before requesting another code.`;
}

export async function otpStorageKey(email: string): Promise<string> {
  const normalizedEmail = String(email ?? "").trim().toLowerCase();
  if (!normalizedEmail) return "";
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, normalizedEmail);
  return `${OTP_STORAGE_PREFIX}${hash}`;
}

export async function readOtpSecurityState(email: string, now = Date.now()): Promise<OtpSecurityState> {
  try {
    const key = await otpStorageKey(email);
    if (!key) return emptyOtpSecurityState();
    return normalizeOtpSecurityState(JSON.parse((await deviceStore.get(key)) || "null"), now);
  } catch {
    return emptyOtpSecurityState();
  }
}

export async function writeOtpSecurityState(email: string, state: OtpSecurityState): Promise<boolean> {
  try {
    const key = await otpStorageKey(email);
    if (!key) return false;
    await deviceStore.set(key, JSON.stringify(normalizeOtpSecurityState(state)));
    return true;
  } catch {
    return false;
  }
}
