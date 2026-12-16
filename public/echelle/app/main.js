// Échelle · refonte grand public (direction B) : un ecran a la fois, trois parcours (image, planche, affiche).
// Tout est local : aucun appel reseau. Le moteur impression-exacte/ n'est pas touche.
import { rendrePdfOctets, FORMATS_TYPES } from '../impression-exacte/index.js';
import { S, $, fr, fixe, filtrerNombre, profilActif, sauver, surChangement, stock } from './etat.js';
import { lireImage, pixelsAffiches, MESSAGES } from './lecture-image.js';
import {
  calculer, construireAlertes, lireNombre, nomOrientation, PAPIERS_CHIPS, PERSO_MIN, PERSO_MAX, zones, construirePapier, margeEffective,
} from './calcul.js';
import { calculerPlanche, alertesPlanche, TAILLE_DEFAUT_MM, ELEMENTS_MAX } from './calcul-planche.js';
import { calculerAffiche, alertesAffiche } from './calcul-affiche.js';
import { Apercu } from './apercu.js';
import { ApercuPlanche, ApercuAffiche } from './apercu-multi.js';
import { replacerDans } from './apercu-geometrie.js';
import { pdfEnFichier, peutPartager, telecharger, partagerOuTelecharger, tailleLisible } from './sortie.js';
import { recupererPartages, aUnPartageEnAttente, ongletPourPartage } from './partage.js';
import { initMiseAJour } from './mise-a-jour.js';
import { premierLancementVu, marquerPremierLancementVu } from './stockage.js';
import { jauge, largeurNetteCm, messagesDepuis } from './messages.js';
import * as nav from './nav.js';
import { initEtalonnage, actionEtalonnage, preparerEcran, estEtalonne, libelleChemin } from './etalonnage.js';

let R = null;                 // dernier calcul : image seule
let P = null;                 // dernier calcul : planche
let A = null;                 // dernier calcul : affiche
let enCours = false;          // fabrication en cours
let persoInvalide = false;
let erreurFabrication = '';
let minuteur = 0;
let compteurSrc = 0, compteurEl = 0;

const apercu = new Apercu($('apercu'), { wMax: 250, hMax: 354, regles: true, interactif: true, cotes: false, onDeplacer: (p) => { S.placement = 'libre'; S.libre = p; modifie(); } });
const apercuPlanche = new ApercuPlanche($('pl-apercu'), {
  wMax: 240, hMax: 340,
  onDeplacer: (id, pos) => { S.planche.positions[id] = { x: pos.x, y: pos.y }; modifie(); },
  onChoisir: (id) => choisirDepuisApercu(id),
});
const apercuAffiche = new ApercuAffiche($('af-apercu'), { wMax: 220, hMax: 308 });

const ETAPES = { image: ['photo', 'taille', 'apercu', 'imprimer'], planche: ['photo', 'planche', 'imprimer'], affiche: ['photo', 'affiche', 'imprimer'] };
const VIGNETTES = [
  { id: 'identite', nom: 'Identité', sous: '3,5 × 4,5 cm' },
  { id: 'carte-postale', nom: 'Carte postale', sous: '14,8 × 10,5 cm' },
  { id: '10x15', nom: '10 × 15', sous: '10 × 15 cm' },
  { id: 'A6', nom: 'A6', sous: '10,5 × 14,8 cm' },
  { id: 'A5', nom: 'A5', sous: '14,8 × 21 cm' },
];
const PX_PAR_MM = 67 / 210; // A4 fantome des vignettes : 67 x 95 px

/* ---------- calcul / rendu ---------- */
function params() {
  return {
    image: S.image, papier: S.prefs.papier, orientation: S.prefs.orientation, perso: S.prefs.perso,
    mode: S.mode, texte: S.texte, unite: S.prefs.unite, pourcent: S.pourcent, format: S.format,
    placement: S.placement, libre: S.libre, coupe: S.coupe, profil: profilActif(), marge: S.prefs.margeSecurite, seuil: S.prefs.seuilPpp,
  };
}
function paramsPlanche() {
  const p = S.planche;
  return {
    images: p.images, elements: p.elements, repetition: p.repetition, selection: p.selection,
    nombre: p.nombre === 'page' ? 'page' : p.nombreTexte, espacement: p.espacement, coupe: p.coupe, optimiser: p.optimiser,
    rotation: p.rotation, positions: p.positions, papier: S.prefs.papier, orientation: S.prefs.orientation, perso: S.prefs.perso,
    unite: S.prefs.unite, profil: profilActif(), marge: S.prefs.margeSecurite, seuil: S.prefs.seuilPpp,
  };
}
function paramsAffiche() {
  const a = S.affiche;
  return {
    image: S.image, papier: S.prefs.papier, perso: S.prefs.perso, orientation: a.orientation, mode: a.mode, texte: a.texte,
    colonnes: a.colonnes, unite: S.prefs.unite, recouvrement: a.recouvrement, croix: a.croix, profil: profilActif(),
    marge: S.prefs.margeSecurite, seuil: S.prefs.seuilPpp,
  };
}
const vibrer = (ms) => { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(ms); };
function recalculer() {
  if (S.onglet === 'image') R = calculer(params());
  else if (S.onglet === 'planche') P = calculerPlanche(paramsPlanche());
  else A = calculerAffiche(paramsAffiche());
  rendre();
}
function modifie() { effacerResultat(); recalculer(); }
function modifieDiffere() { clearTimeout(minuteur); minuteur = setTimeout(modifie, 100); }
function effacerResultat(tous = false) {
  if (tous) S.resultats = { image: null, planche: null, affiche: null }; else S.resultats[S.onglet] = null;
  erreurFabrication = '';
}
const razPositions = () => { S.planche.positions = {}; };
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const unite = () => S.prefs.unite;
const texteDepuisMm = (mm) => (unite() === 'cm' ? fr(mm / 10, 2) : fr(mm, 1));
/** Texte pour un nombre saisi par − / + : « 12,0 » en cm. */
const texteStepper = (v) => (unite() === 'cm' ? fixe(v, 1) : fr(v, 1));
const pasTaille = () => (unite() === 'cm' ? 0.5 : 1);
const cmTxt = (mm) => fr(mm / 10, 1);

function rendre(nom = nav.ecranCourant()) {
  if (!nom) return;
  rendreEtapes();
  rendrePastilles();
  switch (nom) {
    case 'accueil': break;
    case 'photo': rendrePhoto(); break;
    case 'taille': rendreTaille(); break;
    case 'apercu': rendreApercu(); break;
    case 'imprimer': rendreImprimer(); break;
    case 'planche': rendrePlanche(); break;
    case 'affiche': rendreAffiche(); break;
    default: break;
  }
  preparerEcran(nom);
}

