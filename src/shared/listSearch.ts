/**
 * Finding one entry in a long Options list — Your answers, Also asked as, Won't
 * fill — and showing it a page at a time. These lists grow by themselves with every
 * form answered, so without both a list of fifty is fifty screens of cards.
 */

/** Lower case, no diacritics ("Résumé" is "resume"), no quote marks, one space. */
export function foldText(text: string): string {
  return text
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[“”„‘’'"«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * True when every word of `query` appears somewhere in `texts` — any order, any of
 * the texts. Loose on purpose: this narrows a list the user is looking at, it
 * decides nothing about a form (where matching is exact and fails closed).
 */
export function matchesQuery(texts: Array<string | undefined>, query: string): boolean {
  const words = foldText(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = foldText(texts.filter(Boolean).join(' \n '));
  return words.every((w) => hay.includes(w));
}

/** The first `shown` items, and how many are still behind "Show more". */
export function pageOf<T>(items: T[], shown: number): { page: T[]; left: number } {
  const page = items.slice(0, shown);
  return { page, left: items.length - page.length };
}
