import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { errorMessage } from "@/api/errors";
import { setJobSaved } from "@/api/jobs";
import { queryKeys } from "@/api/queryKeys";
import { useToast } from "@/ui";

/** Save / unsave a job, then refresh every list that shows saved state. */
export function useToggleSavedJob(userId: string) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const mutation = useMutation({
    mutationFn: ({ jobId, saved }: { jobId: string; saved: boolean }) => setJobSaved(userId, jobId, saved),
    onMutate: ({ jobId }) => setPending((current) => new Set(current).add(jobId)),
    onSuccess: (_data, { saved }) => toast.show(saved ? "Saved. Find it under Saved tasks." : "Removed from saved tasks.", "success"),
    onError: (error) => toast.show(errorMessage(error), "error"),
    onSettled: async (_data, _error, { jobId }) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.jobs(userId) });
      setPending((current) => {
        const next = new Set(current);
        next.delete(jobId);
        return next;
      });
    },
  });
  return { toggle: (jobId: string, saved: boolean) => mutation.mutate({ jobId, saved }), pending };
}