function rendreEtapes() {
  for (const el of document.querySelectorAll('[data-etapes]')) {
    const [genre, cle] = el.dataset.etapes.split(':');
    let liste, i;
    if (genre === 'cal') { liste = [1, 2, 3, 4]; i = Number(cle) - 1; } else { liste = ETAPES[S.onglet]; i = liste.indexOf(cle); }
    el.textContent = '';
    liste.forEach((_, k) => { const b = document.createElement('i'); b.className = genre === 'cal' && i === 3 ? 'done' : k < i ? 'done' : k === i ? 'on' : ''; el.append(b); });
    el.classList.toggle('n3', liste.length === 3);
    el.setAttribute('aria-label', genre === 'cal' && i === 3 ? 'Étalonnage terminé' : `Étape ${i + 1} sur ${liste.length}`);
  }
}

function libellePapier() {
  if (S.prefs.papier === 'perso') return 'Sur mesure';
  const nom = S.prefs.papier.replace('x', '×');
  return S.prefs.orientation === 'paysage' && S.onglet !== 'affiche' ? `${nom} paysage` : nom;
}

/** Pastille d'imprimante (accueil) et pastilles de papier. */
function rendrePastilles() {
  const p = profilActif();
  $('pill-nom').textContent = p ? p.nom : 'Mon imprimante';
  $('pill-coche').hidden = !estEtalonne(p);
  $('pill-imprimante').classList.toggle('vide', !estEtalonne(p));
  $('pill-imprimante').setAttribute('aria-label', p ? `${p.nom}, ${estEtalonne(p) ? 'étalonnée' : 'pas étalonnée'}. Ouvrir les réglages` : 'Mon imprimante, pas étalonnée. Ouvrir les réglages');
  for (const el of document.querySelectorAll('[data-papier-nom]')) {
    el.textContent = libellePapier();
    el.closest('button').setAttribute('aria-label', `Papier : ${libellePapier()}. Changer`);
  }
}

