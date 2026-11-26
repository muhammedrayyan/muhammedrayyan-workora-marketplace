import { Stack } from "expo-router";
import { useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";

import { errorMessage } from "@/api/errors";
import { sendSignInCode, signOutOtherDevices } from "@/api/settings";
import { useAuth } from "@/features/auth/AuthProvider";
import { PASSWORD_MIN_LENGTH, requestReauthenticationCode, setAccountPassword } from "@/features/auth/flow";
import { useSignOut } from "@/features/auth/useSignOut";
import { DetailRows, Panel, StatusNote } from "@/features/settings/components";
import { supabase } from "@/lib/supabase";
import { openWebsite } from "@/lib/website";
import { Button, Screen, Text, TextField, useConfirm, useToast } from "@/ui";

type Status = { message: string; tone: "info" | "success" | "error" };

/** Email, sessions and the optional password (web: securityPage). */
export default function SecuritySettings() {
  const { user } = useAuth();
  const { signOut, signingOut } = useSignOut();
  const confirm = useConfirm();
  const toast = useToast();
  const email = user?.email ?? "";
  const [status, setStatus] = useState<Status | null>(null);
  // Shown inside the password panel, next to the fields it is about (the screen may be scrolled down).
  const [passwordStatus, setPasswordStatus] = useState<Status | null>(null);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [nonce, setNonce] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const codeInput = useRef<TextInputInstance>(null);

  async function sendAccessCode() {
    setSendingCode(true);
    setStatus({ message: "Sending a sign-in code…", tone: "info" });
    try {
      await sendSignInCode(email);
      setStatus({ message: `A new sign-in code is on its way to ${email || "your email address"}.`, tone: "success" });
    } catch (cause) {
      setStatus({ message: errorMessage(cause), tone: "error" });
    } finally {
      setSendingCode(false);
    }
  }

  async function savePassword() {
    setSaving(true);
    setPasswordStatus({ message: "Saving your password…", tone: "info" });
    const result = await setAccountPassword(supabase.auth, { password, confirm: repeat, email, nonce: codeRequested ? nonce : "" });
    if (!result.ok && result.error.kind === "reauthentication_needed") {
      const sent = await requestReauthenticationCode(supabase.auth);
      setSaving(false);
      if (!sent.ok) {
        setPasswordStatus({ message: sent.error.message, tone: "error" });
        return;
      }
      setCodeRequested(true);
      setPasswordStatus({ message: `For your security, enter the 6-digit code we just emailed to ${email || "you"}, then save again.`, tone: "info" });
      setTimeout(() => codeInput.current?.focus(), 50);
      return;
    }
    if (!result.ok) {
      setSaving(false);
      if (result.error.kind === "invalid_code") {
        setCodeRequested(false);
        setNonce("");
      }
      setPasswordStatus({ message: result.error.message, tone: "error" });
      return;
    }
    const message = "Password saved. You can now sign in with your email and this password, or keep using emailed codes.";
    setPassword("");
    setRepeat("");
    setNonce("");
    setCodeRequested(false);
    // A new password should lock out anyone holding an older session.
    await supabase.auth.signOut({ scope: "others" });
    setSaving(false);
    setPasswordStatus({ message, tone: "success" });
    toast.show("Password saved");
  }

  async function signOutOthers() {
    const ok = await confirm({
      title: "Sign out of other devices?",
      message: "This ends every other GoWorkora session for this account, on other phones and browsers. You stay signed in on this phone.",
      confirmLabel: "Sign out other devices",
      destructive: true,
    });
    if (!ok) return;
    setSigningOutOthers(true);
    try {
      await signOutOtherDevices();
      setStatus({ message: "You have been signed out of your other devices.", tone: "success" });
      toast.show("Signed out of other devices");
    } catch (cause) {
      setStatus({ message: errorMessage(cause), tone: "error" });
    } finally {
      setSigningOutOthers(false);
    }
  }

  return (
    <Screen edges={["left", "right", "bottom"]} keyboard>
      <Stack.Screen options={{ title: "Security settings" }} />
      {status ? <StatusNote message={status.message} tone={status.tone} /> : null}
      <Panel kicker="Account protection" title="Email and session">
        <DetailRows
          rows={[
            ["Email", email || "Unavailable"],
            ["Email verified", user?.email_confirmed_at ? "Yes" : "No"],
            ["Current session", "Active on this phone"],
          ]}
        />
        <View style={{ gap: 8 }}>
          <Button title="Send a new sign-in code" variant="outline" loading={sendingCode} onPress={() => void sendAccessCode()} />
          <Button title="Sign out of other devices" variant="outline" loading={signingOutOthers} onPress={() => void signOutOthers()} />
          <Button title="Sign out of this device" variant="ghost" loading={signingOut} onPress={() => void signOut("local")} />
          <Button title="Sign out of all devices" variant="danger" onPress={() => void signOut("global")} />
        </View>
        <Text variant="small" tone="muted">
          Signing out of all devices ends every active session for this account, including other browsers and phones.
        </Text>
      </Panel>

      <Panel kicker="Optional" title="Password">
        <Text tone="secondary">
          You can always sign in with an emailed code. Add a password if you’d rather type one. Use at least {PASSWORD_MIN_LENGTH} characters that you don’t use
          on any other site. Saving a password signs you out on your other devices.
        </Text>
        <TextField
          label="New password"
          secure
          value={password}
          onChangeText={setPassword}
          autoComplete="new-password"
          textContentType="newPassword"
          autoCapitalize="none"
          maxLength={72}
        />
        <TextField
          label="Repeat new password"
          secure
          value={repeat}
          onChangeText={setRepeat}
          autoComplete="new-password"
          textContentType="newPassword"
          autoCapitalize="none"
          maxLength={72}
        />
        {codeRequested ? (
          <TextField
            ref={codeInput}
            label="Code from your email"
            value={nonce}
            onChangeText={(value) => setNonce(value.replace(/\D/g, "").slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
          />
        ) : null}
        {passwordStatus ? <StatusNote message={passwordStatus.message} tone={passwordStatus.tone} /> : null}
        <Button title="Save password" loadingTitle="Saving…" loading={saving} disabled={!password} onPress={() => void savePassword()} />
      </Panel>

      <Panel title="How your account is protected">
        <Text tone="secondary">
          You sign in with a one-time code sent to your verified email address, or with a password if you’ve set one. Forgot your password? Sign in with an
          emailed code and set a new one here. Authenticator-app verification is currently required for administrator accounts only.
        </Text>
        <Button
          title="Read account security tips"
          variant="ghost"
          icon="external"
          fullWidth={false}
          onPress={() => void openWebsite("/help/account-security")}
        />
      </Panel>
    </Screen>
  );
}
