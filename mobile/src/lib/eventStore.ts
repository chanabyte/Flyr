import type { ExtractResponse } from "./types";

// Tiny in-memory handoff between the capture and review screens.
let current: ExtractResponse | null = null;
/** The scan-history entry for `current`, so review can mark it added. */
let currentHistoryId: string | null = null;

export const eventStore = {
  set(result: ExtractResponse, historyId: string | null = null) {
    current = result;
    currentHistoryId = historyId;
  },
  get(): ExtractResponse | null {
    return current;
  },
  historyId(): string | null {
    return currentHistoryId;
  },
};