/* ---------- messages (une ligne + remede) ---------- */
function rendreMessages(conteneur, alertes, { reduction, succes = false, info = [] } = {}) {
  conteneur.textContent = '';
  const liste = messagesDepuis(alertes, { reduction });
  for (const t of info) liste.push({ id: 'info', niveau: 'info', texte: t, bloquante: false });
  if (!liste.length && succes) liste.push({ id: 'ok', niveau: 'ok', texte: 'Net et prêt à imprimer.', bloquante: false });
  for (const m of liste) {
    const d = document.createElement('div');
    d.className = `msg${m.niveau === 'warn' ? ' warn' : ''}`;
    d.setAttribute('role', m.bloquante ? 'alert' : 'status');
    const ic = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ic.setAttribute('class', `ic${m.niveau === 'warn' ? ' alerte' : ''}`); ic.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${m.niveau === 'warn' ? 'warn' : m.niveau === 'ok' ? 'check' : m.action?.id === 'etalonner' ? 'ruler' : 'check'}`);
    ic.append(use);
    const g = document.createElement('span'); g.className = 'g'; g.textContent = m.texte;
    d.append(ic, g);
    if (m.action) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'act'; b.textContent = m.action.libelle;
      b.addEventListener('click', () => actionAlerte(m.action));
      d.append(b);
    }
    conteneur.append(d);
  }
  return liste;
}

function actionAlerte(a) {
  if (a.id === 'etalonner') { nav.aller(a.versControle ? 'controle' : 'cal-1'); return; }
  if (a.id === 'ramener') {
    if (S.onglet === 'affiche') { S.affiche.mode = 'largeur'; S.affiche.texte = texteDepuisMm(a.largeurMm); }
    else { S.mode = 'largeur'; S.texte = texteDepuisMm(a.largeurMm); }
    modifie();
  } else if (a.id === 'replacer') {
    const p = replacerDans({ x: R.boite.x, y: R.boite.y }, R.boite, R.zones.sure);
    S.placement = 'libre'; S.libre = p; modifie();
  } else if (a.id === 'ramener-planche') {
    const el = S.planche.elements.find((e) => e.id === a.elId || e.src === a.elId);
    if (el) { el.mode = 'largeur'; el.texte = texteDepuisMm(a.largeurMm); razPositions(); modifie(); }
  } else if (a.id === 'reduire-planche') {
    for (const x of a.liste) { const el = S.planche.elements.find((e) => e.id === x.elId); if (el) { el.mode = 'largeur'; el.texte = texteDepuisMm(x.largeurMm); } }
    razPositions(); modifie();
  } else if (a.id === 'ranger-auto') { razPositions(); modifie(); }
}

/** Gauge + mot a partir des ppp reels. */
function rendreJauge(conteneur, ppp) {
  const j = jauge(ppp, S.prefs.seuilPpp);
  conteneur.querySelector('.mot').textContent = j.mot;
  const g = conteneur.querySelector('.gauge');
  [...g.children].forEach((b, i) => b.classList.toggle('on', i < j.barres));
  g.classList.toggle('low', j.bas); conteneur.classList.toggle('low', j.bas);
  conteneur.setAttribute('aria-label', `Netteté : ${j.mot}`);
}

/* ======================================================================================================
   PHOTO
   ====================================================================================================== */
function rendrePhoto() {
  const plan = S.onglet === 'planche';
  $('t-photo').textContent = plan ? 'Choisis tes photos.' : 'Choisis ta photo.';
  const img = S.onglet === 'planche' ? null : S.image;
  $('zone-photo-titre').textContent = img ? img.nom : plan ? 'Ouvrir la galerie' : 'Ouvrir la galerie';
  const px = img && pixelsAffiches(img);
  $('zone-photo-sous').textContent = img ? `${px.l} × ${px.h} px · toucher pour changer` : plan ? 'Plusieurs photos d\'un coup · JPEG, PNG ou WebP' : 'JPEG, PNG ou WebP';
  $('photo-pied').hidden = !img;
  $('fichier').multiple = plan;
}

function montrerErreurPhoto(texte) { const m = $('photo-msg'); m.hidden = !texte; m.querySelector('.g').textContent = texte ?? ''; }

/** Image courante (flux Image et Affiche : une seule image). */
async function chargerFichier(fichier) {
  montrerErreurPhoto('');
  let img;
  try { img = await lireImage(fichier); }
  catch (e) { montrerErreurPhoto(e.code === 'format' ? MESSAGES.format : MESSAGES.illisible); return false; }
  if (S.image?.url) URL.revokeObjectURL(S.image.url);
  S.image = img; S.libre = null; if (S.placement === 'libre') S.placement = 'centre';
  effacerResultat(true);
  // taille de depart : environ la moitie de la zone sure, arrondie a 5 mm
  S.mode = 'largeur';
  let l = 100;
  try {
    const z = zones(construirePapier({ papier: S.prefs.papier, orientation: S.prefs.orientation, perso: S.prefs.perso }), profilActif(), margeEffective(S.prefs.margeSecurite, S.coupe));
    l = Math.max(10, Math.round(z.sure.l / 2 / 5) * 5);
  } catch { /* papier perso invalide : valeur par defaut */ }
  S.texte = unite() === 'cm' ? fr(l / 10, 1) : fr(l, 0);
  return true;
}

/* ======================================================================================================
   TAILLE
   ====================================================================================================== */
let cleVignettes = '';
function construireVignettes() {
  const img = S.image, ratio = pixelsAffiches(img).l / pixelsAffiches(img).h;
  const cle = `${img.url}|${ratio >= 1}`;
  if (cle === cleVignettes) return;
  cleVignettes = cle;
  const c = $('vignettes'); c.textContent = '';
  const ajouter = (id, nom, sous, l, h, handler) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'vg'; b.dataset.id = id;
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false'); b.setAttribute('aria-label', `${nom}, ${sous}`);
    const tick = document.createElement('span'); tick.className = 'tick';
    tick.innerHTML = '<svg class="ic s16" aria-hidden="true"><use href="#i-check"/></svg>';
    const gh = document.createElement('span'); gh.className = 'gh';
    const v = document.createElement('span'); v.className = 'v'; v.style.width = `${Math.round(l)}px`; v.style.height = `${Math.round(h)}px`;
    const im = document.createElement('img'); im.alt = ''; im.src = img.url; im.className = 'pic'; im.style.width = '100%'; im.style.height = '100%'; im.style.objectFit = 'fill'; im.style.display = 'block';
    v.append(im); gh.append(v);
    const t = document.createElement('b'); t.textContent = nom;
    const s = document.createElement('small'); s.textContent = sous;
    b.append(tick, gh, t, s);
    b.addEventListener('click', handler);
    c.append(b);
  };
  for (const f of VIGNETTES) {
    const [bl, bh] = ratio >= 1 ? [Math.max(...FORMATS_TYPES[f.id]), Math.min(...FORMATS_TYPES[f.id])] : [Math.min(...FORMATS_TYPES[f.id]), Math.max(...FORMATS_TYPES[f.id])];
    const l = Math.min(bl, bh * ratio), h = l / ratio;
    ajouter(f.id, f.nom, f.sous, Math.max(8, l * PX_PAR_MM), Math.max(8, h * PX_PAR_MM), () => { S.mode = 'format'; S.format = f.id; modifie(); });
  }
  const lp = Math.min(63, 90 * ratio), hp = lp / ratio;
  ajouter('pleine', 'Pleine page', 'A4', lp, hp, () => { S.mode = 'pourcent'; S.pourcent = 100; modifie(); });
}

function rendreTaille() {
  if (!S.image) return;
  construireVignettes();
  const sel = S.mode === 'format' ? S.format : S.mode === 'pourcent' && S.pourcent === 100 ? 'pleine' : null;
  for (const b of $('vignettes').children) b.setAttribute('aria-checked', String(b.dataset.id === sel));
  $('vignettes').querySelector('[data-id="pleine"] small').textContent = R?.papier?.libelle ?? 'A4';

  const plan = R?.plan;
  const sur = S.mode === 'largeur' || S.mode === 'hauteur' || S.mode === 'pourcent';
  $('carte-mesure').classList.toggle('actif', sur);
  for (const b of $('seg-unite').children) b.setAttribute('aria-checked', String(b.dataset.unite === unite()));
  $('seg-unite').hidden = S.mode === 'pourcent';
  $('seg-pourcent').hidden = !S.prefs.pourcentPage && S.mode !== 'pourcent';
  const coteActif = S.mode === 'pourcent' ? 'pourcent' : S.mode === 'hauteur' ? 'hauteur' : 'largeur';
  for (const b of $('seg-cote').children) b.setAttribute('aria-checked', String(b.dataset.mode === coteActif));
  const saisie = $('saisie-taille');
  if (document.activeElement !== saisie) {
    if (S.mode === 'pourcent') saisie.value = Number.isFinite(S.pourcent) ? fr(S.pourcent, 1) : '';
    else if (S.mode === 'format') saisie.value = plan ? texteStepper(unite() === 'cm' ? plan.resume.l / 10 : plan.resume.l) : '';
    else saisie.value = S.texte;
  }
  saisie.setAttribute('aria-label', S.mode === 'pourcent' ? 'Pourcentage de la page' : S.mode === 'hauteur' ? `Hauteur en ${unite()}` : `Largeur en ${unite()}`);
  const erreurTaille = !!R?.erreur && R.erreur.code !== 'papier-invalide';
  saisie.setAttribute('aria-invalid', String(erreurTaille));

  const alertes = R ? construireAlertes(R, S) : [];
  const liste = rendreMessages($('taille-msgs'), alertes, { reduction: reductionNettete() });
  const bloque = !plan || alertes.some((a) => a.bloquante) || persoInvalide;
  $('cta-taille').disabled = bloque;
  void liste;
}

/** Remede de nettete pour l'image seule : largeur la plus grande qui reste au seuil. */
function reductionNettete() {
  if (!R?.px) return undefined;
  const cmMax = largeurNetteCm(R.px.l, S.prefs.seuilPpp);
  return cmMax > 0 ? { largeurMm: cmMax * 10 } : undefined;
}

function changerMode(m) {
  if (m === S.mode) return;
  const r = R?.plan?.resume;
  if (r) {
    if (m === 'largeur') S.texte = texteDepuisMm(r.l);
    else if (m === 'hauteur') S.texte = texteDepuisMm(r.h);
    else if (m === 'pourcent' && R.max) S.pourcent = Math.min(1000, Math.max(1, Math.round((r.l / R.max.l) * 1000) / 10));
  }
  S.mode = m; modifie();
}

/** − / + sur le nombre : repart de la taille actuelle (largeur) si on vient d'un format. */
function pasSurMesure(sens) {
  if (S.mode === 'pourcent') { S.pourcent = Math.min(1000, Math.max(1, Math.round((S.pourcent || 50) + sens * 5))); modifie(); return; }
  if (S.mode === 'format') { const r = R?.plan?.resume; S.mode = 'largeur'; if (r) S.texte = texteDepuisMm(r.l); }
  const v = lireNombre(S.texte);
  const base = Number.isFinite(v) ? v : 10;
  const neuf = Math.max(pasTaille(), Math.round((base + sens * pasTaille()) * 100) / 100);
  S.texte = texteStepper(neuf); $('saisie-taille').value = S.texte; modifie();
}

/** Les trois flux partagent l'unite : toutes les tailles saisies sont converties. */
function changerUnite(u) {
  if (u === unite()) return;
  const conv = (t) => { const v = lireNombre(t); return Number.isFinite(v) ? (u === 'cm' ? fr(v / 10, 2) : fr(v * 10, 1)) : t; };
  S.texte = conv(S.texte);
  S.affiche.texte = conv(S.affiche.texte);
  for (const el of S.planche.elements) el.texte = conv(el.texte);
  S.prefs.unite = u; sauver();
  modifie();
}

/* ======================================================================================================
   APERCU (image seule)
   ====================================================================================================== */
function rendreApercu() {
  const img = S.image;
  if (!img || !R?.papier) return;
  const plan = R.plan;
  const boite = R.boite ?? null;
  const hors = !!plan?.avertissements.some((a) => a.code === 'depasse-zone' || a.code === 'marge-securite');
  const etiquette = boite
    ? `Aperçu : image de ${cmTxt(boite.l)} par ${cmTxt(boite.h)} centimètres sur une feuille ${nomOrientation(R.papier)}`
    : `Aperçu : feuille ${nomOrientation(R.papier)}, aucune taille valide`;
  apercu.maj({ papier: R.papier, sure: R.zones.sure, boite, cadreFormat: null, url: img.url, hors, etiquette });
  $('ap-taille').textContent = plan ? `${cmTxt(plan.resume.l)} × ${cmTxt(plan.resume.h)} cm` : '—';
  $('ap-net').hidden = !plan;
  if (plan) rendreJauge($('ap-net'), plan.resume.ppp);
  for (const b of $('seg-place').children) b.setAttribute('aria-checked', String(b.dataset.place === (S.placement === 'libre' ? 'libre' : S.placement === 'centre' ? 'centre' : 'haut-gauche')));
  const alertes = R ? construireAlertes(R, S) : [];
  const infos = S.placement === 'libre' ? ['Glisse l\'image du doigt sur la feuille.'] : [];
  rendreMessages($('apercu-msgs'), alertes, { reduction: reductionNettete(), succes: !!plan && !infos.length, info: infos });
  const bloque = !plan || alertes.some((a) => a.bloquante) || persoInvalide;
  const b = $('cta-creer');
  b.disabled = bloque || enCours;
  b.textContent = enCours ? 'Création…' : alertes.some((a) => a.id === 'nettete') ? 'Créer le PDF quand même' : 'Créer le PDF';
}

/* ======================================================================================================
   IMPRIMER
   ====================================================================================================== */
function rendreImprimer() {
  const res = S.resultats[S.onglet];
  const p = profilActif();
  const remplir = p?.chemin.mode === 'remplir';
  $('t-imprimer').textContent = remplir ? 'Choisis « Remplir la page ».' : 'Choisis « Ajuster ».';
  $('imp-sous').textContent = p?.chemin.service === 'hpsmart' ? 'Dans l\'appli HP Smart.' : 'Dans le menu d\'impression d\'Android.';
  $('imp-imprimante').textContent = p?.nom ?? 'Ton imprimante';
  $('imp-mode').textContent = remplir ? 'Remplir la page' : 'Ajuster';
  $('imp-pas').textContent = remplir ? 'Pas « Ajuster ».' : 'Pas « Remplir la page ».';
  const papierPdf = S.onglet === 'planche' ? P?.papier : S.onglet === 'affiche' ? A?.plan?.pages?.[0]?.papier : R?.papier;
  $('imp-papier').textContent = papierPdf?.libelle ?? 'A4';
  const partage = !!res && peutPartager(res.fichier);
  $('cta-imprimer').querySelector('span').textContent = partage || !res ? 'Imprimer' : 'Télécharger le PDF';
  $('btn-telecharger').hidden = !partage;
  $('cta-imprimer').disabled = !res; $('btn-telecharger').disabled = !res;
  const nom = $('imp-nom');
  nom.classList.toggle('erreur', !!erreurFabrication);
  nom.textContent = erreurFabrication || (res ? `${res.fichier.name} · ${tailleLisible(res.fichier.size)}${res.pages > 1 ? ` · ${res.pages} pages` : ''}` : 'Le PDF n\'est pas encore créé.');
}

async function fabriquer() {
  const flux = S.onglet;
  const plan = flux === 'image' ? R?.plan : flux === 'planche' ? P?.plan : A?.plan;
  if (!plan || enCours) return;
  if (S.resultats[flux]) { nav.aller('imprimer'); return; } // deja cree : on ne le refabrique pas
  enCours = true; erreurFabrication = ''; rendre();
  try {
    await new Promise((r) => setTimeout(r, 30)); // laisse le navigateur peindre « Création… »
    const pdfLib = await import('../vendor/pdf-lib.esm.min.js');
    let images;
    if (flux === 'planche') {
      images = {};
      for (const el of S.planche.elements) if (S.planche.images[el.src]) images[el.src] = S.planche.images[el.src].octets;
    } else images = { img: S.image.octets };
    const octets = await rendrePdfOctets(plan, { pdfLib, images });
    S.resultats[flux] = { fichier: pdfEnFichier(octets, plan.nomFichier), pages: plan.pages.length };
    vibrer(20);
    enCours = false;
    nav.aller('imprimer');
  } catch (e) {
    erreurFabrication = `Impossible de créer le PDF : ${e?.message ?? e}`;
    enCours = false; nav.aller('imprimer');
  } finally { enCours = false; rendre(); }
}

/* ======================================================================================================
   PLANCHE
   ====================================================================================================== */
const elementDe = (id) => S.planche.elements.find((e) => e.id === id || e.src === id || id.startsWith(`${e.src}-`));
const elementActif = () => S.planche.elements.find((e) => e.id === S.planche.selection) ?? S.planche.elements[0] ?? null;

function choisirDepuisApercu(id) {
  if (S.planche.repetition) return;
  const el = elementDe(id);
  if (el && S.planche.selection !== el.id) { S.planche.selection = el.id; majSelectionListe(); }
}
function majSelectionListe() { for (const li of $('pl-liste').children) li.setAttribute('aria-current', String(li.dataset.id === S.planche.selection)); }

const nombrePlanche = () => {
  const p = S.planche, res = P?.plan?.resume;
  if (p.nombre === 'page') return res?.nbImages ?? P?.capacite?.parPage ?? 1;
  return Math.max(1, Number(p.nombreTexte) || 1);
};

/** Liste des images, reconstruite a chaque rendu (peu d'elements ; jamais de saisie libre dedans). */
function renderListePlanche() {
  const p = S.planche, ul = $('pl-liste');
  ul.textContent = '';
  const res = P?.plan?.resume;
  const visibles = p.repetition ? [elementActif()].filter(Boolean) : p.elements;
  for (const el of visibles) {
    const i = p.elements.indexOf(el), img = p.images[el.src];
    const info = res?.elements.find((x) => x.id === el.id) ?? (p.repetition ? res?.elements[0] : null);
    const li = document.createElement('li'); li.className = 'pl-item'; li.dataset.id = el.id;
    li.setAttribute('aria-current', String(!p.repetition && el.id === p.selection));
    const th = document.createElement('div'); th.className = 'th'; const im = document.createElement('img'); im.alt = ''; im.src = img.url; th.append(im);
    const g = document.createElement('button'); g.type = 'button'; g.className = 'g';
    g.setAttribute('aria-label', p.repetition ? 'Image répétée' : `Choisir l'image ${i + 1}`);
    const t = document.createElement('span'); t.textContent = p.repetition ? 'Répétée' : `Image ${i + 1}`;
    const s = document.createElement('small');
    if (info) {
      const faible = info.ppp < S.prefs.seuilPpp - 1e-9;
      s.textContent = `${cmTxt(info.l)} × ${cmTxt(info.h)} cm${faible ? ' · floue' : ''}`; s.classList.toggle('faible', faible);
    } else s.textContent = `${pixelsAffiches(img).l} × ${pixelsAffiches(img).h} px`;
    g.append(t, s);
    g.addEventListener('click', () => { p.selection = el.id; majSelectionListe(); modifieDiffere(); });
    li.append(th, g);
    if (p.repetition) {
      const moins = stepBtn('i-minus', 'Un exemplaire de moins', () => pasNombre(-1));
      const n = document.createElement('b'); n.className = 'nb'; n.id = 'pl-n'; n.textContent = String(nombrePlanche());
      n.setAttribute('aria-label', `${nombrePlanche()} exemplaires`);
      const plus = stepBtn('i-plus', 'Un exemplaire de plus', () => pasNombre(1));
      li.append(moins, n, plus);
    } else {
      const lh = document.createElement('div'); lh.className = 'pl-ctrl';
      const moins = stepBtn('i-minus', `Image ${i + 1} : moins grande`, () => pasElement(el, -1));
      const val = document.createElement('b'); val.className = 'nb'; val.textContent = `${el.texte || '—'} ${unite()}`; val.setAttribute('aria-label', `${el.mode === 'hauteur' ? 'Hauteur' : 'Largeur'} de l'image ${i + 1}`);
      const plus = stepBtn('i-plus', `Image ${i + 1} : plus grande`, () => pasElement(el, 1));
      const sup = document.createElement('button'); sup.type = 'button'; sup.className = 'sup'; sup.setAttribute('aria-label', `Retirer l'image ${i + 1}`);
      sup.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-x"/></svg>';
      sup.addEventListener('click', () => supprimerElement(el.id));
      lh.append(moins, val, plus);
      li.append(sup, lh);
    }
    ul.append(li);
  }
}

