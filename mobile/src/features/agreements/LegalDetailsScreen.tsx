import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useState } from "react";

import {
  agreementKeys,
  loadClientLegalDetails,
  loadFreelancerLegalDetails,
  saveClientLegalDetails,
  saveFreelancerLegalDetails,
  type ClientLegal,
  type FreelancerLegal,
} from "@/api/agreements";
import { errorMessage } from "@/api/errors";
import { useAuth } from "@/features/auth/AuthProvider";
import { ChoiceField, Panel, StatusNote } from "@/features/settings/components";
import { countryChoices } from "@/features/settings/regionChoices";
import { useSeededForm } from "@/features/settings/useSeededForm";
import { usePullRefresh } from "@/lib/usePullRefresh";
import { openWebsite } from "@/lib/website";
import { Button, ErrorState, LoadingState, Screen, Text, TextField, useToast } from "@/ui";
import { formatDate } from "@/utils/format";

import { AGREEMENT_DISCLAIMER, ENTITY_TYPES, LEGAL_MAX_LENGTH, legalDetailsError, legalFieldLabel } from "./agreementRules";

type Status = { message: string; tone: "info" | "success" | "error" } | null;
type Loaded = FreelancerLegal | ClientLegal;

const TITLE = "Legal details";

/**
 * Settings → Legal details (website /app/settings/legal for freelancers and
 * the legal part of /app/settings/contracts for clients). Optional details
 * that fill in the parties in written agreements.
 */
