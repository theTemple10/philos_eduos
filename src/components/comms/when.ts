/** "12 Dec, 14:05": a timestamp short enough for a list. */
export const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
