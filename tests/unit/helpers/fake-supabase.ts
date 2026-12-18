import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";

import type { Database } from "@/server/supabase/database.types";

export const FAKE_USER_ID = "11111111-1111-4111-8111-111111111111";

export type FakeRow = Record<string, unknown>;
export type FakeResult<T = unknown> = { data: T; error: unknown | null };

type FakeTableEntry =
  | FakeRow[]
  | ((table: string, columns?: string) => Promise<FakeResult<FakeRow[] | FakeRow | null>> | FakeResult<FakeRow[] | FakeRow | null>);

export interface FakeSupabaseOptions {
  user?: { id: string; email?: string; user_metadata?: Record<string, unknown>; [key: string]: unknown } | null;
  authError?: unknown | null;
  authReject?: unknown;
  auth?: Record<string, unknown>;
  tables?: Record<string, FakeTableEntry>;
  rpc?:
    | Record<string, FakeResult>
    | ((name: string, args?: unknown) => Promise<FakeResult> | FakeResult);
}

export function createFakeSupabase(options: FakeSupabaseOptions = {}) {
  const fromCalls: { table: string; columns?: string }[] = [];
  const limitCalls: { table: string; limit: number }[] = [];
  const eqCalls: { table: string; column: string; value: unknown }[] = [];
  const orderCalls: { table: string; column: string }[] = [];
  const getUser = options.authReject
    ? vi.fn().mockRejectedValue(options.authReject)
    : vi.fn().mockResolvedValue({
        data: { user: options.user === undefined ? { id: FAKE_USER_ID } : options.user },
        error: options.authError ?? null,
      });

  const rpc = vi.fn(async (name: string, args?: unknown): Promise<FakeResult> => {
    if (typeof options.rpc === "function") return options.rpc(name, args);
    if (options.rpc && name in options.rpc) return options.rpc[name]!;
    return { data: null, error: null };
  });

  const from = vi.fn((table: string) => {
    const entry = options.tables?.[table];
    let staticRows: FakeRow[] | null = Array.isArray(entry) ? [...entry] : null;
    let customResult: ReturnType<Exclude<FakeTableEntry, FakeRow[]>> | null = null;
    let limitCount: number | null = null;

    const evaluate = async (): Promise<FakeResult<FakeRow[] | FakeRow | null>> => {
      if (customResult) return await customResult;
      const rows = staticRows ?? [];
      return { data: limitCount === null ? rows : rows.slice(0, limitCount), error: null };
    };

    const singleRow = async (): Promise<FakeResult<FakeRow | null>> => {
      const res = await evaluate();
      const data = Array.isArray(res.data) ? (res.data[0] ?? null) : (res.data ?? null);
      return { data, error: res.error };
    };

    const query: Record<string, unknown> = {
      select(columns?: string) {
        fromCalls.push({ table, columns });
        if (typeof entry === "function") customResult = entry(table, columns);
        return query;
      },
      eq(column: string, value: unknown) {
        eqCalls.push({ table, column, value });
        if (staticRows) staticRows = staticRows.filter((row) => row[column] === value);
        return query;
      },
      neq(column: string, value: unknown) {
        if (staticRows) staticRows = staticRows.filter((row) => row[column] !== value);
        return query;
      },
      in(column: string, values: unknown[]) {
        if (staticRows) staticRows = staticRows.filter((row) => values.includes(row[column]));
        return query;
      },
      is(column: string, value: unknown) {
        if (staticRows) staticRows = staticRows.filter((row) => row[column] === value);
        return query;
      },
      order(column: string) {
        orderCalls.push({ table, column });
        return query;
      },
      limit(count: number) {
        limitCount = count;
        limitCalls.push({ table, limit: count });
        return query;
      },
      maybeSingle: () => singleRow(),
      single: () => singleRow(),
      then(resolve: (value: FakeResult<FakeRow[] | null>) => unknown, reject?: (reason: unknown) => unknown) {
        return evaluate()
          .then((res) => {
            const rows = res.data === null ? null : Array.isArray(res.data) ? res.data : [res.data];
            return { data: rows, error: res.error };
          })
          .then(resolve, reject);
      },
    };
    return query;
  });

  const client = {
    auth: { getUser, ...options.auth },
    rpc,
    from,
  } as unknown as SupabaseClient<Database>;

  return { client, getUser, rpc, from, fromCalls, limitCalls, eqCalls, orderCalls };
}
