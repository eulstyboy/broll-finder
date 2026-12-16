// Textes grand public : jauge de nettete et alertes « une ligne + son remede ». Pur (aucun DOM), teste sous Node.
// On part des alertes de calcul.js / calcul-planche.js / calcul-affiche.js (inchangees) et on les traduit en une ligne.
import { formaterFr } from '../impression-exacte/index.js';

/**
 * Jauge a 5 barres sur les ppp reels. >= 250 : Nette ; 150 a 249 : Correcte ; < 150 : Floue.
 * Coherence avec l'alerte : sous le seuil regle, jamais « Nette ».
 * @returns {{barres:number, mot:'Nette'|'Correcte'|'Floue', bas:boolean}}
 */
export function jauge(ppp, seuil = 150) {
  let barres = ppp >= 250 ? 5 : ppp >= 200 ? 4 : ppp >= 150 ? 3 : ppp >= 100 ? 2 : 1;
  if (ppp < seuil && barres > 4) barres = 4;
  const mot = barres === 5 ? 'Nette' : barres >= 3 ? 'Correcte' : 'Floue';
  return { barres, mot, bas: barres <= 2 };
}

/** Plus grande largeur (cm, arrondie vers le bas au dixieme) qui reste a `seuil` ppp pour une image de `largeurPx`. */
export const largeurNetteCm = (largeurPx, seuil) => Math.floor((largeurPx * 2.54 / seuil) * 10) / 10;

const cm = (v) => formaterFr(v, 1);

/**
 * @param {object[]} alertes  alertes { id, bloquante, titre, corps, action? }
 * @param {{reduction?:{largeurMm?:number, liste?:{elId:string,largeurMm:number}[]}}} [o]  `reduction` : remede de nettete deja calcule par l'ecran (`liste` : planche, une entree par image)
 * @returns {{id:string, niveau:'warn'|'info', bloquante:boolean, texte:string, action?:object}[]}
 */
export function messagesDepuis(alertes, o = {}) {
  const out = [];
  for (const a of alertes) {
    const base = { id: a.id, bloquante: !!a.bloquante };
    const warn = (texte, action) => out.push({ ...base, niveau: 'warn', texte, action });
    const info = (texte, action) => out.push({ ...base, niveau: 'info', texte, action });
    switch (a.id) {
      case 'trop-grand': warn('Trop grand pour ce papier.', a.action && { ...a.action, libelle: `Réduire à ${cm(a.action.largeurMm / 10)} cm` }); break;
      case 'papier-invalide': warn('Papier trop petit ou trop grand : de 50 à 1000 mm.'); break;
      case 'nettete': warn('Un peu floue à cette taille.', !o.reduction ? undefined : o.reduction.liste
        ? { id: 'reduire-planche', libelle: o.reduction.liste.length === 1 ? `Réduire à ${cm(o.reduction.liste[0].largeurMm / 10)} cm` : 'Tout réduire', liste: o.reduction.liste }
        : { id: 'ramener', libelle: `Réduire à ${cm(o.reduction.largeurMm / 10)} cm`, largeurMm: o.reduction.largeurMm }); break;
      case 'hors-zone': warn('Ça dépasse du bord.', a.action && { ...a.action, libelle: a.action.id === 'replacer' ? 'Rentrer' : a.action.id === 'ranger-auto' ? 'Ranger' : 'Réduire' }); break;
      case 'marge': warn('Une image est trop près du bord.', undefined); break;
      case 'chevauchement': warn('Des images se chevauchent.', a.action && { ...a.action, libelle: 'Ranger' }); break;
      case 'traits': warn('Les traits de coupe sont raccourcis.'); break;
      case 'format-non-etalonne': info('Ce papier n\'est pas étalonné.', { id: 'etalonner', libelle: 'Vérifier', versControle: true }); break;
      case 'sans-profil': info('Imprimante pas étalonnée.', { id: 'etalonner', libelle: 'Étalonner' }); break;
      case 'remplir': info('Mode « Remplir » : les bords peuvent être rognés.'); break;
      case 'trop-de-feuilles': warn('Trop de feuilles : choisis une taille plus petite.'); break;
      case 'feuilles-nombreuses': info('Beaucoup de feuilles à imprimer.'); break;
      case 'sans-recouvrement': info('Sans recouvrement, c\'est plus dur à coller.'); break;
      case 'une-feuille': info('Une seule feuille suffit.'); break;
      case 'sans-croix': info('Sans croix, l\'assemblage est moins précis.'); break;
      default: (a.bloquante ? warn : info)(`${String(a.titre ?? 'Attention').replace(/\.$/, '')}.`, a.action);
    }
  }
  // les plus graves d'abord ; trois lignes au plus
  out.sort((x, y) => Number(y.bloquante) - Number(x.bloquante) || (y.niveau === 'warn') - (x.niveau === 'warn'));
  return out.slice(0, 3);
}
