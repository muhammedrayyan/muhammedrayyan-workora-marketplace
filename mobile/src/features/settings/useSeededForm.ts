import { useState } from "react";

/**
 * Local form state seeded ONCE from query data. Later refetches (pull to
 * refresh, member-live invalidations, app foreground) never overwrite what
 * the member is editing.
 */
export function useSeededForm<Data, Form>(data: Data | undefined, toForm: (data: Data) => Form) {
  const [form, setForm] = useState<Form | null>(() => (data === undefined ? null : toForm(data)));
  const [seeded, setSeeded] = useState(data !== undefined);
  // First data after mount: seed during render (React's "adjust state on prop change" pattern).
  if (!seeded && data !== undefined) {
    setSeeded(true);
    setForm(toForm(data));
  }
  const update = (patch: Partial<Form>) => setForm((current) => (current ? { ...current, ...patch } : current));
  return { form, update, setForm };
}
