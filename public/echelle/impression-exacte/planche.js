// Planche : plusieurs images sur une ou plusieurs feuilles. Fonctions pures, mm REELS (espace papier, avant correction).
// Le plan produit a le meme format que composerImageSeule : rendu/pdf.js le dessine avec la meme matrice kx, ky.
//
// Idee (en une phrase) : on range les images comme des livres sur des etageres. Chaque etagere est une ligne
// d'images posees cote a cote, alignees en haut ; sa hauteur est celle de sa plus grande image. Quand la ligne
// est pleine on ouvre une etagere en dessous ; quand la page est pleine, on ouvre une page.
import { ErreurImpression, EPS, formaterFr } from './unites.js';
import { TRANSFORMS_EXIF, orientationEchangeLesCotes } from './exif.js';
import { transformation, zoneVisible, tailleMax, retrait, rect, dansZone, fmtMm, MARGE_SECURITE_DEFAUT } from './correction.js';
import { resoudreTaille } from './taille.js';
import { evaluerNettete, SEUIL_PPP_DEFAUT } from './nettete.js';

export const ESPACEMENT_DEFAUT = 5; // mm (decision KALONG : traits de coupe complets, >= 4,25 mm)
/** Traits de coupe de planche : `decalage` mm hors de l'image, `longueur` mm ; `jeu` = distance mini a une image voisine. */
export const TRAIT_COUPE = Object.freeze({ decalage: 1, longueur: 3, epaisseur: 0.15, jeu: 0.25, minimum: 1 });
/** Espacement qui laisse des traits de coupe complets entre deux images : 1 + 3 + 0,25 = 4,25 mm. */
export const ESPACEMENT_TRAITS_COMPLETS = TRAIT_COUPE.decalage + TRAIT_COUPE.longueur + TRAIT_COUPE.jeu;

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
export const messagePages = (nImages, nPages) => `${pluriel(nImages, 'image')} sur ${pluriel(nPages, 'page')}`;

// ---------------------------------------------------------------------------------------------------------------
// Orientation

/** Orientation EXIF equivalente a « orientation `o`, puis quart de tour horaire » : aucune image n'est reencodee. */
export function orientationTournee(o = 1) {
  const f = TRANSFORMS_EXIF[o] ?? TRANSFORMS_EXIF[1];
  const cible = (u, v) => { const [x, y] = f(u, v); return [1 - y, x]; }; // quart de tour horaire de l'image affichee
  const essais = [[0, 0], [1, 0], [0, 1]];
  for (const [k, g] of Object.entries(TRANSFORMS_EXIF)) {
    if (essais.every(([u, v]) => { const a = g(u, v), b = cible(u, v); return a[0] === b[0] && a[1] === b[1]; })) return Number(k);
  }
  /* c8 ignore next */
  throw new Error('orientation introuvable');
}

/** Pixels de l'image AFFICHEE (apres orientation EXIF). */
function pixelsAffiches(source) {
  const exif = source.orientationExif ?? 1;
  const ech = orientationEchangeLesCotes(exif);
  return { exif, l: ech ? source.hauteurPx : source.largeurPx, h: ech ? source.largeurPx : source.hauteurPx };
}

// ---------------------------------------------------------------------------------------------------------------
// Rangement en etageres (coordonnees relatives : (0,0) = coin haut-gauche de la zone sure, W x H = zone sure)

const variantes = (t, rotation) => {
  const v = [{ l: t.l, h: t.h, tourne: false }];
  if (rotation && Math.abs(t.l - t.h) > EPS) v.push({ l: t.h, h: t.l, tourne: true });
  return v;
};

/**
 * Etageres. Ordre stable (defaut) : « Next-Fit » — on remplit dans l'ordre de lecture, sans jamais revenir en arriere.
 * `optimiser` : « First-Fit Decreasing Height » — tri par hauteur decroissante (tri stable), puis chaque image va sur
 * la premiere etagere (toutes pages confondues) ou elle tient.
 * `rotation` : une image peut etre tournee d'un quart de tour si c'est la seule facon de la poser a cet endroit
 * (jamais pour agrandir une etagere existante).
 * @param {{l:number,h:number}[]} tailles
 * @returns {{placements:{page:number,x:number,y:number,l:number,h:number,tourne:boolean}[], pages:number}}
 */
