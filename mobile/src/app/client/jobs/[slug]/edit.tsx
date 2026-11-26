import { useLocalSearchParams } from "expo-router";

import { JobEditorScreen } from "@/features/client/jobs/JobEditorScreen";

export default function EditJob() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <JobEditorScreen key={slug} slug={String(slug)} />;
}
