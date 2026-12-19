/**
 * Wraps a Services bundle so every outgoing adapter call is logged to the AdapterCallLog —
 * the chokepoint-already-exists reasoning this file's header comment (adapterCallLog.ts)
 * describes. Generic over any adapter shape (works for a class instance or a plain object), not
 * hand-written per method, so a different mold's adapters get logging for free too.
 */

import type { Services } from "../services/types.js";
import { AdapterCallLog } from "./adapterCallLog.js";

function methodNames(obj: object): string[] {
  const own = Object.getOwnPropertyNames(obj).filter((name) => typeof (obj as Record<string, unknown>)[name] === "function");
  const proto = Object.getPrototypeOf(obj) as object | null;
  const protoNames = proto
    ? Object.getOwnPropertyNames(proto).filter(
        (name) => name !== "constructor" && typeof (obj as Record<string, unknown>)[name] === "function",
      )
    : [];
  return [...new Set([...own, ...protoNames])];
}

function wrapAdapter<T extends object>(service: string, adapter: T, log: AdapterCallLog, productId: string): T {
  const wrapped: Record<string, unknown> = {};
  for (const name of methodNames(adapter)) {
    const original = (adapter as Record<string, (...args: unknown[]) => Promise<unknown>>)[name];
    wrapped[name] = async (...args: unknown[]) => {
      const startedAt = Date.now();
      try {
        const result = await original.apply(adapter, args);
        log.append({
          timestamp: new Date().toISOString(),
          productId,
          service,
          method: name,
          outcomeOk: true,
          durationMs: Date.now() - startedAt,
          retryCount: 0,
        });
        return result;
      } catch (error) {
        log.append({
          timestamp: new Date().toISOString(),
          productId,
          service,
          method: name,
          outcomeOk: false,
          durationMs: Date.now() - startedAt,
          retryCount: 0,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    };
  }
  return wrapped as T;
}

export function wrapServices(services: Services, log: AdapterCallLog, productId: string): Services {
  return {
    payments: wrapAdapter("payments", services.payments, log, productId),
    teamChat: wrapAdapter("teamChat", services.teamChat, log, productId),
    helpDesk: wrapAdapter("helpDesk", services.helpDesk, log, productId),
  };
}
