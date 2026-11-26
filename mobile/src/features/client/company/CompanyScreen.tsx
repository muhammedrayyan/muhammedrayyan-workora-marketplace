import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { companyKeys, loadCompanyContext, saveCompanyProfile, type CompanyContext, type LogoFile } from "@/api/company";
import { errorMessage } from "@/api/errors";
import { Notice, SelectField } from "@/features/client/components/fields";
import { ANCHOR, clientRoutes } from "@/features/client/navigation";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { Avatar, Button, Card, ErrorState, LoadingState, Screen, Text, TextField, useToast } from "@/ui";
import { friendlyFileName } from "@/lib/files";

import { COMPANY_COPY, COMPANY_ROLE_LABELS, COMPANY_SIZE_LABELS, COMPANY_VERIFICATION_LABELS, companyLogoProblem } from "./companyRules";

type Form = { name: string; industry: string; company_size: string; country_code: string; website: string; description: string };

/** Company profile (web account-pages companyPage) with logo upload. Owner/admin can edit. */
export function CompanyScreen() {
  const { userId } = useWorkspace();
  const context = useQuery({ queryKey: companyKeys.profile(userId), queryFn: () => loadCompanyContext(userId) });

  if (context.error)
    return (
      <Shell>
        <ErrorState message={COMPANY_COPY.loadFailed} onRetry={() => void context.refetch()} />
      </Shell>
    );
  if (!context.data)
    return (
      <Shell>
        <LoadingState label="Loading company information…" />
      </Shell>
    );

  return <CompanyForm key={context.data.company?.id ?? "new"} data={context.data} userId={userId} refetch={() => context.refetch()} refreshing={context.isRefetching} />;
}

function CompanyForm({ data, userId, refetch, refreshing }: { data: CompanyContext; userId: string; refetch: () => Promise<unknown>; refreshing: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const company = data.company;
  const [form, setForm] = useState<Form>(() => ({
    name: company?.name || "",
    industry: company?.industry || "",
    company_size: company?.company_size || "",
    country_code: company?.country_code || "",
    website: company?.website || "",
    description: company?.description || "",
  }));
  const [logo, setLogo] = useState<LogoFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const context = { data, refetch, isRefetching: refreshing };
  const role = data.membership?.role ?? (company?.owner_user_id === userId ? "owner" : null);
  const canManage = !company || role === "owner" || role === "admin";

  async function pickLogo() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.9 });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const mimeType = asset.mimeType || "image/jpeg";
    const extension = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
    const file: LogoFile = { uri: asset.uri, name: friendlyFileName(asset.fileName, mimeType), mimeType, size: asset.fileSize ?? 0 };
    if (!/\.(jpe?g|png|webp)$/i.test(file.name)) file.name = `logo.${extension}`;
    const problem = companyLogoProblem(file);
    if (problem) return setAlert({ tone: "error", message: problem });
    setLogo(file);
  }

  async function save() {
    if (form.name.trim().length < 2) return setAlert({ tone: "error", message: COMPANY_COPY.saveFailed });
    setSaving(true);
    setAlert(null);
    try {
      await saveCompanyProfile({
        userId,
        existing: company,
        logo,
        input: {
          name: form.name.trim(),
          industry: form.industry.trim(),
          company_size: form.company_size || null,
          country_code: form.country_code.trim().toUpperCase() || null,
          website: form.website.trim() || null,
          description: form.description.trim(),
        },
      });
      setLogo(null);
      await context.refetch();
      void queryClient.invalidateQueries({ queryKey: ["company", userId] });
      setAlert({ tone: "success", message: COMPANY_COPY.saved });
      toast.show(COMPANY_COPY.saved);
    } catch (error) {
      setAlert({ tone: "error", message: errorMessage(error, COMPANY_COPY.saveFailed) });
    } finally {
      setSaving(false);
    }
  }

  const set = (key: keyof Form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  return (
    <>
      <Stack.Screen options={{ title: "Company profile" }} />
      <Screen edges={["left", "right", "bottom"]} keyboard refreshing={context.isRefetching} onRefresh={() => void context.refetch()}>
        <Card>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <Avatar name={company?.name || form.name || "Company"} uri={logo?.uri ?? context.data.logoUrl} size={72} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="kicker" tone="accent">
                Company workspace
              </Text>
              <Text variant="title">{company?.name || "Set up your company"}</Text>
            </View>
          </View>
          <Text variant="small" tone="secondary">
            {COMPANY_COPY.introBody}
          </Text>
          <Text variant="small" tone="muted">
            {company
              ? `Verification: ${COMPANY_VERIFICATION_LABELS[company.verification_status ?? "unverified"] || COMPANY_VERIFICATION_LABELS.unverified} · Your role: ${COMPANY_ROLE_LABELS[role ?? ""] || "Member"}`
              : COMPANY_COPY.noCompany}
          </Text>
        </Card>
        {alert ? <Notice tone={alert.tone} message={alert.message} onDismiss={() => setAlert(null)} /> : null}
        {canManage ? null : <Notice tone="info" message={COMPANY_COPY.readOnly} />}

        <Card>
          <TextField label="Company name" value={form.name} onChangeText={set("name")} maxLength={160} editable={canManage} />
          <TextField label="Industry" value={form.industry} onChangeText={set("industry")} maxLength={120} editable={canManage} />
          <SelectField
            label="Company size"
            value={form.company_size}
            onChange={set("company_size")}
            disabled={!canManage}
            options={[{ value: "", label: "Not specified" }, ...COMPANY_SIZE_LABELS.map(([value, label]) => ({ value, label }))]}
          />
          <TextField label="Country code" value={form.country_code} onChangeText={(value) => set("country_code")(value.toUpperCase())} maxLength={2} autoCapitalize="characters" placeholder="AU" editable={canManage} />
          <TextField label="Website (optional)" value={form.website} onChangeText={set("website")} keyboardType="url" autoCapitalize="none" placeholder="https://example.com" editable={canManage} />
          <TextField label="Description" value={form.description} onChangeText={set("description")} multiline maxLength={2000} editable={canManage} />
          {canManage ? (
            <>
              <Button title={logo ? `Logo: ${logo.name}` : "Choose company logo"} icon="upload" variant="outline" onPress={() => void pickLogo()} />
              <Text variant="small" tone="muted">
                JPG, PNG or WebP; 5 MB
              </Text>
              <Button title={company ? "Save company profile" : "Create company profile"} loading={saving} loadingTitle={company ? "Saving company profile…" : "Creating company profile…"} onPress={() => void save()} />
            </>
          ) : null}
        </Card>
        <Button title="Manage team members" icon="talent" variant="outline" onPress={() => router.push(clientRoutes.team, ANCHOR)} />
      </Screen>
    </>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Stack.Screen options={{ title: "Company profile" }} />
      <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
        {children}
      </Screen>
    </>
  );
}