function stepBtn(icone, libelle, fn) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'stp m'; b.setAttribute('aria-label', libelle);
  b.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#${icone}"/></svg>`;
  b.addEventListener('click', fn);
  return b;
}

function pasElement(el, sens) {
  const v = lireNombre(el.texte), base = Number.isFinite(v) ? v : 5;
  el.mode = 'largeur';
  el.texte = texteStepper(Math.max(pasTaille(), Math.round((base + sens * pasTaille()) * 100) / 100));
  razPositions(); modifie();
}
function pasNombre(sens) {
  const p = S.planche, n = nombrePlanche();
  p.nombre = 'n'; p.nombreTexte = String(Math.min(2000, Math.max(1, n + sens)));
  razPositions(); p.page = 0; modifie();
}
function supprimerElement(id) {
  const p = S.planche;
  p.elements = p.elements.filter((e) => e.id !== id);
  for (const src of Object.keys(p.images)) {
    if (!p.elements.some((e) => e.src === src)) { URL.revokeObjectURL(p.images[src].url); delete p.images[src]; }
  }
  if (!p.elements.some((e) => e.id === p.selection)) p.selection = p.elements[0]?.id ?? null;
  p.page = 0; razPositions(); effacerResultat();
  if (!p.elements.length) { P = null; nav.retour(); return; }
  recalculer();
}

