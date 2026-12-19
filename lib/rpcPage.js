import { db } from './db';

/**
 * Previously paged through PostgREST's 1,000-row response cap with wave
 * requests. On Cloudflare D1 there is no 1,000-row RPC cap, so one direct
 * call gets the complete result without re-running the query per page.
 */
export async function rpcAll(name, params, want) {
  const { data, error } = await db.rpc(name, params);
  if (error) return { data: null, error };
  if (Array.isArray(data) && Number.isFinite(want) && want > 0 && data.length > want) {
    return { data: data.slice(0, want), error: null };
  }
  return { data: data ?? [], error: null };
}
