// Etat partage entre l'ecran principal et l'ecran d'etalonnage. Seuls profils et preferences sont persistes ; jamais l'image.
import { charger, enregistrer, migrerVersGrandPublic } from './stockage.js';

const stock = (() => {
  try { const s = window.localStorage; s.getItem('x'); return s; }
  catch { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), keys: () => m.keys() }; }
})();

export { stock };
// Refonte grand public : un ancien utilisateur (donnees Echelle sans profil) retrouve son profil Tango X ; un nouvel utilisateur n'en a aucun.
export const migration = migrerVersGrandPublic(stock);
const initial = charger(stock);

export const S = {
  // persiste
  profils: initial.profils, actif: initial.actif, prefs: initial.preferences,
  // session
  image: null, mode: 'largeur', texte: '', pourcent: 50, format: '10x15',
  placement: 'centre', libre: null, coupe: initial.preferences.coupeImage,
  // onglets : 'image' | 'planche' | 'affiche' ; un resultat (PDF pret) par onglet
  onglet: 'image', resultats: { image: null, planche: null, affiche: null },
  planche: {
    images: {},            // src -> image lue (octets, url, dimensions) ; jamais persiste
    elements: [],          // { id, src, mode:'largeur'|'hauteur', texte }
    repetition: false, selection: null, nombre: 'page', nombreTexte: '12',
    espacement: 5, coupe: true, optimiser: false, rotation: false,
    positions: {}, page: 0,
  },
  affiche: { mode: 'feuilles', texte: '', colonnes: 2, recouvrement: 5, orientation: 'auto', croix: true },
};

export const profilActif = () => S.profils.find((p) => p.id === S.actif) ?? null;
export const sauver = () => enregistrer(stock, { profils: S.profils, actif: S.actif, preferences: S.prefs });

const abonnes = new Set();
export const surChangement = (f) => abonnes.add(f);
export const notifier = () => abonnes.forEach((f) => f());

export const $ = (id) => document.getElementById(id);
export const fr = (v, d = 1) => String(Math.round(v * 10 ** d) / 10 ** d).replace('.', ',');
/** Decimales fixes : fixe(1.03, 3) -> « 1,030 ». */
export const fixe = (v, d) => v.toFixed(d).replace('.', ',');

/** Texte avec **gras** -> noeuds DOM (jamais d'innerHTML sur du contenu variable). */
export function enrichir(parent, texte) {
  parent.textContent = '';
  texte.split('**').forEach((morceau, i) => {
    if (!morceau) return;
    if (i % 2) { const b = document.createElement('b'); b.textContent = morceau; parent.append(b); }
    else parent.append(document.createTextNode(morceau));
  });
}

/** Ne garde que chiffres et un seul separateur decimal (affiche en virgule), en conservant le curseur. */
export function filtrerNombre(input, { decimal = true } = {}) {
  const avant = input.value, pos = input.selectionStart ?? avant.length;
  let v = avant.replace(decimal ? /[^0-9.,]/g : /[^0-9]/g, '').replace(/\./g, ',');
  const i = v.indexOf(',');
  if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/,/g, '');
  if (v !== avant) {
    input.value = v;
    const p = Math.max(0, pos - (avant.length - v.length));
    try { input.setSelectionRange(p, p); } catch { /* type non textuel */ }
  }
}