export function LegalDetailsScreen() {
  const { user, profile } = useAuth();
  const userId = user?.id ?? "";
  const role = profile?.role === "client" ? "client" : "freelancer";
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = agreementKeys.legal(userId, role);
  const query = useQuery<Loaded>({
    queryKey: key,
    queryFn: () => (role === "client" ? loadClientLegalDetails() : loadFreelancerLegalDetails()),
    enabled: Boolean(userId),
  });
  const { form, update } = useSeededForm<Loaded, Record<string, string>>(query.data, (data) => ({ ...data.details }));
  const [status, setStatus] = useState<Status>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const pull = usePullRefresh(query.refetch);

  const client = role === "client" ? (query.data as ClientLegal | undefined) : undefined;
  const canEdit = role === "freelancer" || Boolean(client?.canEdit);

  const save = useMutation({
    mutationFn: async (details: Record<string, string>) => {
      if (role === "client") await saveClientLegalDetails(details as ClientLegal["details"]);
      else await saveFreelancerLegalDetails(details as FreelancerLegal["details"]);
    },
    onMutate: () => setStatus({ message: "Saving legal details…", tone: "info" }),
    onSuccess: () => {
      const message = role === "client" ? "Legal details saved. New offers will use them." : "Legal details saved. Agreements you accept from now on will use them.";
      setStatus({ message, tone: "success" });
      toast.show("Legal details saved.");
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (cause) => setStatus({ message: errorMessage(cause, "Legal details could not be saved. Try again."), tone: "error" }),
  });

  if (query.isError && !query.data) {
    return (
      <Screen edges={["left", "right", "bottom"]} contentStyle={{ justifyContent: "center" }}>
        <Stack.Screen options={{ title: TITLE }} />
        <ErrorState title="Legal details unavailable" message={errorMessage(query.error, "Your legal details could not be loaded.")} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }
  if (!form || !query.data) {
    return (
      <Screen edges={["left", "right", "bottom"]} contentStyle={{ justifyContent: "center" }}>
        <Stack.Screen options={{ title: TITLE }} />
        <LoadingState label="Loading your legal details…" />
      </Screen>
    );
  }

  const submit = () => {
    const problem = legalDetailsError(form);
    setFieldError(problem);
    if (problem) {
      setStatus({ message: problem, tone: "error" });
      return;
    }
    save.mutate(form);
  };
  const field = (name: string, extra: { hint?: string; placeholder?: string; multiline?: boolean; email?: boolean; label?: string } = {}) => (
    <TextField
      key={name}
      label={extra.label ?? legalFieldLabel(name)}
      value={form[name] ?? ""}
      onChangeText={(value) => {
        update({ [name]: value });
        if (fieldError) setFieldError(null);
      }}
      editable={canEdit}
      maxLength={LEGAL_MAX_LENGTH[name]}
      hint={extra.hint}
      placeholder={extra.placeholder}
      multiline={extra.multiline}
      autoCapitalize={extra.email ? "none" : "words"}
      autoCorrect={false}
      keyboardType={extra.email ? "email-address" : "default"}
      error={extra.email && fieldError === "Enter a valid email for legal notices." ? fieldError : null}
    />
  );
  const updatedAt = query.data.updatedAt;

  return (
    <Screen edges={["left", "right", "bottom"]} refreshing={pull.refreshing} onRefresh={pull.onRefresh}>
      <Stack.Screen options={{ title: TITLE }} />
      {status ? <StatusNote message={status.message} tone={status.tone} /> : null}
      {role === "freelancer" ? (
        <Panel kicker="Optional" title="Your details for written agreements">
          <Text tone="secondary">
            When a client sends an offer with a written agreement, these details fill in the freelancer part of it. Leave them blank and your display name is
            used. They are never shown on your public profile. A client sees them only in an agreement you accept.
          </Text>
          {field("legal_name", { placeholder: "Your full legal name" })}
          {field("business_name", { label: "Business name (if you trade under one)" })}
          {field("tax_id", { label: "Tax ID", hint: "For example ABN, VAT or EIN." })}
          <ChoiceField label="Country" value={form.country_code ?? ""} choices={countryChoices(form.country_code, "Not specified")} onChange={(country_code) => update({ country_code })} />
          {field("address", { multiline: true })}
          {updatedAt ? (
            <Text variant="small" tone="muted">{`Last updated ${formatDate(updatedAt)}`}</Text>
          ) : null}
          <Button title="Save legal details" loadingTitle="Saving…" loading={save.isPending} onPress={submit} />
        </Panel>
      ) : (
        <Panel kicker="Optional" title={client?.companyName ? `Legal details for ${client.companyName}` : "Your legal details"}>
          <Text tone="secondary">
            Used to fill in the parties, governing law and notices in your agreements. Leave anything blank and GoWorkora uses your company or display name
            instead. A freelancer sees these only inside an agreement you send them, never on a public profile.
          </Text>
          {!canEdit ? <StatusNote message="Only the account owner or a company administrator can change legal details." /> : null}
          {field("legal_name", { label: "Legal entity name", placeholder: "Harbourline Studio Pty Ltd" })}
          <ChoiceField label="Entity type" value={form.entity_type ?? ""} choices={[...ENTITY_TYPES]} disabled={!canEdit} onChange={(entity_type) => update({ entity_type })} />
          {field("registration_number", { hint: "Company or business number." })}
          {field("tax_id", { label: "Tax ID", hint: "For example ABN, VAT or EIN." })}
          {field("registered_address", { multiline: true })}
          <ChoiceField
            label="Country"
            value={form.country_code ?? ""}
            choices={countryChoices(form.country_code, "Not specified")}
            disabled={!canEdit}
            onChange={(country_code) => update({ country_code })}
          />
          {field("region")}
          {field("governing_law", { hint: "Leave blank to use your state and country.", placeholder: "New South Wales, Australia" })}
          {field("signatory_name")}
          {field("signatory_title", { placeholder: "Director" })}
          {field("notices_email", { email: true })}
          {updatedAt ? (
            <Text variant="small" tone="muted">{`Last updated ${formatDate(updatedAt)}${client?.updatedBy ? ` by ${client.updatedBy}` : ""}`}</Text>
          ) : null}
          {canEdit ? <Button title="Save legal details" loadingTitle="Saving…" loading={save.isPending} onPress={submit} /> : null}
        </Panel>
      )}
      {role === "client" ? (
        <Panel title="Agreement templates">
          <Text tone="secondary">
            You choose a template each time you send an offer. Write and manage your own templates on the website.
          </Text>
          <Button title="Manage templates on the website" icon="external" variant="outline" onPress={() => void openWebsite("/app/settings/contracts")} />
        </Panel>
      ) : null}
      <Text variant="small" tone="muted">
        {AGREEMENT_DISCLAIMER}
      </Text>
    </Screen>
  );
}