export function rangerEtageres(tailles, W, H, g, { optimiser = false, rotation = false } = {}) {
  const ordre = tailles.map((_, i) => i);
  if (optimiser) ordre.sort((a, b) => (tailles[b].h - tailles[a].h) || (a - b));
  const pages = []; // { etageres: [{ y, h, larg, n }] }
  const res = new Array(tailles.length);
  const bas = (P) => { const s = P.etageres.at(-1); return s ? s.y + s.h : 0; };
  const tientZone = (v) => v.l <= W + EPS && v.h <= H + EPS;

  const essaiEtagere = (s, v, derniere) => {
    const x = s.n ? s.larg + g : 0;
    if (x + v.l > W + EPS) return null;
    if (v.h > s.h + EPS && (!derniere || v.tourne || s.y + v.h > H + EPS)) return null;
    return x;
  };
  const poser = (i, p, s, v, x) => {
    res[i] = { page: p, x, y: s.y, l: v.l, h: v.h, tourne: v.tourne };
    s.larg = x + v.l; s.h = Math.max(s.h, v.h); s.n++;
  };
  const ouvrirEtagere = (P, v) => {
    const y = P.etageres.length ? bas(P) + g : 0;
    if (v.l > W + EPS || y + v.h > H + EPS) return null;
    const s = { y, h: v.h, larg: 0, n: 0 };
    P.etageres.push(s);
    return s;
  };

  for (const i of ordre) {
    const vs = variantes(tailles[i], rotation);
    if (!vs.some(tientZone)) throw new ErreurImpression('trop-grande', `L'élément n° ${i + 1} ne tient pas dans la zone sûre.`, { index: i });
    const premiere = optimiser ? 0 : Math.max(0, pages.length - 1);
    let fait = false;
    // 1) une etagere existante
    for (let p = premiere; p < pages.length && !fait; p++) {
      const ets = pages[p].etageres;
      for (let e = optimiser ? 0 : ets.length - 1; e < ets.length && !fait; e++) {
        for (const v of vs) {
          const x = essaiEtagere(ets[e], v, e === ets.length - 1);
          if (x !== null) { poser(i, p, ets[e], v, x); fait = true; break; }
        }
      }
    }
    // 2) une nouvelle etagere sur une page existante
    for (let p = premiere; p < pages.length && !fait; p++) {
      for (const v of vs) {
        const s = ouvrirEtagere(pages[p], v);
        if (s) { poser(i, p, s, v, 0); fait = true; break; }
      }
    }
    // 3) une nouvelle page
    if (!fait) {
      const P = { etageres: [] }; pages.push(P);
      const v = vs.find(tientZone);
      poser(i, pages.length - 1, ouvrirEtagere(P, v), v, 0);
    }
  }
  return { placements: res, pages: pages.length };
}

/**
 * Meme image repetee : meilleure page = `i` lignes droites puis `j` lignes tournees (si rotation permise).
 * Une ligne droite contient `colonnes` images ; une ligne tournee, `colonnesTournees`. On essaie tous les `i`.
 * Sans rotation, c'est la grille classique : floor((W+g)/(l+g)) x floor((H+g)/(h+g)).
 */
