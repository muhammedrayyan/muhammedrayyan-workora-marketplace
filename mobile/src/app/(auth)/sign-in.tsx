import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, View, type TextInputInstance } from "react-native";

import {
  OTP_REQUEST_MESSAGE,
  classifyAuthError,
  requestEmailOtp,
  signInWithEmailPassword,
  type AuthIssue,
} from "@/features/auth/flow";
import { markOtpRequested, otpRequestGate, readOtpSecurityState, requestWaitMessage, writeOtpSecurityState } from "@/features/auth/otpSecurity";
import { supabase } from "@/lib/supabase";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, Screen, Text, TextField, Wordmark, useToast } from "@/ui";

type Mode = "email" | "password";

/**
 * "Continue with email" — one entry for new and existing members (web: the
 * auth modal's email and password steps in public/goworkora/main.js).
 */
export default function SignIn() {
  const params = useLocalSearchParams<{ email?: string; mode?: Mode }>();
  const router = useRouter();
  const toast = useToast();
  const { colors } = useTheme();
  const [mode, setMode] = useState<Mode>(params.mode === "password" ? "password" : "email");
  const [email, setEmail] = useState(params.email ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthIssue | null>(null);
  const [notice, setNotice] = useState("");
  const passwordRef = useRef<TextInputInstance>(null);

  function switchMode(next: Mode) {
    setError(null);
    setNotice("");
    setMode(next);
  }

  async function sendCode() {
    if (busy) return;
    setError(null);
    setNotice("");
    setBusy(true);
    try {
      const security = await readOtpSecurityState(email);
      const gate = otpRequestGate(security);
      if (!gate.allowed) {
        setNotice(OTP_REQUEST_MESSAGE);
        setError({ kind: "rate_limit", message: requestWaitMessage(gate.retryAfterSeconds) });
        return;
      }
      const result = await requestEmailOtp(supabase.auth, { email });
      if (!result.ok) {
        const issue = result.error ?? classifyAuthError(null, "send");
        if (issue.kind === "rate_limit") {
          await writeOtpSecurityState(email, markOtpRequested(security));
          setNotice(OTP_REQUEST_MESSAGE);
        }
        setError(issue);
        return;
      }
      await writeOtpSecurityState(result.email, markOtpRequested(security, result.requestedAt));
      toast.show(OTP_REQUEST_MESSAGE);
      router.push({ pathname: "/verify", params: { email: result.email } });
    } finally {
      setBusy(false);
    }
  }

  async function signInWithPassword() {
    if (busy) return;
    setError(null);
    setNotice("");
    setBusy(true);
    const result = await signInWithEmailPassword(supabase.auth, { email, password });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setPassword("");
    // The gate in the root layout takes over once the session is stored.
    toast.show("Signed in. Opening your account…");
  }

  return (
    <Screen keyboard contentStyle={{ justifyContent: "center", gap: 20 }}>
      <Wordmark width={170} />
      {mode === "email" ? (
        <View style={{ gap: 16 }}>
          <View style={{ gap: 6 }}>
            <Text variant="kicker" tone="accent">
              Welcome to GoWorkora
            </Text>
            <Text variant="display" accessibilityRole="header">
              Continue with email
            </Text>
            <Text tone="secondary">Log in or create an account with the same step. We’ll email you a 6-digit code. No password needed.</Text>
          </View>
          <TextField
            label="Email address"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={() => void sendCode()}
            editable={!busy}
          />
          <Feedback notice={notice} error={error} />
          <Button title="Continue with email" loadingTitle="Sending code…" loading={busy} onPress={() => void sendCode()} />
          <Button title="Have a password? Sign in with it" variant="ghost" disabled={busy} onPress={() => switchMode("password")} />
          <Text variant="small" tone="muted" align="center">
            By continuing, you agree to GoWorkora’s{" "}
            <Text variant="small" tone="accent" onPress={() => void openWebsite("/terms")} accessibilityRole="link">
              Terms
            </Text>{" "}
            and acknowledge the{" "}
            <Text variant="small" tone="accent" onPress={() => void openWebsite("/privacy")} accessibilityRole="link">
              Privacy Policy
            </Text>
            .
          </Text>
        </View>
      ) : (
        <View style={{ gap: 16 }}>
          <Pressable accessibilityRole="button" onPress={() => switchMode("email")} disabled={busy} hitSlop={8}>
            <Text tone="secondary">← Use an emailed code instead</Text>
          </Pressable>
          <View style={{ gap: 6 }}>
            <Text variant="kicker" tone="accent">
              Welcome back
            </Text>
            <Text variant="display" accessibilityRole="header">
              Sign in with your password
            </Text>
            <Text tone="secondary">
              Passwords work once you’ve set one in Security settings. New here? Use an emailed code to create your account.
            </Text>
          </View>
          <TextField
            label="Email address"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
            editable={!busy}
          />
          <TextField
            ref={passwordRef}
            label="Password"
            value={password}
            onChangeText={setPassword}
            secure
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={() => void signInWithPassword()}
            editable={!busy}
          />
          <Feedback notice={notice} error={error} />
          <Button title="Sign in" loadingTitle="Signing in…" loading={busy} onPress={() => void signInWithPassword()} />
          <Text variant="small" tone="muted">
            Forgot it? Sign in with an emailed code, then set a new password in Security settings.
          </Text>
        </View>
      )}
      <View style={{ height: 1, backgroundColor: colors.line }} />
    </Screen>
  );
}

function Feedback({ notice, error }: { notice: string; error: AuthIssue | null }) {
  return (
    <>
      {notice ? (
        <Text tone="secondary" accessibilityRole="text" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
      {error ? (
        <Text tone="danger" accessibilityRole="alert" testID={`auth-error-${error.kind}`}>
          {error.message}
        </Text>
      ) : null}
    </>
  );
}
