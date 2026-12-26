// The words of a title, for what compares titles: the facts several publishers tell (src/core/stories.ts), the subjects
// on the rise (src/core/signals.ts). One reading, on the server and in the page.

export const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/’/g, "'");

const STEM = 6;
const STOP = new Set(
  'alors apres au aucun aussi autre aux avant avec avoir bien car ce cela ces cet cette ceux chez comme comment contre dans de des deux devant doit donc dont du elle elles en encore entre est et etaient etait etre eux face faire fait faut font fois ici il ils je jour jours la le les leur leurs lors lui ma mais mes moins mon meme ne ni nos notre nous on ont ou par parce pas pendant peu peut peuvent plus plusieurs pour pourquoi pres quand que quel quelle quelles quels qui quoi sa sans se selon sera ses si son sont sous sur ta tandis te tes toi ton tous tout toute toutes tres trois tu un une va vers veut voici voir vos votre vous annee annees ans mois semaine nouveau nouvel nouvelle nouveaux france francais the of and to in for on with is are'.split(' '),
);

/**
 * A title's words that say something, in order: [{stem, text, at, end}], their places in the title as `titleOf` gives
 * it. `stem` is without accents nor ending; a number stays whole. A word of two letters is kept for its capitals (IA).
 */
export function tokens(title) {
  const out = [];
  for (const m of titleOf(title).matchAll(/[\p{L}\p{N}]+/gu)) {
    const [text] = m;
    const w = plain(text);
    if (STOP.has(w) || (w.length < 3 && !/^(\d{2}|\p{Lu}{2})$/u.test(text))) continue;
    out.push({ stem: /\d/.test(w) ? w : w.slice(0, STEM), text, at: m.index, end: m.index + text.length });
  }
  return out;
}

/** The title as `tokens` reads it: « 163 000 » is one number. */
export const titleOf = (title) => String(title).normalize('NFC').replace(/(?<=\d)[\s\u202f\u00a0](?=\d{3})/g, '');
