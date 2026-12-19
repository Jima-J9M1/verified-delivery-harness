// Separate billing failures from task failures (finding F4, scenario S10).
import type { ModelInfo } from "../types.ts";

export type FailureKind = "billing" | "rate_limit" | "task";
export function classifyFailure(errorMessage: string | undefined): FailureKind {
  const e = errorMessage ?? "";
  if (/\b402\b|billing_error|credits/i.test(e)) return "billing";
  if (/\b429\b|rate.?limit/i.test(e)) return "rate_limit";
  return "task";
}
/** Credit a provider may reserve for one request: max output tokens x output price. */
export const reservation = (m: ModelInfo, maxOutputTokens: number) => (maxOutputTokens * m.output) / 1e6;
