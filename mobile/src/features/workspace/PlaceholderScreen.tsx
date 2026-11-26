import { openWebsite } from "@/lib/website";
import { EmptyState, Screen, type IconName } from "@/ui";

/**
 * Temporary body for a tab whose feature phase has not landed yet. Feature
 * phases replace the route file's content; keep the tab title and icon.
 */
export function PlaceholderScreen({
  title,
  body,
  icon,
  websitePath,
}: {
  title: string;
  body: string;
  icon: IconName;
  websitePath?: string;
}) {
  return (
    <Screen edges={["left", "right"]} contentStyle={{ justifyContent: "center" }}>
      <EmptyState
        icon={icon}
        title={title}
        body={body}
        actionTitle={websitePath ? "Open on the website" : undefined}
        onAction={websitePath ? () => void openWebsite(websitePath) : undefined}
      />
    </Screen>
  );
}
