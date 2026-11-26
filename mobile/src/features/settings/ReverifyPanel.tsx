import { useEffect, useState } from "react";
import { View } from "react-native";

import { errorMessage } from "@/api/errors";
import { reverifyWithCode, reverifyWithPassword, sendSignInCode } from "@/api/settings";
import { Button, Sheet, Text, TextField } from "@/ui";

import { StatusNote } from "./components";

/**
 * "Confirm it’s you" (web: reverifyMarkup / openReverify, N-7). Deactivation
 * and deletion requests need a recent sign-in; the member re-verifies with
 * their password or an emailed sign-in code and stays signed in. Shown as a
 * bottom sheet so it (and its message) is always on screen, wherever the
 * member had scrolled to.
 */
export function ReverifyPanel({
  visible,
  message,
  requestType,
  email,
  onVerified,
  onCancel,
  onStatus,
}: {
  visible: boolean;
  /** The latest message for this step ("Confirm it’s you…", code sent, wrong password…). */
  message: { message: string; tone: "info" | "success" | "error" } | null;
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

  // Closing the sheet forgets anything typed in it.
  function cancel() {
    setPassword("");
    setCode("");
    setCodeSent(false);
    onCancel();
  }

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
    <Sheet visible={visible} title="Confirm it’s you" kicker="Account security" onClose={() => (busy ? undefined : cancel())}>
      {message ? <StatusNote message={message.message} tone={message.tone} /> : null}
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
      <Button title="Cancel" variant="ghost" disabled={Boolean(busy)} onPress={cancel} />
    </Sheet>
  );
}
