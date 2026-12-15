// Plans de page : fonctions pures qui renvoient un PlanDocument (JSON serialisable, mm, espace papier).
// Le meme plan sert au PDF (rendu/pdf.js) et, plus tard, a l'apercu.
import { ErreurImpression } from './unites.js';
import { orientationEchangeLesCotes } from './exif.js';
import { transformation, zoneVisible, tailleMax, MARGE_SECURITE_DEFAUT, fmtMm, rect, retrait } from './correction.js';
import { resoudreTaille } from './taille.js';
import { positionner } from './placement.js';
import { evaluerNettete, SEUIL_PPP_DEFAUT } from './nettete.js';
import { nomFichier } from './nom-fichier.js';
import { aplatir, boiteDessins } from './vectoriel.js';

const pagePlan = (papier, t, elements) => ({
  papier, transfo: { kx: t.kx, ky: t.ky, tx: t.tx, ty: t.ty }, corrige: t.corrige,
  zoneVisible: zoneVisible(papier, t), elements,
});

/** Traits de coupe autour d'un rectangle : 4 coins, `decalage` mm hors du rectangle, `longueur` mm. */
export function traitsDeCoupe(b, decalage = 2, longueur = 4) {
  const L = [];
  for (const [cx, dx] of [[b.x, -1], [b.x + b.l, 1]]) {
    for (const [cy, dy] of [[b.y, -1], [b.y + b.h, 1]]) {
      L.push({ type: 'ligne', de: [cx + dx * decalage, cy], a: [cx + dx * (decalage + longueur), cy], epaisseur: 0.15 });
      L.push({ type: 'ligne', de: [cx, cy + dy * decalage], a: [cx, cy + dy * (decalage + longueur)], epaisseur: 0.15 });
    }
  }
  return L;
}

/**
 * Une image a la taille voulue.
 * @param {object} o
 * @param {object} o.papier
 * @param {{id:string,largeurPx:number,hauteurPx:number,orientationExif?:number,mime?:string}} o.source  pixels du FICHIER
 * @param {object} o.requete  voir taille.js
 * @param {object|null} o.profil  profil d'imprimante, ou null (impression sans correction, avertie)
 * @param {object} [o.placement]  { ancre } ou { libre:{x,y} } ; defaut centre
 * @param {number} [o.margeSecurite]
 * @param {number} [o.seuilPpp]
 * @param {boolean} [o.coupe]  traits de coupe (defaut : non, pour une image seule)
 */
export function composerImageSeule({ papier, source, requete, profil = null, placement = { ancre: 'centre' },
  margeSecurite = MARGE_SECURITE_DEFAUT, seuilPpp = SEUIL_PPP_DEFAUT, coupe = false }) {
  const exif = source.orientationExif ?? 1;
  const echange = orientationEchangeLesCotes(exif);
  const px = { l: echange ? source.hauteurPx : source.largeurPx, h: echange ? source.largeurPx : source.hauteurPx };
  const ratio = px.l / px.h;

  const t = transformation(profil, papier);
  const zone = zoneVisible(papier, t);
  const { l, h } = resoudreTaille(requete, ratio, retrait(zone, margeSecurite)); // % de page : zone SURE (decision 14/12)

  // L'image corrigee (taille / k) doit tenir dans la page PDF <=> la taille reelle tient dans la zone imprimable.
  if (l > zone.l + 1e-6 || h > zone.h + 1e-6) {
    const m = tailleMax(zone, ratio);
    throw new ErreurImpression('trop-grande',
      `${fmtMm(l)} × ${fmtMm(h)} mm ne tient pas sur ${papier.libelle} : la zone imprimable fait ${fmtMm(zone.l)} × ${fmtMm(zone.h)} mm. `
      + `Taille maximale avec ces proportions : ${fmtMm(m.l)} × ${fmtMm(m.h)} mm.`,
      { demande: { l, h }, zone, max: m });
  }

  const { boite, avertissements: avPlace } = positionner({ l, h }, placement, papier, zone, margeSecurite);
  const { ppp, avertissements: avNet } = evaluerNettete({ largeurPx: px.l, hauteurPx: px.h, l, h, seuil: seuilPpp });

  const elements = [{ type: 'image', source: source.id, boite, orientationExif: exif }];
  if (coupe) elements.push(...traitsDeCoupe(boite));
  return {
    version: 1,
    nomFichier: nomFichier({ l, h, papier }),
    pages: [pagePlan(papier, t, elements)],
    avertissements: [...t.avertissements, ...avPlace, ...avNet],
    resume: { l, h, x: boite.x, y: boite.y, ppp, taillePdf: { l: l / t.kx, h: h / t.ky }, correction: { kx: t.kx, ky: t.ky } },
  };
}

