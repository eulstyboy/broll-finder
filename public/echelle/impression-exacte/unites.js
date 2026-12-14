// Unites. Unite interne du module : le millimetre. La conversion en points n'est faite que par rendu/pdf.js
// (et les primitives de dessin/controle.js, qui parlent directement a pdf-lib).
export const PT_PAR_MM = 72 / 25.4;
export const MM_PAR_POUCE = 25.4;
export const EPS = 1e-6;

/** Arrondi a `d` decimales. */
export const arrondir = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** Nombre au format francais : 7.5 -> « 7,5 » (d decimales au plus, zeros finaux retires). */
export function formaterFr(v, d = 1) {
  const s = arrondir(v, d).toFixed(d);
  return (d > 0 ? s.replace(/\.?0+$/, '') : s).replace('.', ',');
}

/**
 * Lit une longueur saisie : « 12,5 », « 12.5 cm », « 120mm », « 4 in ». Renvoie des mm.
 * `uniteParDefaut` : 'mm' | 'cm' | 'in' quand aucune unite n'est ecrite.
 */
export function parseLongueur(texte, uniteParDefaut = 'mm') {
  const m = /^\s*([0-9]+(?:[.,][0-9]+)?)\s*(mm|cm|in|po|")?\s*$/i.exec(String(texte));
  if (!m) throw new ErreurImpression('longueur-invalide', `Longueur illisible : « ${texte} ».`);
  const v = parseFloat(m[1].replace(',', '.'));
  const u = (m[2] ?? uniteParDefaut).toLowerCase();
  return u === 'cm' ? v * 10 : u === 'mm' ? v : v * MM_PAR_POUCE;
}

/** Erreur « metier » : `code` stable pour l'interface, `details` pour afficher des valeurs. */
export class ErreurImpression extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'ErreurImpression'; this.code = code; this.details = details; }
}
