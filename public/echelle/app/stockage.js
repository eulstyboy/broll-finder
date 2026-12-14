// Stockage local (localStorage) : profils d'imprimante + preferences. Jamais d'image : elles ne survivent pas a la session.
// `storage` est injecte (localStorage dans l'appli, une fausse table dans les tests Node).
import { PROFIL_TANGO_X, creerProfil, exporterReglages, importerReglages, MARGE_SECURITE_DEFAUT, SEUIL_PPP_DEFAUT } from '../impression-exacte/index.js';

export const CLE = 'echelle:reglages:v1';

export const PREFERENCES_DEFAUT = Object.freeze({
  papier: 'A4', orientation: 'portrait', perso: { l: 150, h: 200 }, unite: 'cm',
  margeSecurite: MARGE_SECURITE_DEFAUT, seuilPpp: SEUIL_PPP_DEFAUT,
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
  };
}

export function etatInitial() {
  return { profils: [PROFIL_TANGO_X], actif: PROFIL_TANGO_X.id, preferences: { ...PREFERENCES_DEFAUT } };
}

/** Lit l'etat enregistre ; tout ce qui est illisible est ignore (on repart du profil Tango X). */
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
