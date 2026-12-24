import { WaiverSet } from '@covsight/core';

/** The waivers that the user chose instead of those stored in the database, or why they cannot be used. */
export type WaiverFile =
  | { readonly path: string; readonly ok: true; readonly waivers: WaiverSet }
  | { readonly path: string; readonly ok: false; readonly message: string };

/**
 * Reads a waiver file as `covsight testplan closure --waivers` does.
 *
 * The core library would take a missing list for no waivers, and a waiver without a scope for one that covers everything.
 */
export function parseWaiverFile(text: string, path: string): WaiverFile {
  const failed = (message: string): WaiverFile => ({ path, ok: false, message: `${path}: ${message}` });
  let data: { waivers?: unknown } | null;
  try {
    data = JSON.parse(text) as { waivers?: unknown } | null;
  } catch (err) {
    return failed(`not a waiver file, which is JSON: ${messageOf(err)}`);
  }
  if (!Array.isArray(data?.waivers)) {
    return failed('not a waiver file: it has no "waivers" list');
  }
  for (const [index, waiver] of (data.waivers as (Record<string, unknown> | null)[]).entries()) {
    for (const key of ['id', 'scope_pattern']) {
      if (typeof waiver?.[key] !== 'string' || !waiver[key]) {
        return failed(`waiver ${index + 1} has no "${key}"`);
      }
    }
  }
  try {
    return { path, ok: true, waivers: WaiverSet.fromJson(text) };
  } catch (err) {
    return failed(messageOf(err));
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