function montrerMessagePlanche(texte) { const m = $('pl-msg-image'); m.hidden = !texte; m.querySelector('.g').textContent = texte ?? ''; }

async function ajouterPlanche(fichiers) {
  const p = S.planche;
  montrerMessagePlanche(''); montrerErreurPhoto('');
  let ignorees = 0, trop = 0;
  for (const f of fichiers) {
    if (p.elements.length >= ELEMENTS_MAX) { trop++; continue; }
    try {
      const img = await lireImage(f);
      const src = `s${++compteurSrc}`;
      p.images[src] = img;
      p.elements.push({ id: `i${++compteurEl}`, src, mode: 'largeur', texte: texteDepuisMm(TAILLE_DEFAUT_MM) });
    } catch { ignorees++; }
  }
  const msgs = [];
  if (ignorees) msgs.push(`${pluriel(ignorees, 'fichier')} ignoré${ignorees > 1 ? 's' : ''} : ce n'est pas du JPEG, du PNG ou du WebP.`);
  if (trop) msgs.push(`${pluriel(trop, 'image')} non ajoutée${trop > 1 ? 's' : ''} : ${ELEMENTS_MAX} au maximum.`);
  const texte = msgs.join(' ');
  if (!p.elements.some((e) => e.id === p.selection)) p.selection = p.elements[0]?.id ?? null;
  razPositions(); p.page = 0; effacerResultat();
  return { ok: p.elements.length > 0, texte };
}

