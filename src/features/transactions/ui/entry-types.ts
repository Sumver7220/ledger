export type SavedEntry = { title: string; amount: number };

/** 表單告訴外框現在有沒有值得留下的內容。 */
export type EntryDraft = { hasInput: () => boolean };
