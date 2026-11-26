import { useEffect, useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { reverifyWithCode, reverifyWithPassword, sendSignInCode } from "@/api/settings";
import { Button, Text, TextField } from "@/ui";

import { Panel } from "./components";

/**
 * "Confirm it’s you" (web: reverifyMarkup / openReverify, N-7). Deactivation
 * and deletion requests need a recent sign-in; the member re-verifies in place
 * with their password or an emailed sign-in code and stays signed in.
 */
export function ReverifyPanel({
  requestType,
  email,
  onVerified,
  onCancel,
  onStatus,
}: {
  requestType: string;
  email: string;
  onVerified: () => Promise<void>;
  onCancel: () => void;
  onStatus: (message: string, tone: "info" | "success" | "error") => void;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [resendLocked, setResendLocked] = useState(false);
  const [busy, setBusy] = useState<"" | "password" | "send" | "code">("");

  useEffect(() => {
    if (!resendLocked) return;
    const timer = setTimeout(() => setResendLocked(false), 60_000);
    return () => clearTimeout(timer);
  }, [resendLocked]);

  async function confirmPassword() {
    setBusy("password");
    try {
      await reverifyWithPassword(email, password);
      setPassword("");
      await onVerified();
    } catch (cause) {
      onStatus(errorMessage(cause), "error");
    } finally {
      setBusy("");
    }
  }

  async function sendCode() {
    setBusy("send");
    try {
      await sendSignInCode(email);
      setCodeSent(true);
      setResendLocked(true);
      onStatus(`We sent a 6-digit code to ${email}.`, "success");
    } catch (cause) {
      onStatus(errorMessage(cause), "error");
    } finally {
      setBusy("");
    }
  }

  async function confirmCode() {
    setBusy("code");
    try {
      await reverifyWithCode(email, code);
      setCode("");
      await onVerified();
    } catch (cause) {
      onStatus(errorMessage(cause), "error");
    } finally {
      setBusy("");
    }
  }

  return (
    <Panel title="Confirm it’s you">
      <Text tone="secondary">For your security, confirm your identity to submit the {requestType} request. You stay signed in.</Text>
      <TextField
        label="Password"
        secure
        value={password}
        onChangeText={setPassword}
        autoComplete="current-password"
        textContentType="password"
        autoCapitalize="none"
        returnKeyType="go"
        onSubmitEditing={() => (password ? void confirmPassword() : undefined)}
      />
      <Button
        title="Confirm with password"
        loading={busy === "password"}
        disabled={!password || Boolean(busy)}
        onPress={() => void confirmPassword()}
      />
      <View style={{ gap: 8 }}>
        <Text variant="small" tone="muted">
          No password?
        </Text>
        <Button
          title="Email me a sign-in code"
          variant="outline"
          loading={busy === "send"}
          disabled={resendLocked || Boolean(busy)}
          onPress={() => void sendCode()}
        />
      </View>
      {codeSent ? (
        <>
          <TextField
            label="6-digit code from your email"
            value={code}
            onChangeText={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
          />
          <Button title="Confirm code" loading={busy === "code"} disabled={code.length !== 6 || Boolean(busy)} onPress={() => void confirmCode()} />
        </>
      ) : null}
      <Button title="Cancel" variant="ghost" disabled={Boolean(busy)} onPress={onCancel} />
    </Panel>
  );
}
