// Planche : etat de l'ecran -> plan de page + alertes. Pur (aucun DOM), teste sous Node.
// Relie le moteur impression-exacte/planche.js a l'ecran : memes zones, meme correction, memes alertes que l'image seule.
import {
  composerPlanche, validerPlanche, capaciteRepetition, ErreurImpression, formaterFr, ESPACEMENT_DEFAUT,
} from '../impression-exacte/index.js';
import { construirePapier, zones, lireNombre } from './calcul.js';
import { alertesProfil } from './alertes.js';
import { pixelsAffiches } from './lecture-image.js';

export const ELEMENTS_MAX = 40;
export const NOMBRE_MAX = 2000;
export const TAILLE_DEFAUT_MM = 50;

const mm1 = (v) => formaterFr(v, 1);

/** « Image 2 » pour un element de la liste (numero = rang dans la liste). */
export function libelleElement(elements, id) {
  const i = elements.findIndex((e) => e.id === id || e.src === id || id.startsWith(`${e.src}-`));
  return i >= 0 ? `Image ${i + 1}` : id;
}

/** Texte saisi -> mm, ou NaN. */
export const mmDepuisTexte = (texte, unite) => {
  const v = lireNombre(texte);
  return Number.isFinite(v) && v > 0 ? v * (unite === 'cm' ? 10 : 1) : NaN;
};

/**
 * @param {object} e  { images:{[src]:img}, elements:[{id,src,mode,texte}], repetition:boolean, selection:id|null,
 *   nombre:'page'|texte, espacement:number, coupe, optimiser, rotation, positions, papier, orientation, perso, unite, profil, marge, seuil }
 * @returns {{papier?, zones?, plan?, erreur?, vide?, incomplets:string[], capacite?, validation?, texteVide?:string}}
 */
export function calculerPlanche(e) {
  const base = { incomplets: [] };
  let papier;
  try { papier = construirePapier(e); } catch (x) {
    if (x instanceof ErreurImpression) return { ...base, erreur: { code: x.code, message: x.message, details: x.details } };
    throw x;
  }
  const z = zones(papier, e.profil, e.marge);
  const r0 = { ...base, papier, zones: z };
  if (!e.elements.length) return { ...r0, vide: true };

  const source = (el) => { const i = e.images[el.src]; return { id: el.src, largeurPx: i.largeurPx, hauteurPx: i.hauteurPx, orientationExif: i.orientationExif }; };
  const requete = (el) => ({ mode: el.mode, valeur: mmDepuisTexte(el.texte, e.unite) });
  const utiles = e.repetition ? [e.elements.find((x) => x.id === e.selection) ?? e.elements[0]] : e.elements;
  const incomplets = utiles.filter((el) => !(requete(el).valeur > 0)).map((el) => el.id);
  if (incomplets.length) return { ...r0, incomplets, vide: true };

  const opts = { papier, profil: e.profil, espacement: e.espacement, margeSecurite: e.marge, coupe: e.coupe,
    rotation: e.rotation, optimiser: e.optimiser, positions: e.positions, seuilPpp: e.seuil };
  try {
    let plan, capacite = null;
    if (e.repetition) {
      const el = utiles[0];
      const n = e.nombre === 'page' ? 'page' : Number(e.nombre);
      if (n !== 'page' && !(Number.isInteger(n) && n >= 1 && n <= NOMBRE_MAX)) {
        return { ...r0, erreur: { code: 'nombre-invalide', message: `Nombre d'exemplaires : un entier entre 1 et ${NOMBRE_MAX}.`, details: {} } };
      }
      try { capacite = capaciteRepetition({ papier, profil: e.profil, source: source(el), requete: requete(el), espacement: e.espacement, margeSecurite: e.marge, rotation: e.rotation }); } catch { /* trop grande : l'erreur vient de composerPlanche */ }
      plan = composerPlanche({ ...opts, repetition: { source: source(el), requete: requete(el), nombre: n } });
    } else {
      plan = composerPlanche({ ...opts, elements: e.elements.map((el) => ({ id: el.id, source: source(el), requete: requete(el) })) });
    }
    return { ...r0, plan, capacite, validation: validerPlanche(plan) };
  } catch (x) {
    if (x instanceof ErreurImpression) return { ...r0, erreur: { code: x.code, message: x.message, details: x.details } };
    throw x;
  }
}