function rendrePlanche() {
  const p = S.planche, n = p.elements.length;
  if (!n) return;
  for (const b of $('pl-mode').children) b.setAttribute('aria-checked', String((b.dataset.rep === 'oui') === p.repetition));
  const plan = P?.plan, res = plan?.resume;
  renderListePlanche();
  // taille (mode « Même image ») et espace
  const el = elementActif();
  $('pl-carte-taille').hidden = !p.repetition;
  if (el && p.repetition) $('pl-taille-val').textContent = `${el.texte || '—'} ${unite()}`;
  $('pl-esp-val').textContent = `${fr(p.espacement, 0)} mm`;
  $('pl-coupe').setAttribute('aria-checked', String(p.coupe));
  $('pl-rotation').setAttribute('aria-checked', String(p.rotation));
  $('pl-optimiser').setAttribute('aria-checked', String(p.optimiser));
  $('pl-ranger').hidden = !Object.keys(p.positions).length;

  const alertes = P ? alertesPlanche(P, { ...paramsPlanche(), elements: p.elements }) : [];
  const nbPages = plan ? plan.pages.length : 1;
  p.page = Math.min(Math.max(0, p.page), nbPages - 1);
  const infos = res ? [res.nbPages > 1 ? `${pluriel(res.nbImages, 'image')} sur ${res.nbPages} pages.` : 'Tout tient sur 1 page.'] : [];
  rendreMessages($('pl-msgs'), alertes, { reduction: reductionPlanche(), info: infos });
  $('pl-pager').hidden = nbPages < 2;
  $('pl-page-txt').textContent = `Page ${p.page + 1} sur ${nbPages}`;
  for (const b of $('pl-pager').querySelectorAll('button')) b.disabled = b.dataset.act === 'pl-prec' ? p.page <= 0 : p.page >= nbPages - 1;

  if (P?.papier && P.zones) {
    const page = plan?.pages[p.page];
    const problemes = P.validation?.problemes.filter((x) => x.page === p.page) ?? [];
    const enAlerte = new Set(problemes.flatMap((x) => x.ids));
    const items = page ? page.elements.filter((e) => e.type === 'image').map((e) => ({
      id: e.id, boite: e.boite, url: p.images[e.source]?.url ?? '', tourne: !!e.tourne, warn: enAlerte.has(e.id),
      choisi: !p.repetition && p.elements.length > 1 && e.id === p.selection,
    })) : [];
    const coupes = page ? page.elements.filter((e) => e.type === 'ligne' && e.role === 'coupe').map((e) => ({ de: e.de, a: e.a })) : [];
    apercuPlanche.maj({ papier: P.papier, sure: P.zones.sure, items, coupes,
      etiquette: `Aperçu : page ${p.page + 1} sur ${nbPages}, ${res ? res.message : 'aucune image placée'}, feuille ${nomOrientation(P.papier)}` });
  }
  const b = $('cta-creer-pl');
  b.disabled = !plan || alertes.some((a) => a.bloquante) || enCours;
  b.textContent = enCours ? 'Création…' : alertes.some((a) => a.id === 'nettete') ? 'Créer le PDF quand même' : 'Créer le PDF';
}

/** Nettete (planche) : les images sous le seuil, avec la largeur qui les rend nettes. */
function reductionPlanche() {
  const res = P?.plan?.resume; if (!res) return undefined;
  const liste = [];
  for (const x of res.elements) {
    if (x.ppp >= S.prefs.seuilPpp - 1e-9) continue;
    const el = S.planche.elements.find((e) => e.id === x.id) ?? (S.planche.repetition ? elementActif() : null);
    const img = el && S.planche.images[el.src];
    if (!img) continue;
    const cmMax = largeurNetteCm(pixelsAffiches(img).l, S.prefs.seuilPpp);
    if (cmMax > 0) liste.push({ elId: el.id, largeurMm: cmMax * 10 });
  }
  return liste.length ? { liste } : undefined;
}

/* ======================================================================================================
   AFFICHE
   ====================================================================================================== */
function rendreAffiche() {
  const img = S.image, a = S.affiche;
  if (!img) return;
  const est = A?.est;
  const modeTaille = a.mode !== 'feuilles';
  for (const b of $('af-mode').children) b.setAttribute('aria-checked', String((b.dataset.m === 'taille') === modeTaille));
  $('af-feuilles').hidden = modeTaille; $('af-taille-carte').hidden = !modeTaille;
  for (const b of $('af-cote').children) { b.setAttribute('aria-checked', String(b.dataset.mode === a.mode)); b.textContent = `${unite()} ${b.dataset.mode === 'hauteur' ? 'de haut' : 'de large'}`; }
  if (document.activeElement !== $('af-colonnes')) $('af-colonnes').value = String(a.colonnes ?? '');
  if (document.activeElement !== $('af-saisie')) $('af-saisie').value = a.texte;

  const alertes = A ? alertesAffiche(A, paramsAffiche()) : [];
  const plan = A?.plan;
  if (est) {
    const total = est.total;
    $('af-grille').textContent = Number.isFinite(total) && total > 1 ? `${est.colonnes} × ${est.lignes} feuilles` : '1 feuille';
    $('af-detail').textContent = `environ ${fr(est.tailleFinale.l / 10, 0)} × ${fr(est.tailleFinale.h / 10, 0)} cm${plan ? ` · ${pluriel(plan.pages.length, 'page')} avec le plan` : ''}`;
  } else { $('af-grille').textContent = '—'; $('af-detail').textContent = 'Choisis un nombre de feuilles ou une taille.'; }
  rendreMessages($('af-msgs'), alertes, { reduction: reductionNettete() });
  if (plan) {
    const rs = plan.resume;
    $('af-apercu').hidden = false;
    apercuAffiche.maj({ url: img.url, L: rs.tailleFinale.l, H: rs.tailleFinale.h, bornesX: rs.repartition.bornesX, bornesY: rs.repartition.bornesY,
      recouvrement: rs.recouvrement, feuilles: rs.feuilles.map((f) => ({ nom: f.nom, visible: f.visible })),
      etiquette: `Aperçu de l'affiche de ${cmTxt(rs.tailleFinale.l)} par ${cmTxt(rs.tailleFinale.h)} centimètres, découpée en ${rs.colonnes} colonnes et ${rs.lignes} rangées : ${rs.ordre.join(', ')}` });
  }
  for (const b of $('af-recouvrement').children) b.setAttribute('aria-checked', String(Number(b.dataset.r) === a.recouvrement));
  const b = $('cta-creer-af');
  b.disabled = !plan || alertes.some((x) => x.bloquante) || enCours;
  b.textContent = enCours ? 'Création…' : `Créer le PDF${plan ? ` · ${pluriel(plan.pages.length, 'page')}` : ''}${alertes.some((x) => x.id === 'nettete') ? ' quand même' : ''}`;
}

function changerModeAffiche(m) {
  const a = S.affiche, est = A?.est;
  if (m === 'feuilles') { if (a.mode !== 'feuilles') { if (est) a.colonnes = est.colonnes; a.mode = 'feuilles'; } }
  else if (a.mode === 'feuilles') { a.mode = 'largeur'; if (est) a.texte = texteDepuisMm(est.tailleFinale.l); }
  modifie();
}
function pasFeuilles(d) {
  const a = S.affiche; a.mode = 'feuilles';
  a.colonnes = Math.min(50, Math.max(1, (Number(a.colonnes) || A?.est?.colonnes || 1) + d)); modifie();
}
function pasAfficheTaille(sens) {
  const a = S.affiche, pas = unite() === 'cm' ? 5 : 50;
  const v = lireNombre(a.texte), base = Number.isFinite(v) ? v : (A?.est ? (a.mode === 'hauteur' ? A.est.tailleFinale.h : A.est.tailleFinale.l) / (unite() === 'cm' ? 10 : 1) : 40);
  a.texte = texteStepper(Math.max(pas, base + sens * pas)); modifie();
}

