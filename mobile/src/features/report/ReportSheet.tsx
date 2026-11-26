import { useState } from "react";
import { Keyboard } from "react-native";

import { errorMessage } from "@/api/errors";
import { submitUserReport } from "@/api/talent";
import { Notice, SelectField } from "@/features/client/components/fields";
import { REPORT_CATEGORIES, REPORT_COPY, REPORT_DETAILS_MAX, validateReport } from "@/features/client/report";
import { Button, Sheet, Text, TextField } from "@/ui";

/**
 * "Report" for safety concerns (shared/report-dialog.js): a freelancer
 * profile, a job, or the client behind a job. Writes submit_user_report; the
 * reporter is told the outcome in notifications.
 */
export type ReportSubject = { id: string; label: string; type: "freelancer" | "job" | "job_client" };

export function ReportSheet({ subject, onClose }: { subject: ReportSubject | null; onClose: () => void }) {
  return subject ? <ReportForm key={subject.id} subject={subject} onClose={onClose} /> : null;
}

function ReportForm({ subject, onClose }: { subject: ReportSubject; onClose: () => void }) {
  const [category, setCategory] = useState("");
  const [details, setDetails] = useState("");
  const [evidence, setEvidence] = useState("");
  const [status, setStatus] = useState<{ tone: "error" | "info"; message: string } | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function send() {
    // Close the keyboard so the outcome (sent, duplicate, validation) is visible in the sheet.
    Keyboard.dismiss();
    const problem = validateReport({ category, details, evidenceUrl: evidence });
    if (problem) return setStatus({ tone: "error", message: problem });
    setBusy(true);
    setStatus({ tone: "info", message: REPORT_COPY.sending });
    try {
      await submitUserReport({ subjectType: subject.type, subjectId: subject.id, category, details, evidenceUrl: evidence });
      setSent(true);
      setStatus(null);
    } catch (cause) {
      setStatus({ tone: "error", message: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible
      title={REPORT_COPY.title(subject.label)}
      onClose={onClose}
      footer={sent ? <Button title="Close" onPress={onClose} /> : <Button title={REPORT_COPY.submit} variant="danger" loading={busy} onPress={() => void send()} />}
    >
      {sent ? (
        <Notice tone="success" message={REPORT_COPY.done} />
      ) : (
        <>
          <Text tone="secondary">{REPORT_COPY.intro}</Text>
          <SelectField
            label={REPORT_COPY.categoryLabel}
            value={category}
            onChange={setCategory}
            placeholder={REPORT_COPY.categoryPlaceholder}
            options={REPORT_CATEGORIES.map(([value, label]) => ({ value, label }))}
          />
          <TextField
            label={REPORT_COPY.detailsLabel}
            value={details}
            onChangeText={setDetails}
            multiline
            maxLength={REPORT_DETAILS_MAX}
            placeholder={REPORT_COPY.detailsPlaceholder}
            hint={`${details.trim().length} / ${REPORT_DETAILS_MAX}`}
          />
          <TextField label={REPORT_COPY.evidenceLabel} value={evidence} onChangeText={setEvidence} keyboardType="url" autoCapitalize="none" maxLength={500} placeholder="https://…" />
          {status ? <Notice tone={status.tone} message={status.message} /> : null}
        </>
      )}
    </Sheet>
  );
}
