import { ApiError, type ErrorMapper } from "@/api/errors";

export type { ErrorMapper };

/** ApiError whose member-safe message comes from a domain mapper (jobs, talent, contracts, payments). */
export function mappedError(cause: unknown, mapper: ErrorMapper, fallback?: string): ApiError {
  return new ApiError(cause, fallback, mapper);
}

/** unwrap() with a domain error mapper. */
export function unwrapWith<T>(result: { data: T | null; error: unknown }, mapper: ErrorMapper, fallback?: string): T {
  if (result.error) throw mappedError(result.error, mapper, fallback);
  return result.data as T;
}