/* ======================================================================================================
   PAPIER (feuille modale)
   ====================================================================================================== */
function construirePapiers() {
  const c = $('papiers'); c.textContent = '';
  for (const nom of [...PAPIERS_CHIPS, 'perso']) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.dataset.papier = nom;
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
    b.textContent = nom === 'perso' ? 'Sur mesure' : nom.replace('x', '×');
    b.addEventListener('click', () => { S.prefs.papier = nom; apresPapier(); if (nom === 'perso') $('perso-l').focus(); });
    c.append(b);
  }
}
function rendrePapierFeuille() {
  for (const b of $('papiers').children) b.setAttribute('aria-checked', String(b.dataset.papier === S.prefs.papier));
  for (const b of $('seg-orient').children) b.setAttribute('aria-checked', String(b.dataset.orientation === S.prefs.orientation));
  $('seg-orient').hidden = S.onglet === 'affiche';
  $('bloc-perso').hidden = S.prefs.papier !== 'perso';
  $('perso-aide').hidden = S.prefs.papier !== 'perso' || !persoInvalide;
  if (document.activeElement !== $('perso-l')) $('perso-l').value = fr(S.prefs.perso.l, 1);
  if (document.activeElement !== $('perso-h')) $('perso-h').value = fr(S.prefs.perso.h, 1);
}
function apresPapier() {
  sauver(); persoInvalide = false;
  for (const id of ['champ-pl', 'champ-ph']) $(id).classList.remove('err');
  razPositions(); S.planche.page = 0;
  effacerResultat(true); recalculer();
  rendrePapierFeuille();
  // « Libre » : si l'image sort de la zone sure apres le changement de papier, on la recentre
  if (S.onglet === 'image' && S.placement === 'libre' && R?.boite && R.zones) {
    const s = R.zones.sure, b = R.boite;
    if (b.x < s.x - 1e-6 || b.y < s.y - 1e-6 || b.x + b.l > s.x + s.l + 1e-6 || b.y + b.h > s.y + s.h + 1e-6) {
      S.libre = replacerDans({ x: b.x, y: b.y }, b, s); recalculer();
    }
  }
}

/* ======================================================================================================
   NAVIGATION ET ACTIONS
   ====================================================================================================== */
function lancerFlux(flux) {
  S.onglet = flux; erreurFabrication = '';
  if (flux === 'planche' && S.planche.elements.length) { P = calculerPlanche(paramsPlanche()); nav.aller('planche'); return; }
  if (flux === 'affiche' && S.image) { A = calculerAffiche(paramsAffiche()); }
  nav.aller('photo');
  recalculer();
}

/** Garde : un ecran qui a besoin d'une image n'est pas affiche sans elle (ex. rechargement de la page). */
function garde(nom) {
  if (['taille', 'apercu'].includes(nom) && (!S.image || S.onglet !== 'image')) return 'accueil';
  if (nom === 'affiche' && (!S.image || S.onglet !== 'affiche')) return 'accueil';
  if (nom === 'planche' && (!S.planche.elements.length || S.onglet !== 'planche')) return 'accueil';
  if (nom === 'imprimer' && !S.resultats[S.onglet] && !erreurFabrication) return 'accueil';
  if (nom === 'photo' && !['image', 'planche', 'affiche'].includes(S.onglet)) return 'accueil';
  if (nom.startsWith('bienvenue') && premierLancementVu(stock) && !rejouer) return 'accueil';
  return nom;
}
let rejouer = false;

async function surFichiers(fichiers) {
  if (!fichiers.length) return;
  if (S.onglet === 'planche') {
    const r = await ajouterPlanche(fichiers);
    if (r.texte) { if (!r.ok) montrerErreurPhoto(r.texte); }
    if (r.ok) {
      if (nav.ecranCourant() !== 'planche') nav.aller('planche'); else recalculer();
      montrerMessagePlanche(r.texte);
    }
  } else {
    if (!(await chargerFichier(fichiers[0]))) return;
    if (S.onglet === 'image') { recalculer(); nav.aller('taille'); }
    else { A = calculerAffiche(paramsAffiche()); nav.aller('affiche'); recalculer(); }
  }
}

