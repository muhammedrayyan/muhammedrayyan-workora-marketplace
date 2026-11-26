import { ClientStack } from "@/features/client/hooks";

// The tab's first screen stays under screens opened from other tabs (see ANCHOR).
export const unstable_settings = { anchor: "index" };

export default function Layout() {
  return <ClientStack tab="manage" fallback="/client" rootTitle="Workspace" />;
}