/**
 * Un contenu VECTORIEL (patron, gabarit) a taille reelle : meme zone, meme placement, meme correction qu'une image.
 * La boite placee est celle du dessin trait compris (un trait de bord ne doit pas sortir de la zone imprimable).
 * @param {object} o
 * @param {object} o.papier
 * @param {object} o.contenu        contenuVectoriel (vectoriel.js), en mm reels
 * @param {string} [o.id]           cle du contenu dans plan.contenus
 * @param {object|null} [o.profil]
 * @param {object} [o.placement]    { ancre } ou { libre:{x,y} } (coin haut-gauche de la boite, trait compris)
 * @param {number} [o.echelle]      1 = taille reelle (defaut) ; les epaisseurs de trait restent reelles
 * @param {number} [o.margeSecurite]
 */
export function composerVectoriel({ papier, contenu, id = 'vectoriel', profil = null, placement = { ancre: 'centre' },
  margeSecurite = MARGE_SECURITE_DEFAUT, echelle = 1, prefixe = 'echelle' }) {
  const t = transformation(profil, papier);
  const zone = zoneVisible(papier, t);
  const { dessins, avertissements: avVec } = aplatir(contenu, { echelle });
  const bt = boiteDessins(dessins, true), bg = boiteDessins(dessins, false);
  if (bt.l > zone.l + 1e-6 || bt.h > zone.h + 1e-6) {
    throw new ErreurImpression('trop-grande',
      `Le dessin (${fmtMm(bt.l)} × ${fmtMm(bt.h)} mm) ne tient pas sur ${papier.libelle} : la zone imprimable fait ${fmtMm(zone.l)} × ${fmtMm(zone.h)} mm. `
      + 'Tournez-le, prenez un papier plus grand, ou passez en affiche.', { demande: { l: bt.l, h: bt.h }, zone });
  }
  const { boite, avertissements: avPlace } = positionner({ l: bt.l, h: bt.h }, placement, papier, zone, margeSecurite);
  const origine = [boite.x - bt.x, boite.y - bt.y];
  const elements = [{ type: 'vectoriel', source: id, echelle, origine, boite }];
  return {
    version: 1, type: 'vectoriel',
    nomFichier: nomFichier({ l: bg.l, h: bg.h, papier, prefixe }),
    contenus: { [id]: contenu },
    pages: [pagePlan(papier, t, elements)],
    avertissements: [...t.avertissements, ...avPlace.map((a) => ({ ...a, message: a.message.replace('L\'image', 'Le dessin') })), ...avVec],
    resume: { l: bg.l, h: bg.h, origine, boite, boiteDessin: { x: origine[0] + bg.x, y: origine[1] + bg.y, l: bg.l, h: bg.h },
      traitMax: bt.traitMax, correction: { kx: t.kx, ky: t.ky }, taillePdf: { l: bg.l / t.kx, h: bg.h / t.ky } },
  };
}

/**
 * Page de controle : carre de 10 cm (ou `cote`) corrige par le profil. A imprimer par le meme chemin que le profil,
 * puis mesurer : il doit faire 100 mm, au 1/2 mm pres.
 */
export function composerControle({ papier, profil = null, cote = 100, margeSecurite = MARGE_SECURITE_DEFAUT }) {
  const t = transformation(profil, papier);
  const zone = zoneVisible(papier, t);
  if (cote + 2 * 16 > zone.l || cote + 60 > zone.h) {
    throw new ErreurImpression('trop-grande', `Le carré de ${cote / 10} cm et ses légendes ne tiennent pas sur ${papier.libelle}.`, { zone });
  }
  const { boite } = positionner({ l: cote, h: cote }, { ancre: 'centre' }, papier, zone, margeSecurite);
  const cx = boite.x + cote / 2;
  const txt = (texte, y, corps = 8, ancre = 'milieu', gras = false) => ({ type: 'texte', texte, pos: [cx, y], corps, ancre, gras });
  const nomProfil = profil ? `${profil.nom} · ${profil.chemin.service === 'android' ? 'Android' : 'HP Smart'} · ${profil.chemin.mode === 'ajuster' ? 'Ajuster' : 'Remplir'}` : 'sans profil (aucune correction)';
  const elements = [
    { type: 'carre-controle', x: boite.x, y: boite.y, cote },
    txt('ÉCHELLE · page de contrôle', boite.y - 17, 10, 'milieu', true),
    txt(`Profil : ${nomProfil}`, boite.y - 11, 7),
    txt(profil ? `Correction appliquée : ×${(1 / profil.kx).toFixed(4)} en largeur, ×${(1 / profil.ky).toFixed(4)} en hauteur` : 'Attention : sans correction, le carré sera plus petit que 10 cm.', boite.y - 6, 6.5),
    txt('Ce carré doit mesurer 100 × 100 mm (à 1 mm près)', boite.y + cote + 8, 8),
    txt('largeur mesurée : ________ mm     hauteur mesurée : ________ mm', boite.y + cote + 16, 8),
  ];
  return {
    version: 1,
    nomFichier: `echelle_controle_10cm_${papier.fichier}.pdf`,
    pages: [pagePlan(papier, t, elements)],
    avertissements: t.avertissements,
    resume: { cote, x: boite.x, y: boite.y },
  };
}