export function grilleRepetition(l, h, W, H, g, rotation = false) {
  const combien = (a, A) => (a <= A + EPS ? Math.floor((A + g + EPS) / (a + g)) : 0);
  const tournable = rotation && Math.abs(l - h) > EPS;
  const colonnes = h <= H + EPS ? combien(l, W) : 0;
  const colonnesTournees = tournable && l <= H + EPS ? combien(h, W) : 0;
  const iMax = colonnes ? combien(h, H) : 0;
  let best = { parPage: 0, colonnes, lignes: 0, colonnesTournees, lignesTournees: 0 };
  for (let i = 0; i <= iMax; i++) {
    const reste = H + g - i * (h + g);
    const j = colonnesTournees ? Math.max(0, Math.floor((reste + EPS) / (l + g))) : 0;
    const n = i * colonnes + j * colonnesTournees;
    if (n > best.parPage) best = { parPage: n, colonnes, lignes: i, colonnesTournees, lignesTournees: j };
  }
  return best;
}

/** Place `n` exemplaires selon la grille : lignes droites d'abord, puis lignes tournees ; page suivante si besoin. */
export function rangerRepetition(n, l, h, W, H, g, rotation = false) {
  const G = grilleRepetition(l, h, W, H, g, rotation);
  if (!G.parPage) throw new ErreurImpression('trop-grande', 'L\'image ne tient pas dans la zone sûre.', {});
  const lignes = [...Array(G.lignes).fill(false), ...Array(G.lignesTournees).fill(true)];
  const res = [];
  let page = 0;
  while (res.length < n) {
    let y = 0;
    for (const tourne of lignes) {
      const [cl, ch, nb] = tourne ? [h, l, G.colonnesTournees] : [l, h, G.colonnes];
      for (let c = 0; c < nb && res.length < n; c++) res.push({ page, x: c * (cl + g), y, l: cl, h: ch, tourne });
      y += ch + g;
      if (res.length >= n) break;
    }
    page++;
  }
  return { placements: res, pages: page, grille: G };
}

// ---------------------------------------------------------------------------------------------------------------
// Traits de coupe

/**
 * Traits aux 4 coins de chaque image, dans le prolongement des bords, a l'exterieur : de `decalage` a
 * `decalage + longueur` mm du coin. Chaque trait est raccourci pour s'arreter a `jeu` mm de toute image voisine
 * (et dans la zone imprimable) ; s'il resterait moins de `minimum` mm, il est supprime.
 * @param {{id:string,boite:object}[]} images  images d'UNE page
 * @param {object} limite  zone imprimable (espace papier)
 */
