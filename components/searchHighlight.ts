/** The highlighted row of a list that changes under it (a late section, a live poll): the row with `key`, else the first. */
export const highlightIndex = (keys: readonly string[], key: string | null): number => (key === null ? 0 : Math.max(0, keys.indexOf(key)));