/** Alertes de la planche, de la plus grave a la moins grave. Meme forme que construireAlertes (image seule). */
export function alertesPlanche(r, e) {
  const A = [];
  const nom = (id) => libelleElement(e.elements, id);
  if (r.erreur) {
    const d = r.erreur.details ?? {};
    if (r.erreur.code === 'trop-grande' && d.max) {
      const l = Math.floor(d.max.l * 10) / 10;
      A.push({ id: 'trop-grand', bloquante: true, titre: 'Trop grand pour ce papier',
        corps: `**${nom(d.id ?? '')}** : **${mm1(d.demande.l)} × ${mm1(d.demande.h)} mm** dépasse la zone sûre. Maximum avec ces proportions : **${mm1(d.max.l)} × ${mm1(d.max.h)} mm**.`,
        aide: 'Ou choisir un papier plus grand, ou activer la rotation.',
        action: { id: 'ramener-planche', libelle: `Ramener à ${mm1(l)} mm de large`, elId: d.id, largeurMm: l } });
    } else if (r.erreur.code === 'papier-invalide') {
      A.push({ id: 'papier-invalide', bloquante: true, titre: 'Papier non valide', corps: r.erreur.message });
    } else {
      A.push({ id: 'erreur', bloquante: true, titre: 'Réglage non valide', corps: r.erreur.message });
    }
  }
  if (!r.plan) return A;
  const av = r.plan.avertissements;

  // Netteté : une ligne par image trop petite (avec la taille a ne pas depasser pour rester net).
  const nets = av.filter((a) => a.code === 'nettete');
  if (nets.length) {
    const lignes = nets.map((a) => {
      const d = a.details, img = e.images[e.elements.find((x) => x.src === d.id || x.id === d.id)?.src];
      const maxCm = img ? Math.floor((pixelsAffiches(img).l * 2.54 / d.seuil) * 10) / 10 : null;
      return `**${nom(d.id)}** : ${Math.round(d.ppp)} ppp (il faudrait ${d.pixelsMini} px de large)${maxCm ? ` ; net jusqu'à ${formaterFr(maxCm, 1)} cm de large` : ''}`;
    });
    A.push({ id: 'nettete', bloquante: false, titre: nets.length > 1 ? `${nets.length} images peu nettes` : 'Image peu nette',
      corps: `Sous le seuil de ${nets[0].details.seuil} ppp : ${lignes.join(' · ')}.`,
      aide: 'Réduire la taille de ces images ou en choisir de plus grandes.' });
  }

  // Chevauchements, sorties de zone (validerPlanche)
  const pb = r.validation?.problemes ?? [];
  const chev = pb.filter((p) => p.code === 'chevauchement');
  if (chev.length) {
    A.push({ id: 'chevauchement', bloquante: false, titre: 'Images qui se chevauchent',
      corps: chev.slice(0, 3).map((p) => `**${nom(p.ids[0])}** et **${nom(p.ids[1])}** (page ${p.page + 1})`).join(' · ')
        + (chev.length > 3 ? ` · et ${chev.length - 3} autre${chev.length > 4 ? 's' : ''}` : '') + '.',
      aide: 'Elles s\'imprimeront l\'une sur l\'autre. Déplacer l\'une des deux, ou ranger automatiquement.',
      action: Object.keys(e.positions ?? {}).length ? { id: 'ranger-auto', libelle: 'Ranger automatiquement' } : undefined });
  }
  const hors = pb.filter((p) => p.code === 'depasse-zone');
  if (hors.length) {
    A.push({ id: 'hors-zone', bloquante: false, titre: 'Hors de la zone imprimable',
      corps: `${hors.slice(0, 3).map((p) => `**${nom(p.ids[0])}** (page ${p.page + 1})`).join(' · ')} : une partie sort de la zone imprimable et ne sera pas imprimée.`,
      action: Object.keys(e.positions ?? {}).length ? { id: 'ranger-auto', libelle: 'Ranger automatiquement' } : undefined });
  }
  const marge = pb.filter((p) => p.code === 'marge-securite');
  if (marge.length) {
    A.push({ id: 'marge', bloquante: false, titre: 'Hors de la zone sûre',
      corps: `${marge.slice(0, 3).map((p) => `**${nom(p.ids[0])}** (page ${p.page + 1})`).join(' · ')} : dans la marge de sécurité de ${formaterFr(e.marge, 1)} mm, le décalage du papier peut rogner l'image.` });
  }

  const rac = av.find((a) => a.code === 'traits-raccourcis'), sup = av.find((a) => a.code === 'traits-supprimes');
  if (sup || rac) {
    A.push({ id: 'traits', bloquante: false, titre: sup ? 'Traits de coupe supprimés' : 'Traits de coupe raccourcis',
      corps: (sup ?? rac).message, aide: 'Un espacement de 5 mm donne des traits complets.' });
  }
  A.push(...alertesProfil(av));
  return A;
}

export { ESPACEMENT_DEFAUT };
