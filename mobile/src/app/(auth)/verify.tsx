import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, TextInput, View, type TextInputInstance } from "react-native";

import {
  OTP_LENGTH,
  OTP_REQUEST_MESSAGE,
  classifyAuthError,
  cooldownRemaining,
  maskEmail,
  normalizeOtp,
  requestEmailOtp,
  splitOtp,
  verifyEmailOtp,
  type AuthIssue,
} from "@/features/auth/flow";
import {
  emptyOtpSecurityState,
  lockedMessage,
  markOtpFailure,
  markOtpRequested,
  markOtpSuccess,
  otpRequestGate,
  otpVerificationGate,
  readOtpSecurityState,
  writeOtpSecurityState,
  type OtpSecurityState,
} from "@/features/auth/otpSecurity";
import { supabase } from "@/lib/supabase";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Screen, Text, useToast } from "@/ui";

/**
 * 6-digit code entry (web: the "verify" auth step). A single hidden input
 * drives six visual boxes, so iOS one-time-code autofill, Android SMS/email
 * autofill and pasting all deliver the whole code at once; a full code
 * submits automatically, exactly like the website.
 */
export default function Verify() {
  const { email = "" } = useLocalSearchParams<{ email?: string }>();
  const router = useRouter();
  const toast = useToast();
  const { colors, radius, fonts } = useTheme();
  const inputRef = useRef<TextInputInstance>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<AuthIssue | null>(null);
  const [notice, setNotice] = useState(OTP_REQUEST_MESSAGE);
  const [security, setSecurity] = useState<OtpSecurityState>(emptyOtpSecurityState());
  const [now, setNow] = useState(() => Date.now());
  const submitting = useRef(false);
  const lastAutoSubmitted = useRef("");

  useEffect(() => {
    void readOtpSecurityState(email).then(setSecurity);
  }, [email]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const persist = useCallback(
    async (next: OtpSecurityState) => {
      setSecurity(next);
      await writeOtpSecurityState(email, next);
    },
    [email],
  );

  const verify = useCallback(
    async (value: string) => {
      const token = normalizeOtp(value);
      if (submitting.current || verified) return;
      submitting.current = true;
      lastAutoSubmitted.current = token;
      setError(null);
      setBusy(true);
      try {
        const current = await readOtpSecurityState(email);
        const gate = otpVerificationGate(current);
        if (!gate.allowed) {
          lastAutoSubmitted.current = "";
          setError({ kind: "verification_locked", message: lockedMessage(gate.retryAfterSeconds) });
          return;
        }
        const result = await verifyEmailOtp(supabase.auth, { email, code: token });
        if (!result.ok) {
          const failed = markOtpFailure(current);
          await persist(failed);
          const next = otpVerificationGate(failed);
          lastAutoSubmitted.current = "";
          setError(next.allowed ? result.error : { kind: "verification_locked", message: lockedMessage(next.retryAfterSeconds) });
          return;
        }
        await persist(markOtpSuccess(current));
        setVerified(true);
        setNotice("Email verified. Finishing your account…");
        toast.show("Email verified");
        // The session is stored; the root layout's gate opens the right screen.
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    },
    [email, persist, toast, verified],
  );

  function onChange(text: string) {
    const next = normalizeOtp(text);
    setCode(next);
    setError(null);
    if (next.length === OTP_LENGTH && lastAutoSubmitted.current !== next) void verify(next);
  }

  async function pasteCode() {
    const pasted = normalizeOtp(await Clipboard.getStringAsync());
    if (!pasted) {
      toast.show("No code found on the clipboard", "info");
      return;
    }
    onChange(pasted);
  }

  async function resend() {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const current = await readOtpSecurityState(email);
      const gate = otpRequestGate(current);
      if (!gate.allowed) return;
      const result = await requestEmailOtp(supabase.auth, { email });
      if (!result.ok) {
        const issue = result.error ?? classifyAuthError(null, "send");
        if (issue.kind === "rate_limit") await persist(markOtpRequested(current));
        setError(issue);
        return;
      }
      await persist(markOtpRequested(current, result.requestedAt));
      setCode("");
      lastAutoSubmitted.current = "";
      setNotice(result.message);
      toast.show(OTP_REQUEST_MESSAGE);
    } finally {
      setBusy(false);
    }
  }

  const resendSeconds = Math.max(cooldownRemaining(security.lastRequestedAt, now), otpRequestGate(security, now).retryAfterSeconds);
  const digits = splitOtp(code);
  const focusIndex = Math.min(code.length, OTP_LENGTH - 1);
  const locked = busy || verified;

  return (
    <Screen keyboard contentStyle={{ justifyContent: "center", gap: 20 }}>
      <Pressable accessibilityRole="button" onPress={() => router.replace({ pathname: "/sign-in", params: { email } })} disabled={busy} hitSlop={8}>
        <Text tone="secondary">← Correct email</Text>
      </Pressable>
      <View style={{ gap: 6 }}>
        <Text variant="kicker" tone="accent">
          Secure email verification
        </Text>
        <Text variant="display" accessibilityRole="header">
          Check your inbox
        </Text>
        <Text tone="secondary">
          Enter the {OTP_LENGTH}-digit code sent to <Text variant="bodyStrong">{maskEmail(email)}</Text>.
        </Text>
      </View>

      <Pressable
        accessibilityLabel="Verification code"
        accessibilityHint={`Enter the ${OTP_LENGTH}-digit code from your email`}
        onPress={() => inputRef.current?.focus()}
        style={styles.boxes}
      >
        {digits.map((digit, index) => {
          const active = !locked && index === focusIndex;
          return (
            <View
              key={index}
              style={[
                styles.box,
                {
                  borderRadius: radius.sm,
                  backgroundColor: colors.panel,
                  borderColor: error ? colors.danger : active ? colors.accent : colors.lineStrong,
                },
              ]}
            >
              <Text style={{ fontFamily: fonts.monoMedium, fontSize: 24, color: colors.text }}>{digit}</Text>
            </View>
          );
        })}
        <TextInput
          ref={inputRef}
          value={code}
          onChangeText={onChange}
          editable={!locked}
          autoFocus
          keyboardType="number-pad"
          inputMode="numeric"
          textContentType="oneTimeCode"
          autoComplete={Platform.OS === "android" ? "sms-otp" : "one-time-code"}
          maxLength={OTP_LENGTH}
          caretHidden
          accessibilityLabel="Verification code"
          // Covers the boxes so taps and long-press "Paste" land on the real input.
          style={[StyleSheet.absoluteFill, styles.hiddenInput]}
        />
      </Pressable>

      {notice ? (
        <Text tone={verified ? "success" : "secondary"} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
      {error ? (
        <Text tone="danger" accessibilityRole="alert" testID={`auth-error-${error.kind}`}>
          {error.message}
        </Text>
      ) : null}

      <Button
        title={verified ? "Email verified" : "Verify email"}
        loadingTitle="Verifying…"
        loading={busy && !verified}
        disabled={locked || code.length !== OTP_LENGTH}
        onPress={() => void verify(code)}
      />
      <Button title="Paste code" variant="outline" disabled={locked} onPress={() => void pasteCode()} />
      <View style={styles.resend}>
        <Text tone="muted">Didn’t receive it?</Text>
        <Pressable accessibilityRole="button" disabled={locked || resendSeconds > 0} onPress={() => void resend()} hitSlop={8}>
          <Text tone={locked || resendSeconds > 0 ? "muted" : "accent"} variant="bodyStrong">
            {resendSeconds > 0 ? `Resend in 0:${String(resendSeconds).padStart(2, "0")}` : "Resend code"}
          </Text>
        </Pressable>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  boxes: { flexDirection: "row", gap: 8, justifyContent: "space-between" },
  box: { flex: 1, aspectRatio: 0.82, maxWidth: 56, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  hiddenInput: { opacity: 0.011, color: "transparent", fontSize: 1 },
  resend: { flexDirection: "row", justifyContent: "center", gap: 8 },
});
