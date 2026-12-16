// Stockage local (localStorage) : profils d'imprimante + preferences. Jamais d'image : elles ne survivent pas a la session.
// `storage` est injecte (localStorage dans l'appli, une fausse table dans les tests Node).
import { PROFIL_TANGO_X, creerProfil, exporterReglages, importerReglages, MARGE_SECURITE_DEFAUT, SEUIL_PPP_DEFAUT } from '../impression-exacte/index.js';

export const CLE = 'echelle:reglages:v1';

export const PREFERENCES_DEFAUT = Object.freeze({
  papier: 'A4', orientation: 'portrait', perso: { l: 150, h: 200 }, unite: 'cm',
  margeSecurite: MARGE_SECURITE_DEFAUT, seuilPpp: SEUIL_PPP_DEFAUT,
  pourcentPage: false,   // reglages avances : propose la taille en % de la page
  coupeImage: false,     // traits de coupe pour une image seule (desactives par defaut)
});

const borne = (v, mini, maxi, defaut) => (Number.isFinite(v) ? Math.min(Math.max(v, mini), maxi) : defaut);

/** Nettoie des preferences venues du disque ou d'un import : valeurs hors bornes ramenees dans les bornes. */
export function preferencesValides(p = {}) {
  const d = PREFERENCES_DEFAUT;
  const perso = { l: borne(p.perso?.l, 50, 1000, d.perso.l), h: borne(p.perso?.h, 50, 1000, d.perso.h) };
  return {
    papier: typeof p.papier === 'string' ? p.papier : d.papier,
    orientation: p.orientation === 'paysage' ? 'paysage' : 'portrait',
    perso, unite: p.unite === 'mm' ? 'mm' : 'cm',
    margeSecurite: borne(p.margeSecurite, 0, 10, d.margeSecurite),
    seuilPpp: borne(p.seuilPpp, 20, 600, d.seuilPpp),
    pourcentPage: p.pourcentPage === true, coupeImage: p.coupeImage === true,
  };
}

/** Grand public : aucun profil par defaut. Le profil Tango X n'est installe que par migrerVersGrandPublic (anciens utilisateurs). */
export function etatInitial() {
  return { profils: [], actif: null, preferences: { ...PREFERENCES_DEFAUT } };
}

/** Lit l'etat enregistre ; tout ce qui est illisible est ignore (on repart sans profil). */
export function charger(storage) {
  try {
    const brut = storage.getItem(CLE);
    if (!brut) return etatInitial();
    const j = JSON.parse(brut);
    const profils = (j.profils ?? []).flatMap((p) => { try { return [creerProfil({ ...p, date: p.creeLe })]; } catch { return []; } });
    const actif = profils.some((p) => p.id === j.actif) ? j.actif : (j.actif === null ? null : profils[0]?.id ?? null);
    return { profils, actif, preferences: preferencesValides(j.preferences) };
  } catch { return etatInitial(); }
}

export function enregistrer(storage, { profils, actif, preferences }) {
  try { storage.setItem(CLE, JSON.stringify({ profils, actif, preferences })); return true; } catch { return false; }
}

export const exporter = ({ profils, preferences }) => exporterReglages({ profils, preferences });

/**
 * Fusionne un fichier importe : les profils de meme id sont remplaces, les autres ajoutes.
 * @returns {{profils:object[], importes:number, preferences:object}}  leve ErreurImpression si le fichier n'est pas valide
 */
export function importer(texte, profilsActuels) {
  const m = importerReglages(texte);
  const par = new Map(profilsActuels.map((p) => [p.id, p]));
  for (const p of m.profils) par.set(p.id, p);
  return { profils: [...par.values()], importes: m.profils.length, preferences: m.preferences };
}

/* ---------- grand public : premier lancement et migration des anciens utilisateurs ---------- */
export const CLE_MIGRATION = 'echelle:v2:migration';
export const CLE_VU = 'echelle:v2:premierLancementVu';
const PREFIXE_V2 = 'echelle:v2:';

/** Cles du stockage (localStorage reel ou table de test). */
export function cles(storage) {
  try {
    if (typeof storage.key === 'function' && Number.isInteger(storage.length)) return Array.from({ length: storage.length }, (_, i) => storage.key(i));
    if (typeof storage.keys === 'function') return [...storage.keys()];
  } catch { /* stockage illisible : on le considere vide */ }
  return [];
}

export const premierLancementVu = (storage) => { try { return storage.getItem(CLE_VU) === '1'; } catch { return false; } };
export const marquerPremierLancementVu = (storage) => { try { storage.setItem(CLE_VU, '1'); } catch { /* sans importance */ } };

/**
 * Migration, une seule fois (marqueur CLE_MIGRATION) : si le navigateur a deja des donnees Echelle d'avant la refonte
 * (n'importe quelle cle `echelle...` hors `echelle:v2:`) mais aucun profil enregistre, on cree et on active le profil
 * « HP Tango X · Android · Ajuster » (constante du moteur) : l'ancien utilisateur garde son reglage et saute l'accueil
 * de premier lancement. Un profil deja enregistre reste intact ; un nouvel utilisateur n'a aucun profil.
 * @returns {{ancien:boolean, migre:boolean}}
 */
export function migrerVersGrandPublic(storage) {
  try { if (storage.getItem(CLE_MIGRATION)) return { ancien: false, migre: false }; } catch { return { ancien: false, migre: false }; }
  const ancien = cles(storage).some((k) => typeof k === 'string' && k.startsWith('echelle') && !k.startsWith(PREFIXE_V2));
  try { storage.setItem(CLE_MIGRATION, '1'); } catch { /* sans importance */ }
  if (!ancien) return { ancien: false, migre: false };
  const e = charger(storage);
  let migre = false;
  if (e.profils.length === 0) {
    enregistrer(storage, { profils: [PROFIL_TANGO_X], actif: PROFIL_TANGO_X.id, preferences: e.preferences });
    migre = true;
  }
  marquerPremierLancementVu(storage);
  return { ancien: true, migre };
}