export function traitsDeCoupePlanche(images, limite, o = TRAIT_COUPE) {
  const lignes = [];
  let complets = 0, raccourcis = 0, supprimes = 0, plusCourt = Infinity;
  const c = o.jeu;
  images.forEach(({ id, boite: b }, k) => {
    for (const [cx, dx] of [[b.x, -1], [b.x + b.l, 1]]) {
      for (const [cy, dy] of [[b.y, -1], [b.y + b.h, 1]]) {
        for (const [ux, uy] of [[dx, 0], [0, dy]]) {
          // place libre depuis le coin, le long du trait
          let libre = (ux > 0 ? limite.x + limite.l - cx : ux < 0 ? cx - limite.x : uy > 0 ? limite.y + limite.h - cy : cy - limite.y) - o.epaisseur / 2;
          images.forEach(({ boite: r }, m) => {
            if (m === k) return;
            const x0 = r.x - c, x1 = r.x + r.l + c, y0 = r.y - c, y1 = r.y + r.h + c;
            let t0, t1;
            if (ux) {
              if (!(cy > y0 && cy < y1)) return;
              [t0, t1] = ux > 0 ? [x0 - cx, x1 - cx] : [cx - x1, cx - x0];
            } else {
              if (!(cx > x0 && cx < x1)) return;
              [t0, t1] = uy > 0 ? [y0 - cy, y1 - cy] : [cy - y1, cy - y0];
            }
            // voisine entierement avant le debut du trait (coin partage) : elle ne le gene pas
            if (t1 > o.decalage) libre = Math.min(libre, Math.max(t0, 0));
          });
          const fin = Math.min(o.decalage + o.longueur, libre);
          const long = fin - o.decalage;
          if (long < o.minimum - EPS) { supprimes++; continue; }
          if (long < o.longueur - EPS) { raccourcis++; plusCourt = Math.min(plusCourt, long); } else complets++;
          lignes.push({ type: 'ligne', role: 'coupe', pour: id,
            de: [cx + ux * o.decalage, cy + uy * o.decalage], a: [cx + ux * fin, cy + uy * fin], epaisseur: o.epaisseur });
        }
      }
    }
  });
  return { lignes, complets, raccourcis, supprimes, plusCourt: raccourcis ? plusCourt : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Validation (apres deplacement a la main)

const recouvrement = (a, b) =>
  Math.min(a.x + a.l, b.x + b.l) - Math.max(a.x, b.x) > EPS && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > EPS;

/**
 * Controle un plan de planche (ou n'importe quel plan dont les images ont un `id`) : chevauchements,
 * sorties de zone imprimable, images dans la marge de securite. Des images qui se touchent ne se chevauchent pas.
 * @returns {{ok:boolean, problemes:{code:string,message:string,page:number,ids:string[]}[]}}
 */
export function validerPlanche(plan) {
  const problemes = [];
  plan.pages.forEach((p, ip) => {
    const imgs = p.elements.filter((e) => e.type === 'image');
    const sure = p.zoneSure ?? p.zoneVisible;
    for (const e of imgs) {
      if (!dansZone(e.boite, p.zoneVisible)) {
        problemes.push({ code: 'depasse-zone', page: ip, ids: [e.id],
          message: `Page ${ip + 1} : l'image « ${e.id} » sort de la zone imprimable, une partie ne sera pas imprimée.` });
      } else if (!dansZone(e.boite, sure)) {
        problemes.push({ code: 'marge-securite', page: ip, ids: [e.id],
          message: `Page ${ip + 1} : l'image « ${e.id} » entre dans la marge de sécurité, le décalage du papier (±1 mm) peut la rogner.` });
      }
    }
    for (let a = 0; a < imgs.length; a++) {
      for (let b = a + 1; b < imgs.length; b++) {
        if (recouvrement(imgs[a].boite, imgs[b].boite)) {
          problemes.push({ code: 'chevauchement', page: ip, ids: [imgs[a].id, imgs[b].id],
            message: `Page ${ip + 1} : les images « ${imgs[a].id} » et « ${imgs[b].id} » se chevauchent.` });
        }
      }
    }
  });
  return { ok: problemes.length === 0, problemes };
}

// ---------------------------------------------------------------------------------------------------------------
// Composition

function zones(papier, profil, margeSecurite) {
  const t = transformation(profil, papier);
  const zone = zoneVisible(papier, t);
  const sure = retrait(zone, margeSecurite);
  if (sure.l <= 0 || sure.h <= 0) throw new ErreurImpression('zone-vide', `Avec ${margeSecurite} mm de marge, il ne reste aucune place sur ${papier.libelle}.`);
  return { t, zone, sure };
}

function erreurTropGrande(def, sure, papier, rotation) {
  const ratio = def.l / def.h;
  let max = tailleMax(sure, ratio);
  if (rotation) { const m = tailleMax(rect(0, 0, sure.h, sure.l), ratio); if (m.l > max.l) max = m; }
  return new ErreurImpression('trop-grande',
    `Image « ${def.id} » : ${fmtMm(def.l)} × ${fmtMm(def.h)} mm ne tient pas sur ${papier.libelle} : la zone sûre fait `
    + `${fmtMm(sure.l)} × ${fmtMm(sure.h)} mm. Taille maximale avec ces proportions : ${fmtMm(max.l)} × ${fmtMm(max.h)} mm`
    + `${rotation ? ' (en la tournant si besoin)' : ''}.`,
    { id: def.id, index: def.index, demande: { l: def.l, h: def.h }, zoneSure: sure, max });
}

const tient = (def, sure, rotation) => (def.l <= sure.l + EPS && def.h <= sure.h + EPS)
  || (rotation && def.h <= sure.l + EPS && def.l <= sure.h + EPS);

/** Definition d'image : taille reelle resolue (mm), pixels affiches, orientation. */
function definir(source, requete, sure, id, index) {
  if (!source || !(source.largeurPx > 0 && source.hauteurPx > 0)) throw new ErreurImpression('source-invalide', `Image n° ${index + 1} : dimensions en pixels manquantes.`);
  const px = pixelsAffiches(source);
  const { l, h } = resoudreTaille(requete, px.l / px.h, sure);
  return { id, index, source: source.id, exif: px.exif, pxL: px.l, pxH: px.h, l, h };
}

/**
 * Combien d'exemplaires d'une image tiennent sur une page : « 6 sur une page, 12 sur 2 pages ».
 */
export function capaciteRepetition({ papier, profil = null, source, requete, espacement = ESPACEMENT_DEFAUT,
  margeSecurite = MARGE_SECURITE_DEFAUT, rotation = false }) {
  const { sure } = zones(papier, profil, margeSecurite);
  const d = definir(source, requete, sure, source.id, 0);
  const G = grilleRepetition(d.l, d.h, sure.l, sure.h, espacement, rotation);
  if (!G.parPage) throw erreurTropGrande(d, sure, papier, rotation);
  return { ...G, l: d.l, h: d.h, pagesPour: (n) => Math.ceil(n / G.parPage),
    message: `${G.parPage} sur une page, ${2 * G.parPage} sur 2 pages` };
}

function nomFichierPlanche(boites, papier) {
  const f = papier.fichier ?? papier.libelle;
  const [b0] = boites;
  const memeTaille = boites.every((b) => Math.abs(b.l0 - b0.l0) < 0.05 && Math.abs(b.h0 - b0.h0) < 0.05);
  return memeTaille
    ? `echelle_planche_${boites.length}img_${formaterFr(b0.l0 / 10, 1)}x${formaterFr(b0.h0 / 10, 1)}cm_${f}.pdf`
    : `echelle_planche_${boites.length}img_${f}.pdf`;
}

/**
 * Planche : plusieurs images (chacune sa taille) ou une image repetee.
 * @param {object} o
 * @param {object} o.papier
 * @param {object|null} [o.profil]
 * @param {{source:object, requete:object, id?:string, nombre?:number}[]} [o.elements]  ordre = ordre de lecture
 * @param {{source:object, requete:object, nombre:number|'page'}} [o.repetition]  meme image N fois ('page' = remplir une page)
 * @param {number} [o.espacement]   mm entre deux images (defaut 3)
 * @param {number} [o.margeSecurite] mm en retrait de la zone imprimable (defaut 5)
 * @param {boolean} [o.coupe]       traits de coupe (defaut : oui pour la planche)
 * @param {boolean} [o.rotation]    tourner de 90° si ca tient mieux (defaut : non)
 * @param {boolean} [o.optimiser]   trier par hauteur decroissante (defaut : non, ordre stable)
 * @param {'centre'|'haut-gauche'} [o.alignement]  position du bloc d'images sur chaque page
 * @param {Record<string,{x:number,y:number,page?:number}>} [o.positions]  deplacements a la main (coin haut-gauche, mm papier)
 * @param {number} [o.seuilPpp]
 */
export function composerPlanche({ papier, profil = null, elements, repetition, espacement = ESPACEMENT_DEFAUT,
  margeSecurite = MARGE_SECURITE_DEFAUT, coupe = true, rotation = false, optimiser = false, alignement = 'centre',
  positions = {}, seuilPpp = SEUIL_PPP_DEFAUT }) {
  if (!(espacement >= 0 && espacement <= 100)) throw new ErreurImpression('espacement-invalide', 'Espacement : entre 0 et 100 mm.');
  const { t, zone, sure } = zones(papier, profil, margeSecurite);

  // 1. Definitions (une par image differente) et exemplaires
  const defs = [];
  const items = []; // { id, def }
  let grille = null;
  if (repetition) {
    const d = definir(repetition.source, repetition.requete, sure, repetition.source.id, 0);
    if (!tient(d, sure, rotation)) throw erreurTropGrande(d, sure, papier, rotation);
    grille = grilleRepetition(d.l, d.h, sure.l, sure.h, espacement, rotation);
    const n = repetition.nombre === 'page' ? grille.parPage : repetition.nombre;
    if (!(Number.isInteger(n) && n >= 1 && n <= 2000)) throw new ErreurImpression('nombre-invalide', 'Nombre d\'exemplaires : un entier entre 1 et 2000.');
    defs.push(d);
    for (let k = 0; k < n; k++) items.push({ id: `${d.id}-${k + 1}`, def: d });
  } else {
    if (!elements?.length) throw new ErreurImpression('planche-vide', 'Ajoutez au moins une image à la planche.');
    const vus = new Set();
    const unique = (base) => { let id = base, k = 2; while (vus.has(id)) id = `${base}~${k++}`; vus.add(id); return id; };
    elements.forEach((e, index) => {
      const n = e.nombre ?? 1;
      if (!(Number.isInteger(n) && n >= 1 && n <= 2000)) throw new ErreurImpression('nombre-invalide', `Image n° ${index + 1} : nombre d'exemplaires invalide.`);
      const base = e.id ?? e.source?.id ?? `image${index + 1}`;
      const d = definir(e.source, e.requete, sure, base, index);
      if (!tient(d, sure, rotation)) throw erreurTropGrande(d, sure, papier, rotation);
      defs.push(d);
      for (let k = 0; k < n; k++) items.push({ id: unique(n > 1 ? `${base}-${k + 1}` : base), def: d });
    });
  }

  // 2. Rangement automatique (coordonnees relatives a la zone sure)
  const { placements, pages: nbAuto } = repetition
    ? rangerRepetition(items.length, defs[0].l, defs[0].h, sure.l, sure.h, espacement, rotation)
    : rangerEtageres(items.map((it) => it.def), sure.l, sure.h, espacement, { optimiser, rotation });

  // 3. Bloc centre sur la feuille (borne a la zone sure), page par page
  const decal = [];
  for (let p = 0; p < nbAuto; p++) {
    const sur = placements.filter((q) => q.page === p);
    const bl = Math.max(...sur.map((q) => q.x + q.l)), bh = Math.max(...sur.map((q) => q.y + q.h));
    const borne = (v, a, b) => Math.min(Math.max(v, a), b);
    decal.push(alignement === 'haut-gauche' ? { x: sure.x, y: sure.y } : {
      x: borne((papier.largeur - bl) / 2, sure.x, sure.x + sure.l - bl),
      y: borne((papier.hauteur - bh) / 2, sure.y, sure.y + sure.h - bh) });
  }
  const poses = items.map((it, i) => {
    const q = placements[i];
    return { id: it.id, def: it.def, page: q.page, tourne: q.tourne, boite: rect(decal[q.page].x + q.x, decal[q.page].y + q.y, q.l, q.h) };
  });

  // 4. Deplacements a la main (les autres images ne bougent pas)
  const avertissements = [...t.avertissements];
  for (const [id, pos] of Object.entries(positions ?? {})) {
    const e = poses.find((x) => x.id === id);
    if (!e) { avertissements.push({ code: 'position-inconnue', message: `Position ignorée : aucune image « ${id} ».`, details: { id } }); continue; }
    const page = pos.page ?? e.page;
    if (!(Number.isInteger(page) && page >= 0 && page < nbAuto)) throw new ErreurImpression('placement-invalide', `Image « ${id} » : page ${page + 1} inexistante.`);
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) throw new ErreurImpression('placement-invalide', `Image « ${id} » : position invalide.`);
    e.page = page; e.boite = rect(pos.x, pos.y, e.boite.l, e.boite.h); e.manuel = true;
  }

  // 5. Pages du plan : images puis traits de coupe
  let coupes = { complets: 0, raccourcis: 0, supprimes: 0, plusCourt: null };
  const pagesPlan = [];
  for (let p = 0; p < nbAuto; p++) {
    const imgs = poses.filter((e) => e.page === p).map((e) => ({
      type: 'image', id: e.id, source: e.def.source, boite: e.boite,
      orientationExif: e.tourne ? orientationTournee(e.def.exif) : e.def.exif, tourne: e.tourne }));
    const elementsPage = [...imgs];
    if (coupe) {
      const r = traitsDeCoupePlanche(imgs, zone);
      elementsPage.push(...r.lignes);
      coupes = { complets: coupes.complets + r.complets, raccourcis: coupes.raccourcis + r.raccourcis, supprimes: coupes.supprimes + r.supprimes,
        plusCourt: r.plusCourt === null ? coupes.plusCourt : Math.min(coupes.plusCourt ?? Infinity, r.plusCourt) };
    }
    pagesPlan.push({ papier, transfo: { kx: t.kx, ky: t.ky, tx: t.tx, ty: t.ty }, corrige: t.corrige,
      zoneVisible: zone, zoneSure: sure, elements: elementsPage });
  }

  // 6. Avertissements
  for (const d of defs) {
    for (const a of evaluerNettete({ largeurPx: d.pxL, hauteurPx: d.pxH, l: d.l, h: d.h, seuil: seuilPpp }).avertissements) {
      avertissements.push({ ...a, message: `Image « ${d.id} » : ${a.message}`, details: { ...a.details, id: d.id } });
    }
  }
  const message = messagePages(items.length, nbAuto);
  if (nbAuto > 1) avertissements.push({ code: 'pages-ajoutees', message: `${message} : tout ne tient pas sur une feuille.`, details: { pages: nbAuto } });
  if (coupes.supprimes) {
    avertissements.push({ code: 'traits-supprimes', details: { ...coupes },
      message: `${pluriel(coupes.supprimes, 'trait')} de coupe supprimé${coupes.supprimes > 1 ? 's' : ''} : les images sont trop proches. `
        + `Coupez le long des bords des images voisines.` });
  }
  if (coupes.raccourcis) {
    avertissements.push({ code: 'traits-raccourcis', details: { ...coupes, espacementConseille: ESPACEMENT_TRAITS_COMPLETS },
      message: `${pluriel(coupes.raccourcis, 'trait')} de coupe raccourci${coupes.raccourcis > 1 ? 's' : ''} (jusqu'à ${fmtMm(coupes.plusCourt)} mm) `
        + `pour ne pas toucher les images voisines. Traits complets à partir de ${formaterFr(ESPACEMENT_TRAITS_COMPLETS, 2)} mm d'espacement.` });
  }
  const plan = {
    version: 1,
    type: 'planche',
    nomFichier: nomFichierPlanche(items.map((it) => ({ l0: it.def.l, h0: it.def.h })), papier),
    pages: pagesPlan,
    avertissements,
  };
  const validation = validerPlanche(plan);
  for (const pb of validation.problemes) avertissements.push({ code: pb.code, message: pb.message, details: { page: pb.page, ids: pb.ids } });

  plan.resume = {
    message, nbImages: items.length, nbPages: nbAuto,
    parPage: pagesPlan.map((p) => p.elements.filter((e) => e.type === 'image').length),
    espacement, margeSecurite, zoneSure: sure, correction: { kx: t.kx, ky: t.ky },
    repetition: grille ? { ...grille, message: `${grille.parPage} sur une page, ${2 * grille.parPage} sur 2 pages` } : null,
    traitsDeCoupe: coupe ? coupes : null,
    valide: validation.ok,
    elements: poses.map((e) => ({ id: e.id, source: e.def.source, page: e.page, ...e.boite, tourne: e.tourne, manuel: !!e.manuel,
      ppp: Math.min(e.def.pxL / (e.def.l / 25.4), e.def.pxH / (e.def.h / 25.4)),
      taillePdf: { l: e.boite.l / t.kx, h: e.boite.h / t.ky } })),
  };
  return plan;
}
