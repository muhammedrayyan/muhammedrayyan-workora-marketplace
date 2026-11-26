import { useState } from "react";

import { Sheet } from "@/features/client/components/Sheet";
import { Button, Text, TextField } from "@/ui";

import { REJECT_DIALOG } from "./jobRules";

type Props = {
  visible: boolean;
  freelancerName: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
};

/** Decline with an optional, polite reason (web: features/jobs/reject-dialog.js). */
export function RejectSheet(props: Props) {
  return props.visible ? <RejectForm {...props} /> : null;
}

function RejectForm({
  visible,
  freelancerName,
  busy,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  freelancerName: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Sheet
      visible={visible}
      title={REJECT_DIALOG.title}
      onClose={onCancel}
      footer={
        <>
          <Button title={REJECT_DIALOG.confirm} variant="danger" loading={busy} onPress={() => onConfirm(reason.trim().slice(0, REJECT_DIALOG.maxLength))} />
          <Button title={REJECT_DIALOG.cancel} variant="ghost" onPress={onCancel} />
        </>
      }
    >
      <Text tone="secondary">{REJECT_DIALOG.body(freelancerName)}</Text>
      <TextField
        label={REJECT_DIALOG.label}
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={REJECT_DIALOG.maxLength}
        placeholder={REJECT_DIALOG.placeholder}
        hint={REJECT_DIALOG.hint}
      />
    </Sheet>
  );
}