function surClic(e) {
  const flux = e.target.closest('[data-flux]');
  if (flux) { lancerFlux(flux.dataset.flux); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (actionEtalonnage(act)) return;
  switch (act) {
    case 'retour': nav.retour(); break;
    case 'suivant': nav.aller(b.dataset.vers); break;
    case 'passer':
      if (profilActif()) { marquerPremierLancementVu(stock); rejouer = false; nav.reinitialiser('accueil'); }
      else nav.ouvrirFeuille('d-passer');
      break;
    case 'passer-quand-meme': marquerPremierLancementVu(stock); rejouer = false; nav.reinitialiser('accueil'); break;
    case 'etalonner-maintenant': nav.fermerFeuille().then(() => nav.aller('cal-1')); break;
    case 'accueil': marquerPremierLancementVu(stock); rejouer = false; nav.reinitialiser('accueil'); break;
    case 'reglages': nav.aller('reglages'); break;
    case 'controle': nav.aller('controle'); break;
    case 'mesures': nav.aller('mesures'); break;
    case 'revoir': rejouer = true; nav.aller('bienvenue-1'); break;
    case 'choisir': $('fichier').click(); break;
    case 'photo-suite':
      if (S.onglet === 'affiche') A = calculerAffiche(paramsAffiche());
      nav.aller(S.onglet === 'image' ? 'taille' : 'affiche'); break;
    case 'taille-suite': nav.aller('apercu'); break;
    case 'moins': pasSurMesure(-1); break;
    case 'plus': pasSurMesure(1); break;
    case 'creer': fabriquer(); break;
    case 'imprimer': { const r = S.resultats[S.onglet]; if (r) partagerOuTelecharger(r.fichier); break; }
    case 'telecharger': { const r = S.resultats[S.onglet]; if (r) telecharger(r.fichier, r.fichier.name); break; }
    case 'papier': rendrePapierFeuille(); nav.ouvrirFeuille('d-papier'); break;
    case 'fermer-feuille': nav.fermerFeuille(); break;
    case 'pl-ajouter': $('fichier').multiple = true; $('fichier').click(); break;
    case 'pl-prec': S.planche.page--; rendre(); break;
    case 'pl-suiv': S.planche.page++; rendre(); break;
    case 'pl-ranger': razPositions(); modifie(); break;
    case 'pl-taille-moins': { const el = elementActif(); if (el) pasElement(el, -1); break; }
    case 'pl-taille-plus': { const el = elementActif(); if (el) pasElement(el, 1); break; }
    case 'pl-esp-moins': S.planche.espacement = Math.max(0, S.planche.espacement - 1); razPositions(); modifie(); break;
    case 'pl-esp-plus': S.planche.espacement = Math.min(30, S.planche.espacement + 1); razPositions(); modifie(); break;
    case 'af-moins': pasFeuilles(-1); break;
    case 'af-plus': pasFeuilles(1); break;
    case 'af-t-moins': pasAfficheTaille(-1); break;
    case 'af-t-plus': pasAfficheTaille(1); break;
    default: break;
  }
}

function brancher() {
  document.addEventListener('click', surClic);
  $('fichier').addEventListener('change', async (e) => {
    const fs = [...(e.target.files ?? [])]; e.target.value = '';
    await surFichiers(fs);
  });
  // taille sur mesure
  $('saisie-taille').addEventListener('input', (e) => {
    filtrerNombre(e.target);
    if (S.mode === 'pourcent') { S.pourcent = lireNombre(e.target.value); } else { S.texte = e.target.value; if (S.mode === 'format') S.mode = 'largeur'; }
    modifieDiffere();
  });
  for (const b of $('seg-cote').children) b.addEventListener('click', () => changerMode(b.dataset.mode));
  for (const b of $('seg-unite').children) b.addEventListener('click', () => changerUnite(b.dataset.unite));
  for (const b of $('seg-place').children) b.addEventListener('click', () => {
    const id = b.dataset.place;
    if (id === 'libre') S.libre = R?.boite ? { x: R.boite.x, y: R.boite.y } : S.libre;
    S.placement = id; modifie();
  });
  // planche
  for (const b of $('pl-mode').children) b.addEventListener('click', () => {
    const p = S.planche; p.repetition = b.dataset.rep === 'oui';
    if (p.repetition && p.nombre === 'page') { p.nombre = 'n'; p.nombreTexte = '6'; } // « Même image » : 6 exemplaires au depart
    razPositions(); p.page = 0; modifie();
  });
  $('pl-coupe').addEventListener('click', () => { S.planche.coupe = !S.planche.coupe; modifie(); });
  $('pl-rotation').addEventListener('click', () => { S.planche.rotation = !S.planche.rotation; razPositions(); modifie(); });
  $('pl-optimiser').addEventListener('click', () => { S.planche.optimiser = !S.planche.optimiser; razPositions(); modifie(); });
  $('pl-deplier').addEventListener('click', (e) => {
    const ouvert = e.currentTarget.getAttribute('aria-expanded') !== 'true';
    e.currentTarget.setAttribute('aria-expanded', String(ouvert)); $('pl-plus').hidden = !ouvert;
  });
  // affiche
  for (const b of $('af-mode').children) b.addEventListener('click', () => changerModeAffiche(b.dataset.m));
  for (const b of $('af-cote').children) b.addEventListener('click', () => { S.affiche.mode = b.dataset.mode; modifie(); });
  for (const b of $('af-recouvrement').children) b.addEventListener('click', () => { S.affiche.recouvrement = Number(b.dataset.r); modifie(); });
  $('af-colonnes').addEventListener('input', (e) => { filtrerNombre(e.target, { decimal: false }); S.affiche.mode = 'feuilles'; S.affiche.colonnes = e.target.value; modifieDiffere(); });
  $('af-saisie').addEventListener('input', (e) => { filtrerNombre(e.target); S.affiche.texte = e.target.value; modifieDiffere(); });
  // papier
  construirePapiers();
  for (const b of $('seg-orient').children) b.addEventListener('click', () => { S.prefs.orientation = b.dataset.orientation; apresPapier(); });
  for (const [id, cle, champ] of [['perso-l', 'l', 'champ-pl'], ['perso-h', 'h', 'champ-ph']]) {
    $(id).addEventListener('input', (e) => {
      filtrerNombre(e.target);
      const v = lireNombre(e.target.value), ok = v >= PERSO_MIN && v <= PERSO_MAX;
      $(champ).classList.toggle('err', !ok && e.target.value !== '');
      const l = lireNombre($('perso-l').value), h = lireNombre($('perso-h').value);
      persoInvalide = !(l >= PERSO_MIN && l <= PERSO_MAX && h >= PERSO_MIN && h <= PERSO_MAX);
      $('perso-aide').hidden = !persoInvalide;
      if (ok) { S.prefs.perso = { ...S.prefs.perso, [cle]: v }; sauver(); razPositions(); }
      effacerResultat(true); recalculer();
    });
  }
  // Entree = fin de saisie ; clavier ouvert : l'action principale se masque (elle reviendrait par-dessus le champ)
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('input')) e.target.blur(); });
  const majClavier = () => {
    const champ = document.activeElement;
    const hauteur = Math.min(window.innerHeight, window.visualViewport?.height ?? Infinity);
    const ouvert = !!champ?.matches?.('input:not([type=file])') && hauteur < 600 && matchMedia('(pointer: coarse)').matches;
    document.body.classList.toggle('saisie', ouvert);
  };
  document.addEventListener('focusin', majClavier);
  document.addEventListener('focusout', () => setTimeout(majClavier, 50));
  window.visualViewport?.addEventListener('resize', majClavier);
}

/* ---------- demarrage ---------- */
function init() {
  brancher();
  initEtalonnage(nav);
  surChangement(() => { effacerResultat(true); razPositions(); recalculer(); }); // profil ou reglage modifie

  const vu = premierLancementVu(stock);
  nav.demarrer(vu ? 'accueil' : 'bienvenue-1', { garde, rendu: (nom) => rendre(nom) });

  initMiseAJour({
    travailEnCours: () => enCours || !!S.image || S.planche.elements.length > 0 || Object.values(S.resultats).some(Boolean),
    affichageVersion: (v) => { for (const el of document.querySelectorAll('.ver-sw')) el.textContent = `· ${String(v).slice(0, 6)}`; },
  });

  if (aUnPartageEnAttente()) {
    recupererPartages().then(async (fichiers) => {
      history.replaceState({ ecran: 'accueil', idx: 0 }, '', location.pathname);
      nav.remplacer('accueil');
      if (!fichiers.length) return;
      S.onglet = ongletPourPartage(fichiers.length);
      await surFichiers(fichiers); // une image -> « Quelle taille ? » ; plusieurs -> planche (retour = accueil)
    });
  }
}

init();
