import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { agreementKeys, listOfferTemplates, previewOfferAgreement } from "@/api/agreements";
import { errorMessage } from "@/api/errors";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Button, SelectField, Text, TextField } from "@/ui";

import { AgreementText } from "./AgreementText";
import {
  AGREEMENT_DISCLAIMER,
  MERGE_FIELD_OPTIONS,
  NO_AGREEMENT,
  editedBodyFor,
  initialTemplateChoice,
  insertAtSelection,
  offerAgreementSelection,
  offerTemplateOptions,
  templateNote,
  unknownFieldsText,
  unknownMergeFields,
  type OfferTemplate,
} from "./agreementRules";

export type OfferAgreementState = {
  /** True until the templates have loaded (or failed). */
  loading: boolean;
  /** { templateId, body } for send_proposal_offer; throws a plain message when the edited text cannot be sent. */
  selection: () => { templateId: string | null; body: string | null };
};

/**
 * The written-agreement part of the client's offer sheet (website
 * mountOfferAgreementPicker): template picker with the default preselected,
 * a filled-in preview and an optional edit for this offer only.
 */
export function useOfferAgreement(proposalId: string) {
  const list = useQuery({ queryKey: agreementKeys.offerTemplates(proposalId), queryFn: () => listOfferTemplates(proposalId), staleTime: 0 });
  const [choice, setChoice] = useState<string | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const templates = list.data?.templates ?? [];
  const current = choice ?? (list.data ? initialTemplateChoice(list.data) : NO_AGREEMENT);
  const template: OfferTemplate | null = templates.find((item) => item.id === current) ?? null;
  const state: OfferAgreementState = {
    loading: list.isPending,
    // A failed load sends the offer on platform terms only, as on the website.
    selection: () => offerAgreementSelection(list.isError ? null : template, edited),
  };
  return { list, current, template, edited, setEdited, choose: (value: string) => (setChoice(value), setEdited(null)), state };
}

export function OfferAgreementPicker({
  proposalId,
  agreement,
  offer,
}: {
  proposalId: string;
  agreement: ReturnType<typeof useOfferAgreement>;
  /** Current offer values, for the filled preview. */
  offer: { rateMinor: number | null; budgetMinor: number | null; duration: string };
}) {
  const { colors, radius } = useTheme();
  const { list, current, template, edited, setEdited, choose } = agreement;
  const [previewOpen, setPreviewOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [preview, setPreview] = useState<{ key: string; body: string | null; error: string | null } | null>(null);

  const text = edited ?? template?.body ?? "";
  const unknown = edited === null ? [] : unknownMergeFields(edited);
  const { rateMinor, budgetMinor, duration } = offer;
  const templateId = template?.id ?? null;
  const previewKey = previewOpen && templateId ? JSON.stringify([templateId, edited, rateMinor, budgetMinor, duration]) : null;

  // Refresh the filled preview while it is open (debounced like the website).
  useEffect(() => {
    if (!previewKey || !templateId) return;
    let live = true;
    const timer = setTimeout(() => {
      previewOfferAgreement({ proposalId, templateId, body: edited, rateMinor, budgetMinor, duration })
        .then((body) => live && setPreview({ key: previewKey, body, error: null }))
        .catch((cause) => live && setPreview({ key: previewKey, body: null, error: errorMessage(cause, "The preview could not be prepared.") }));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [previewKey, templateId, edited, proposalId, rateMinor, budgetMinor, duration]);
  const previewCurrent = preview !== null && preview.key === previewKey;

  const box = { gap: 10, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12, backgroundColor: colors.panel } as const;

  if (list.isPending) {
    return (
      <View style={box}>
        <Text variant="label" tone="secondary">
          Written agreement
        </Text>
        <Text tone="muted">Loading agreement templates…</Text>
      </View>
    );
  }
  if (list.isError || !list.data) {
    return (
      <View style={box} accessibilityRole="alert">
        <Text variant="label" tone="secondary">
          Written agreement
        </Text>
        <Text tone="secondary">Agreement templates could not be loaded. The offer will use the platform terms only.</Text>
        <Button title="Try again" icon="refresh" variant="ghost" size="sm" fullWidth={false} onPress={() => void list.refetch()} />
      </View>
    );
  }

  return (
    <View style={box}>
      <SelectField
        label="Written agreement"
        value={current}
        options={offerTemplateOptions(list.data)}
        onChange={(value) => {
          choose(value);
          setSelection(null);
        }}
        hint={templateNote(template, edited !== null)}
      />
      {template ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            title={previewOpen ? "Hide the preview" : "Preview the filled agreement"}
            icon="eye"
            variant="outline"
            size="sm"
            fullWidth={false}
            accessibilityState={{ expanded: previewOpen }}
            onPress={() => setPreviewOpen((open) => !open)}
          />
          <Button
            title={editOpen ? "Close the editor" : "Edit for this offer"}
            icon="edit"
            variant="outline"
            size="sm"
            fullWidth={false}
            accessibilityState={{ expanded: editOpen }}
            onPress={() => setEditOpen((open) => !open)}
          />
        </View>
      ) : null}

      {template && editOpen ? (
        <View style={{ gap: 8 }}>
          <SelectField
            label="Insert a field"
            value=""
            placeholder="Choose a field to insert…"
            options={MERGE_FIELD_OPTIONS}
            onChange={(key) => {
              const next = insertAtSelection(text, `{{${key}}}`, selection);
              setEdited(editedBodyFor(next.text, template));
              setSelection({ start: next.caret, end: next.caret });
            }}
          />
          <TextField
            label="Agreement text for this offer only"
            value={text}
            multiline
            autoCorrect
            onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
            onChangeText={(value) => setEdited(editedBodyFor(value, template))}
            style={{ minHeight: 220 }}
            error={unknown.length ? `Unknown merge fields: ${unknownFieldsText(unknown)}. Use “Insert a field” to add one.` : null}
            hint="Changes here apply to this offer only. Your saved template stays as it is."
          />
          {edited !== null ? (
            <Button
              title="Undo my edits"
              variant="ghost"
              size="sm"
              fullWidth={false}
              onPress={() => {
                setEdited(null);
                setSelection(null);
              }}
            />
          ) : null}
        </View>
      ) : null}

      {template && previewOpen ? (
        <View style={{ gap: 6 }} accessibilityLiveRegion="polite">
          <Text variant="label" tone="secondary">
            Preview for this offer
          </Text>
          {previewCurrent && preview.error ? (
            <Text tone="danger">{preview.error}</Text>
          ) : preview?.body ? (
            <>
              {!previewCurrent ? <Text tone="muted">Updating the preview…</Text> : null}
              <AgreementText body={preview.body} />
            </>
          ) : (
            <Text tone="muted">Preparing preview…</Text>
          )}
          <Text variant="small" tone="muted">
            Freelancer details are filled in from their legal details when they accept.
          </Text>
        </View>
      ) : null}

      <Text variant="small" tone="muted">
        {AGREEMENT_DISCLAIMER}
      </Text>
      {list.data.can_edit_templates ? (
        <Button title="Manage templates on the website" icon="external" variant="ghost" size="sm" fullWidth={false} onPress={() => void openWebsite("/app/settings/contracts")} />
      ) : null}
    </View>
  );
}
