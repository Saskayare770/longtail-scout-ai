"use client";

import { sharedList, type SharedListState } from "@/components/providers/shared-list";
import { pickerListUrl, type ResearchPickerToken } from "@/components/research/composer-logic";
import type { DataSourceId } from "@/lib/types";

/** The picker's list changes little (names, logos, sectors), so a loaded one is reused for five minutes. */
export const PICKER_LIST_TTL_MS = 5 * 60_000;

const pickerTokens = sharedList<ResearchPickerToken>({
  url: pickerListUrl,
  read: (body) => {
    const tokens = (body as { tokens?: unknown } | null)?.tokens;
    return Array.isArray(tokens) ? (tokens as ResearchPickerToken[]) : null;
  },
  ttlMs: PICKER_LIST_TTL_MS,
});

export const resetPickerTokens = pickerTokens.reset;
const usePickerState = pickerTokens.use;

/** The AI research picker's whole list, loaded after render (null: load nothing). */
export function usePickerTokens(source: DataSourceId | null): SharedListState<ResearchPickerToken> {
  return usePickerState(source);
}
