// Échelle · écran principal : trois onglets (Image, Planche, Affiche). Tout est local : aucun appel réseau.
import { rendrePdfOctets } from '../impression-exacte/index.js';
import { S, $, fr, fixe, enrichir, filtrerNombre, profilActif, sauver, surChangement } from './etat.js';
import { lireImage, rapportTexte, pixelsAffiches, MESSAGES } from './lecture-image.js';
import {
  calculer, construireAlertes, libelleBouton, boiteFormat, lireNombre, nomOrientation, phrasePlacement,
  PAPIERS_CHIPS, FORMATS_CHIPS, PERSO_MIN, PERSO_MAX, zones, construirePapier, margeEffective,
} from './calcul.js';
import { calculerPlanche, alertesPlanche, TAILLE_DEFAUT_MM, ELEMENTS_MAX } from './calcul-planche.js';
import { calculerAffiche, alertesAffiche } from './calcul-affiche.js';
import { Apercu } from './apercu.js';
import { ApercuPlanche, ApercuAffiche } from './apercu-multi.js';
import { replacerDans } from './apercu-geometrie.js';
import { pdfEnFichier, peutPartager, telecharger, partagerOuTelecharger, tailleLisible } from './sortie.js';
import { recupererPartages, aUnPartageEnAttente, ongletPourPartage } from './partage.js';
import { initMiseAJour } from './mise-a-jour.js';
import { initEtalonnage, ouvrirEtalonnage } from './etalonnage.js';

let R = null;                 // dernier calcul : image seule
let P = null;                 // dernier calcul : planche
let A = null;                 // dernier calcul : affiche
let enCours = false;          // fabrication en cours
let persoInvalide = false;
let erreurFabrication = '';
let minuteur = 0;
let compteurSrc = 0, compteurEl = 0;

const apercu = new Apercu($('apercu'), { wMax: 232, hMax: 340, regles: true, interactif: true, cotes: true, onDeplacer: (p) => { S.placement = 'libre'; S.libre = p; modifie(); } });
const apercuMini = new Apercu($('apercu-mini'), { wMax: 100, hMax: 141, regles: false, interactif: false, cotes: false });
const apercuPlanche = new ApercuPlanche($('pl-apercu'), {
  wMax: 330, hMax: 440,
  onDeplacer: (id, pos) => { S.planche.positions[id] = { x: pos.x, y: pos.y }; modifie(); },
  onChoisir: (id) => choisirDepuisApercu(id),
});
const apercuAffiche = new ApercuAffiche($('af-apercu'), { wMax: 340, hMax: 420 });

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

const ETIQ_SERVICE = { android: 'Android', hpsmart: 'HP Smart' };
const ETIQ_MODE = { ajuster: 'Ajuster', remplir: 'Remplir' };
const texteDepuisMm = (mm) => (S.prefs.unite === 'cm' ? fr(mm / 10, 2) : fr(mm, 1));

function rendre() {
  rendreCommun();
  if (S.onglet === 'image') rendreImage();
  else if (S.onglet === 'planche') rendrePlanche();
  else rendreAffiche();
}

/** Bandeau de profil, onglets, section « Papier » partagée (déplacée dans l'onglet actif), boutons d'unité. */
function rendreCommun() {
  const p = profilActif();
  const bandeau = $('bandeau-profil');
  bandeau.classList.toggle('none', !p);
  $('profil-l1').textContent = p ? `${p.nom} · ${ETIQ_SERVICE[p.chemin.service]} · ${ETIQ_MODE[p.chemin.mode]}` : 'Aucun profil d\'imprimante';
  $('profil-l2').textContent = p ? `Correction ×${fixe(1 / p.kx, 3)} largeur · ×${fixe(1 / p.ky, 3)} hauteur` : 'Impression sans correction · toucher pour étalonner';

  for (const b of document.querySelectorAll('[data-onglet]')) b.setAttribute('aria-selected', String(b.dataset.onglet === S.onglet));
  for (const nom of ['image', 'planche', 'affiche']) $(`panneau-${nom}`).hidden = nom !== S.onglet;
  const cible = $(`slot-papier-${S.onglet}`);
  if ($('sec-papier').parentElement !== cible) cible.append($('sec-papier'));
  $('seg-orient-papier').hidden = S.onglet === 'affiche';
  for (const seg of ['seg-unite', 'pl-seg-unite', 'af-seg-unite']) for (const b of $(seg).children) b.setAttribute('aria-pressed', String(b.dataset.unite === S.prefs.unite));
}

/** Puces de papier, orientation, papier personnalisé. `pa` = papier calculé (ou rien). */
function rendrePapier(pa) {
  for (const b of $('chips-papier').children) b.setAttribute('aria-pressed', String(b.dataset.papier === S.prefs.papier));
  $('chip-perso').setAttribute('aria-pressed', String(S.prefs.papier === 'perso'));
  for (const b of document.querySelectorAll('[data-orientation]')) b.setAttribute('aria-pressed', String(b.dataset.orientation === S.prefs.orientation));
  $('bloc-perso').hidden = S.prefs.papier !== 'perso';
  if (pa) {
    $('papier-dim').textContent = `${pa.libelle} · ${fr(pa.largeur)} × ${fr(pa.hauteur)} mm`;
  }
}

function rendreImage() {
  // 01 image
  const img = S.image;
  $('btn-choisir').hidden = !!img; $('note-vie-privee').hidden = !!img;
  $('ligne-image').hidden = !img; $('sec-image-h').hidden = !img;
  $('reglages').hidden = !img;
  if (img) {
    const px = pixelsAffiches(img);
    $('img-nom').textContent = img.nom;
    $('img-detail').textContent = `${px.l} × ${px.h} px · ${rapportTexte(px.l, px.h)}`;
    if ($('vignette').dataset.url !== img.url) { $('vignette').src = img.url; $('vignette').dataset.url = img.url; }
  }

  // 02 papier
  rendrePapier(R?.papier);
  if (R?.papier) $('apercu-papier').textContent = nomOrientation(R.papier);

  // 03 taille
  for (const b of $('modes-taille').children) b.setAttribute('aria-selected', String(b.dataset.mode === S.mode));
  $('taille-mesure').hidden = !(S.mode === 'largeur' || S.mode === 'hauteur');
  $('taille-format').hidden = S.mode !== 'format';
  $('taille-pourcent').hidden = S.mode !== 'pourcent';
  $('lib-taille').textContent = S.mode === 'hauteur' ? 'Hauteur' : 'Largeur';
  $('derivee-lib').textContent = S.mode === 'hauteur' ? 'Largeur calculée' : 'Hauteur calculée';
  if (document.activeElement !== $('saisie-taille')) $('saisie-taille').value = S.texte;
  if (document.activeElement !== $('saisie-pc')) $('saisie-pc').value = Number.isFinite(S.pourcent) ? fr(S.pourcent, 1) : '';
  $('curseur-pc').value = Number.isFinite(S.pourcent) ? String(Math.min(100, Math.max(5, S.pourcent))) : '50';
  for (const b of $('chips-format').children) b.setAttribute('aria-pressed', String(b.dataset.format === S.format));
  const plan = R?.plan;
  const u = S.prefs.unite;
  const enUnite = (mm) => (u === 'cm' ? `${fr(mm / 10, 1)} cm` : `${fr(mm, 1)} mm`);
  const derivee = plan ? enUnite(S.mode === 'hauteur' ? plan.resume.l : plan.resume.h) : '—';
  $('derivee-val').textContent = derivee;
  const dim = plan ? `${fr(plan.resume.l / 10, 1)} × ${fr(plan.resume.h / 10, 1)} cm` : '—';
  $('derivee-format').textContent = dim; $('derivee-pc').textContent = dim;
  const erreurTaille = !!R?.erreur && R.erreur.code !== 'papier-invalide';
  $('bignum').classList.toggle('err', erreurTaille); $('bignum-pc').classList.toggle('err', erreurTaille);
  $('saisie-taille').setAttribute('aria-invalid', String(erreurTaille));

  // alertes
  const alertes = R ? construireAlertes(R, S) : [];
  rendreAlertes($('alertes'), alertes);

  // 04 aperçu
  if (img && R?.papier) {
    const sure = R.zones.sure;
    const boite = R.boite ?? null;
    const hors = !!plan?.avertissements.some((a) => a.code === 'depasse-zone' || a.code === 'marge-securite');
    const cadre = S.mode === 'format' && boite ? boiteFormat(S.format, R.ratio, { x: boite.x + boite.l / 2, y: boite.y + boite.h / 2 }) : null;
    const etiquette = boite
      ? `Aperçu : image de ${fr(boite.l / 10, 1)} par ${fr(boite.h / 10, 1)} centimètres, ${phrasePlacement(S.placement)} sur une feuille ${nomOrientation(R.papier)}`
      : `Aperçu : feuille ${nomOrientation(R.papier)}, aucune taille valide`;
    const d = { papier: R.papier, sure, boite, cadreFormat: cadre, url: img.url, hors, etiquette };
    apercu.maj(d); apercuMini.maj(d);
    $('leg-marge').textContent = `marge de sécurité ${fr(R.margeEff, 1)} mm${S.coupe ? ' (traits de coupe compris)' : ''}`;
  }

  // 05 placement
  for (const b of $('pos').children) b.setAttribute('aria-pressed', String(b.dataset.place === S.placement));
  $('bascule-coupe').setAttribute('aria-checked', String(S.coupe));
  $('coupe-sous').textContent = S.coupe ? 'Traits à 2 mm de l\'image, sur 4 mm' : 'Désactivés pour une seule image';

  // épinglé (clavier) + barre d'action
  let dock = null;
  if (plan) {
    const r = plan.resume, net = r.ppp >= S.prefs.seuilPpp - 1e-9;
    $('ep-papier').textContent = nomOrientation(R.papier);
    $('ep-taille').textContent = `${fr(r.l / 10, 1)} × ${fr(r.h / 10, 1)} cm`;
    $('ep-ppp').textContent = `${Math.round(r.ppp)} ppp ${net ? '✓' : '!'}`;
    dock = { gros: `${fr(r.l / 10, 1)} × ${fr(r.h / 10, 1)}`, petit: ' cm', q1: `${Math.round(r.ppp)} ppp`, q2: net ? '✓ net' : `seuil ${S.prefs.seuilPpp}`,
      faible: !net, place: `sur ${nomOrientation(R.papier)} · ${phrasePlacement(S.placement)}`, nom: plan.nomFichier };
  }
  rendreDock(dock, alertes, {
    bloque: !plan || alertes.some((a) => a.bloquante) || persoInvalide,
    attente: !img ? 'Choisir une image pour commencer' : R?.vide ? 'Saisir une taille' : 'Corriger la taille pour continuer',
  });
}

/** Barre d'action commune aux trois onglets. */
function rendreDock(d, alertes, { bloque, attente }) {
  const btn = $('btn-fabriquer'), fichier = $('nom-fichier-prevu');
  $('sum').hidden = !d; $('sum-place').hidden = !d;
  if (d) {
    $('sum-taille').textContent = d.gros;
    const petit = document.createElement('small'); petit.textContent = d.petit; $('sum-taille').append(petit);
    $('sum-ppp').textContent = d.q1; $('sum-net').textContent = d.q2;
    $('sum-ppp').parentElement.classList.toggle('faible', !!d.faible);
    $('sum-place').textContent = d.place;
  }
  btn.disabled = bloque || enCours;
  btn.textContent = enCours ? 'Fabrication…' : libelleBouton(alertes);
  $('progression').hidden = !enCours;
  fichier.classList.toggle('erreur', !!erreurFabrication);
  fichier.textContent = erreurFabrication || (d && !bloque ? d.nom : d ? 'Corriger les alertes pour continuer' : attente);
  const res = S.resultats[S.onglet];
  $('fabrication').hidden = !!res;
  $('resultat').hidden = !res;
  if (res) {
    $('res-nom').textContent = `${res.fichier.name} · ${tailleLisible(res.fichier.size)}${res.pages > 1 ? ` · ${res.pages} pages` : ''}`;
    $('btn-ouvrir').hidden = !peutPartager(res.fichier);
  }
}

function rendreAlertes(c, alertes) {
  c.textContent = '';
  c.hidden = !alertes.length;
  for (const a of alertes) {
    const d = document.createElement('div');
    d.className = `alert${a.bloquante ? ' block' : ''}`;
    d.setAttribute('role', a.bloquante ? 'alert' : 'status');
    const k = document.createElement('div'); k.className = 'k'; k.textContent = a.titre; d.append(k);
    const p = document.createElement('p'); enrichir(p, a.corps); d.append(p);
    if (a.action) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn line-accent wide'; b.textContent = a.action.libelle;
      b.addEventListener('click', () => actionAlerte(a.action));
      d.append(b);
    }
    if (a.aide) { const h = document.createElement('p'); h.className = 'aide'; h.textContent = a.aide; d.append(h); }
    c.append(d);
  }
}

function actionAlerte(a) {
  if (a.id === 'etalonner') { ouvrirEtalonnage({ versControle: !!a.versControle }); return; }
  if (a.id === 'ramener') {
    S.mode = 'largeur';
    S.texte = S.prefs.unite === 'cm' ? fr(a.largeurMm / 10, 2) : fr(a.largeurMm, 1);
    modifie();
  } else if (a.id === 'replacer') {
    const p = replacerDans({ x: R.boite.x, y: R.boite.y }, R.boite, R.zones.sure);
    S.placement = 'libre'; S.libre = p; modifie();
  } else if (a.id === 'ramener-planche') {
    const el = S.planche.elements.find((e) => e.id === a.elId || e.src === a.elId);
    if (el) { el.mode = 'largeur'; el.texte = texteDepuisMm(a.largeurMm); razPositions(); renderListePlanche(); modifie(); }
  } else if (a.id === 'ranger-auto') {
    razPositions(); modifie();
  }
}

/* ======================================================================================================
   PLANCHE
   ====================================================================================================== */
const elementDe = (id) => S.planche.elements.find((e) => e.id === id || e.src === id || id.startsWith(`${e.src}-`));

function choisirDepuisApercu(id) {
  if (S.planche.repetition) return;
  const el = elementDe(id);
  if (el && S.planche.selection !== el.id) { S.planche.selection = el.id; majSelectionListe(); }
}
function majSelectionListe() {
  for (const li of $('pl-liste').children) li.setAttribute('aria-current', String(li.dataset.id === S.planche.selection));
}

/** Liste des images (reconstruite seulement quand elle change de structure, jamais pendant la frappe). */
function renderListePlanche() {
  const p = S.planche, ul = $('pl-liste');
  ul.textContent = '';
  p.elements.forEach((el, i) => {
    const img = p.images[el.src];
    const li = document.createElement('li'); li.className = 'pl-item'; li.dataset.id = el.id;
    li.setAttribute('aria-current', String(el.id === p.selection));
    const sel = document.createElement('button'); sel.type = 'button'; sel.className = 'pl-sel';
    sel.setAttribute('aria-label', `Choisir l'image ${i + 1}`);
    const th = document.createElement('div'); th.className = 'thumb'; const im = document.createElement('img'); im.alt = ''; im.src = img.url; th.append(im);
    const tx = document.createElement('div'); tx.className = 'tx';
    const a = document.createElement('span'); a.className = 'a'; a.textContent = `${i + 1} · ${img.nom}`;
    const b = document.createElement('span'); b.className = 'b'; b.dataset.meta = el.id;
    tx.append(a, b); sel.append(th, tx);
    sel.addEventListener('click', () => { p.selection = el.id; majSelectionListe(); modifieDiffere(); });
    const ctl = document.createElement('div'); ctl.className = 'pl-ctl';
    const lh = document.createElement('button'); lh.type = 'button'; lh.className = 'pl-lh';
    lh.textContent = el.mode === 'hauteur' ? 'Haut.' : 'Larg.';
    lh.setAttribute('aria-label', `Taille donnée en ${el.mode === 'hauteur' ? 'hauteur' : 'largeur'} : toucher pour changer`);
    lh.addEventListener('click', () => {
      const r = P?.plan?.resume?.elements?.find((x) => x.id === el.id);
      const nouveau = el.mode === 'hauteur' ? 'largeur' : 'hauteur';
      if (r) el.texte = texteDepuisMm(nouveau === 'largeur' ? r.l : r.h);
      el.mode = nouveau; razPositions(); renderListePlanche(); modifie();
    });
    const wrap = document.createElement('div'); wrap.className = 'in';
    const inp = document.createElement('input'); inp.value = el.texte; inp.inputMode = 'decimal'; inp.enterKeyHint = 'done'; inp.autocomplete = 'off';
    inp.setAttribute('aria-label', `${el.mode === 'hauteur' ? 'Hauteur' : 'Largeur'} de l'image ${i + 1}`);
    inp.addEventListener('input', () => {
      filtrerNombre(inp); el.texte = inp.value; wrap.classList.toggle('err', inp.value !== '' && !(lireNombre(inp.value) > 0));
      razPositions(); modifieDiffere();
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
    const u = document.createElement('span'); u.className = 'u'; u.dataset.unite = '1'; u.textContent = S.prefs.unite;
    wrap.append(inp, u);
    const dup = document.createElement('button'); dup.type = 'button'; dup.className = 'pl-ico'; dup.textContent = '+1';
    dup.setAttribute('aria-label', `Dupliquer l'image ${i + 1}`);
    dup.addEventListener('click', () => dupliquerElement(el.id));
    const sup = document.createElement('button'); sup.type = 'button'; sup.className = 'pl-ico'; sup.textContent = '×';
    sup.setAttribute('aria-label', `Supprimer l'image ${i + 1}`);
    sup.addEventListener('click', () => supprimerElement(el.id));
    ctl.append(lh, wrap, dup, sup);
    li.append(sel, ctl);
    ul.append(li);
  });
}

function dupliquerElement(id) {
  const p = S.planche, i = p.elements.findIndex((e) => e.id === id);
  if (i < 0) return;
  if (p.elements.length >= ELEMENTS_MAX) { montrerMessagePlanche(`Maximum ${ELEMENTS_MAX} éléments dans une planche.`); return; }
  const copie = { ...p.elements[i], id: `i${++compteurEl}` };
  p.elements.splice(i + 1, 0, copie);
  razPositions(); renderListePlanche(); modifie();
  vibrer(10);
}

function supprimerElement(id) {
  const p = S.planche;
  p.elements = p.elements.filter((e) => e.id !== id);
  for (const src of Object.keys(p.images)) {
    if (!p.elements.some((e) => e.src === src)) { URL.revokeObjectURL(p.images[src].url); delete p.images[src]; }
  }
  if (!p.elements.some((e) => e.id === p.selection)) p.selection = p.elements[0]?.id ?? null;
  p.page = 0; razPositions(); renderListePlanche(); modifie();
}

function montrerMessagePlanche(texte) { const m = $('pl-msg-image'); m.textContent = texte; m.hidden = !texte; }

async function ajouterPlanche(fichiers) {
  const p = S.planche;
  montrerMessagePlanche('');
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
  if (ignorees) msgs.push(`${ignorees} fichier${ignorees > 1 ? 's' : ''} ignoré${ignorees > 1 ? 's' : ''} : format non pris en charge ou image illisible (JPEG, PNG ou WebP).`);
  if (trop) msgs.push(`${trop} image${trop > 1 ? 's' : ''} non ajoutée${trop > 1 ? 's' : ''} : maximum ${ELEMENTS_MAX} par planche.`);
  montrerMessagePlanche(msgs.join(' '));
  if (!p.elements.some((e) => e.id === p.selection)) p.selection = p.elements[0]?.id ?? null;
  razPositions(); p.page = 0;
  renderListePlanche(); modifie();
}

function rendrePlanche() {
  const p = S.planche, n = p.elements.length;
  $('pl-btn-choisir').hidden = n > 0; $('pl-note-vide').hidden = n > 0; $('pl-corps').hidden = n === 0;
  $('pl-reglages').hidden = n === 0; $('slot-papier-planche').hidden = n === 0;
  $('pl-nb').textContent = n ? `${n} image${n > 1 ? 's' : ''}` : '';
  rendrePapier(P?.papier);
  if (P?.papier) $('pl-apercu-papier').textContent = nomOrientation(P.papier);

  for (const b of $('pl-mode').children) b.setAttribute('aria-pressed', String((b.dataset.rep === 'oui') === p.repetition));
  $('pl-rep').hidden = !p.repetition;
  for (const b of $('pl-nombre-mode').children) b.setAttribute('aria-pressed', String((b.dataset.nb === 'page') === (p.nombre === 'page')));
  $('champ-pl-n').hidden = p.nombre === 'page';
  if (document.activeElement !== $('pl-n')) $('pl-n').value = p.nombreTexte;
  if (document.activeElement !== $('pl-espacement')) $('pl-espacement').value = fr(p.espacement, 1);
  for (const [id, v] of [['pl-coupe', p.coupe], ['pl-optimiser', p.optimiser], ['pl-rotation', p.rotation]]) $(id).setAttribute('aria-checked', String(v));
  for (const u of $('pl-liste').querySelectorAll('[data-unite]')) u.textContent = S.prefs.unite;

  const plan = P?.plan;
  const res = plan?.resume;
  // capacité (une image répétée)
  const capa = $('pl-capacite');
  if (p.repetition && res?.repetition) {
    const pp = res.repetition.parPage;
    enrichir(capa, `**${pp}** par page${p.nombre !== 'page' ? ` · ${res.nbImages} exemplaire${res.nbImages > 1 ? 's' : ''} sur ${res.nbPages} page${res.nbPages > 1 ? 's' : ''}` : ''}`);
  } else if (p.repetition && P?.capacite) {
    enrichir(capa, `**${P.capacite.parPage}** par page`);
  } else capa.textContent = '';

  // légendes de la liste : taille réelle et netteté
  for (const m of $('pl-liste').querySelectorAll('[data-meta]')) {
    const el = p.elements.find((e) => e.id === m.dataset.meta);
    const img = el && p.images[el.src];
    const info = res?.elements.find((x) => x.id === el.id) ?? (p.repetition && el.id === (p.selection ?? p.elements[0]?.id) ? res?.elements[0] : null);
    m.classList.remove('faible');
    if (info) {
      const faible = info.ppp < S.prefs.seuilPpp - 1e-9;
      m.textContent = `${fr(info.l / 10, 1)} × ${fr(info.h / 10, 1)} cm · ${Math.round(info.ppp)} ppp${faible ? ' !' : ''}`;
      m.classList.toggle('faible', faible);
    } else if (p.repetition && el.id !== (p.selection ?? p.elements[0]?.id)) {
      m.textContent = 'Toucher pour répéter celle-ci';
    } else if (P?.incomplets?.includes(el.id)) {
      m.textContent = 'Saisir une taille';
    } else if (img) {
      const px = pixelsAffiches(img); m.textContent = `${px.l} × ${px.h} px`;
    }
  }

  const alertes = P ? alertesPlanche(P, { ...paramsPlanche(), elements: p.elements }) : [];
  rendreAlertes($('pl-alertes'), alertes);

  // aperçu page par page
  const nbPages = plan ? plan.pages.length : 1;
  p.page = Math.min(Math.max(0, p.page), nbPages - 1);
  $('pl-message').textContent = res ? res.message : (P?.vide ? 'Saisir une taille pour chaque image' : '');
  $('pl-pager').hidden = nbPages < 2;
  $('pl-page-txt').textContent = `Page ${p.page + 1} sur ${nbPages}`;
  $('pl-prec').disabled = p.page <= 0; $('pl-suiv').disabled = p.page >= nbPages - 1;
  $('pl-ranger').hidden = !Object.keys(p.positions).length;
  if (P?.papier && P.zones) {
    const page = plan?.pages[p.page];
    const problemes = P.validation?.problemes.filter((x) => x.page === p.page) ?? [];
    const enAlerte = new Set(problemes.flatMap((x) => x.ids));
    const items = page ? page.elements.filter((e) => e.type === 'image').map((e) => ({
      id: e.id, boite: e.boite, url: p.images[e.source]?.url ?? '', tourne: !!e.tourne, warn: enAlerte.has(e.id),
      choisi: !p.repetition && e.id === p.selection,
    })) : [];
    const coupes = page ? page.elements.filter((e) => e.type === 'ligne' && e.role === 'coupe').map((e) => ({ de: e.de, a: e.a })) : [];
    apercuPlanche.maj({ papier: P.papier, sure: P.zones.sure, items, coupes,
      etiquette: `Aperçu : page ${p.page + 1} sur ${nbPages}, ${res ? res.message : 'aucune image placée'}, feuille ${nomOrientation(P.papier)}` });
  }

  // barre d'action
  let dock = null;
  if (res) {
    const pppMin = Math.min(...res.elements.map((x) => x.ppp)), net = pppMin >= S.prefs.seuilPpp - 1e-9;
    dock = { gros: String(res.nbImages), petit: res.nbImages > 1 ? ' images' : ' image', q1: `${res.nbPages} page${res.nbPages > 1 ? 's' : ''}`,
      q2: net ? `✓ net · ${Math.round(pppMin)} ppp` : `${Math.round(pppMin)} ppp !`, faible: !net,
      place: `sur ${nomOrientation(P.papier)} · espacement ${fr(p.espacement, 1)} mm`, nom: plan.nomFichier };
  }
  rendreDock(dock, alertes, {
    bloque: !plan || alertes.some((a) => a.bloquante),
    attente: !n ? 'Ajouter des images pour commencer' : P?.vide ? 'Saisir une taille' : 'Corriger la planche pour continuer',
  });
}

function branchementsPlanche() {
  const p = S.planche;
  $('pl-btn-choisir').addEventListener('click', () => $('fichier-planche').click());
  $('pl-btn-plus').addEventListener('click', () => $('fichier-planche').click());
  $('fichier-planche').addEventListener('change', async (e) => {
    const fs = [...(e.target.files ?? [])]; e.target.value = '';
    if (fs.length) await ajouterPlanche(fs);
  });
  for (const b of $('pl-mode').children) b.addEventListener('click', () => { p.repetition = b.dataset.rep === 'oui'; razPositions(); p.page = 0; modifie(); });
  for (const b of $('pl-nombre-mode').children) b.addEventListener('click', () => { p.nombre = b.dataset.nb === 'page' ? 'page' : 'n'; razPositions(); p.page = 0; modifie(); });
  $('pl-n').addEventListener('input', (e) => { filtrerNombre(e.target, { decimal: false }); p.nombreTexte = e.target.value; razPositions(); modifieDiffere(); });
  $('pl-espacement').addEventListener('input', (e) => {
    filtrerNombre(e.target);
    const v = lireNombre(e.target.value), ok = v >= 0 && v <= 100;
    $('champ-pl-esp').classList.toggle('err', !ok && e.target.value !== '');
    if (ok) { p.espacement = v; razPositions(); modifieDiffere(); }
  });
  $('pl-coupe').addEventListener('click', () => { p.coupe = !p.coupe; modifie(); });
  $('pl-optimiser').addEventListener('click', () => { p.optimiser = !p.optimiser; razPositions(); modifie(); });
  $('pl-rotation').addEventListener('click', () => { p.rotation = !p.rotation; razPositions(); modifie(); });
  $('pl-prec').addEventListener('click', () => { p.page--; rendre(); });
  $('pl-suiv').addEventListener('click', () => { p.page++; rendre(); });
  $('pl-ranger').addEventListener('click', () => { razPositions(); modifie(); });
  for (const b of $('pl-seg-unite').children) b.addEventListener('click', () => changerUnite(b.dataset.unite));
  for (const id of ['pl-n', 'pl-espacement']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
}

/* ======================================================================================================
   AFFICHE
   ====================================================================================================== */
function rendreAffiche() {
  const img = S.image, a = S.affiche;
  $('af-btn-choisir').hidden = !!img; $('af-note-vide').hidden = !!img;
  $('af-ligne-image').hidden = !img; $('af-sec-image-h').hidden = !img;
  $('af-reglages').hidden = !img; $('slot-papier-affiche').hidden = !img;
  if (img) {
    const px = pixelsAffiches(img);
    $('af-img-nom').textContent = img.nom;
    $('af-img-detail').textContent = `${px.l} × ${px.h} px · ${rapportTexte(px.l, px.h)}`;
    if ($('af-vignette').dataset.url !== img.url) { $('af-vignette').src = img.url; $('af-vignette').dataset.url = img.url; }
  }
  rendrePapier(A?.papier);

  for (const b of $('af-modes').children) b.setAttribute('aria-selected', String(b.dataset.mode === a.mode));
  $('af-taille-mesure').hidden = a.mode === 'feuilles'; $('af-taille-feuilles').hidden = a.mode !== 'feuilles';
  $('af-lib-taille').textContent = a.mode === 'hauteur' ? 'Hauteur finale' : 'Largeur finale';
  if (document.activeElement !== $('af-saisie')) $('af-saisie').value = a.texte;
  if (document.activeElement !== $('af-colonnes')) $('af-colonnes').value = String(a.colonnes ?? '');
  const est = A?.est;
  $('af-grille').textContent = est ? est.message : '—';
  $('af-taille').textContent = est ? `${fr(est.tailleFinale.l, 0)} × ${fr(est.tailleFinale.h, 0)} mm` : 'saisir une taille';
  $('af-resume').classList.toggle('err', !!A?.erreur);
  for (const b of $('af-recouvrement').children) b.setAttribute('aria-pressed', String(Number(b.dataset.r) === a.recouvrement));
  for (const b of $('af-orientation').children) b.setAttribute('aria-pressed', String(b.dataset.o === a.orientation));
  $('af-note-orient').hidden = a.orientation !== 'auto';
  $('af-croix').setAttribute('aria-checked', String(a.croix));
  const erreurTaille = !!A?.erreur && A.erreur.code !== 'papier-invalide';
  $('af-bignum').classList.toggle('err', erreurTaille); $('af-bignum-f').classList.toggle('err', erreurTaille);

  const alertes = A ? alertesAffiche(A, paramsAffiche()) : [];
  rendreAlertes($('af-alertes'), alertes);

  const plan = A?.plan;
  if (plan) {
    const rs = plan.resume, pa = plan.pages[0].papier;
    $('af-apercu').hidden = false;
    $('af-apercu-papier').textContent = `${rs.total} × ${nomOrientation(pa)}`;
    apercuAffiche.maj({ url: img.url, L: rs.tailleFinale.l, H: rs.tailleFinale.h, bornesX: rs.repartition.bornesX, bornesY: rs.repartition.bornesY,
      recouvrement: rs.recouvrement, feuilles: rs.feuilles.map((f) => ({ nom: f.nom, visible: f.visible })),
      etiquette: `Aperçu de l'affiche de ${fr(rs.tailleFinale.l / 10, 1)} par ${fr(rs.tailleFinale.h / 10, 1)} centimètres, découpée en ${rs.colonnes} colonnes et ${rs.lignes} rangées : ${rs.ordre.join(', ')}` });
  } else { $('af-apercu').hidden = true; }

  let dock = null;
  if (plan) {
    const rs = plan.resume, pa = plan.pages[0].papier, net = rs.ppp >= S.prefs.seuilPpp - 1e-9;
    dock = { gros: `${rs.colonnes} × ${rs.lignes}`, petit: ` = ${rs.total} feuille${rs.total > 1 ? 's' : ''}`, q1: `${Math.round(rs.ppp)} ppp`,
      q2: net ? '✓ net' : `seuil ${S.prefs.seuilPpp}`, faible: !net,
      place: `${nomOrientation(pa)} · ${fr(rs.tailleFinale.l, 0)} × ${fr(rs.tailleFinale.h, 0)} mm · + plan`, nom: plan.nomFichier };
  }
  rendreDock(dock, alertes, {
    bloque: !plan || alertes.some((x) => x.bloquante),
    attente: !img ? 'Choisir une image pour commencer' : A?.vide ? 'Saisir une taille ou un nombre de feuilles' : 'Corriger la taille pour continuer',
  });
}

function changerModeAffiche(m) {
  const a = S.affiche;
  if (m === a.mode) return;
  const est = A?.est;
  if (m === 'feuilles') { if (est) a.colonnes = est.colonnes; }
  else if (est) a.texte = texteDepuisMm(m === 'largeur' ? est.tailleFinale.l : est.tailleFinale.h);
  a.mode = m; modifie();
}

function branchementsAffiche() {
  const a = S.affiche;
  $('af-btn-choisir').addEventListener('click', () => $('fichier-image-affiche').click());
  $('af-btn-changer').addEventListener('click', () => $('fichier-image-affiche').click());
  $('fichier-image-affiche').addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (f) await chargerFichier(f, 'af-msg-image');
  });
  for (const b of $('af-modes').children) b.addEventListener('click', () => changerModeAffiche(b.dataset.mode));
  $('af-saisie').addEventListener('input', (e) => { filtrerNombre(e.target); a.texte = e.target.value; modifieDiffere(); });
  $('af-colonnes').addEventListener('input', (e) => { filtrerNombre(e.target, { decimal: false }); a.colonnes = e.target.value; modifieDiffere(); });
  const pas = (d) => { const n = Math.min(50, Math.max(1, (Number(a.colonnes) || A?.est?.colonnes || 1) + d)); a.colonnes = n; modifie(); };
  $('af-moins').addEventListener('click', () => pas(-1));
  $('af-plus').addEventListener('click', () => pas(1));
  for (const b of $('af-seg-unite').children) b.addEventListener('click', () => changerUnite(b.dataset.unite));
  for (const b of $('af-recouvrement').children) b.addEventListener('click', () => { a.recouvrement = Number(b.dataset.r); modifie(); });
  for (const b of $('af-orientation').children) b.addEventListener('click', () => { a.orientation = b.dataset.o; modifie(); });
  $('af-croix').addEventListener('click', () => { a.croix = !a.croix; modifie(); });
  for (const id of ['af-saisie', 'af-colonnes']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
}

/* ---------- construction des puces ---------- */
function construirePuces() {
  const cp = $('chips-papier');
  for (const nom of PAPIERS_CHIPS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.dataset.papier = nom; b.textContent = nom.replace('x', '×');
    b.addEventListener('click', () => { S.prefs.papier = nom; apresPapier(); });
    cp.append(b);
  }
  const perso = document.createElement('button');
  perso.type = 'button'; perso.className = 'chip span2'; perso.id = 'chip-perso'; perso.textContent = 'Personnalisé…';
  perso.addEventListener('click', () => { S.prefs.papier = 'perso'; apresPapier(); $('perso-l').focus(); });
  $('bloc-orientation').prepend(perso);
  const cf = $('chips-format');
  for (const f of FORMATS_CHIPS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.dataset.format = f.id;
    b.append(document.createTextNode(f.libelle));
    const s = document.createElement('small'); s.textContent = f.sous; b.append(s);
    b.addEventListener('click', () => { S.format = f.id; S.mode = 'format'; modifie(); });
    cf.append(b);
  }
}

function apresPapier() {
  sauver(); persoInvalide = false;
  for (const id of ['champ-pl', 'champ-ph']) $(id).classList.remove('err');
  razPositions(); S.planche.page = 0;
  effacerResultat(); recalculer();
  // « Libre » : si l'image sort de la zone sure apres le changement de papier, on la recentre (specs 6.9)
  if (S.onglet === 'image' && S.placement === 'libre' && R?.boite && R.zones) {
    const s = R.zones.sure;
    const b = R.boite;
    if (b.x < s.x - 1e-6 || b.y < s.y - 1e-6 || b.x + b.l > s.x + s.l + 1e-6 || b.y + b.h > s.y + s.h + 1e-6) {
      S.libre = replacerDans({ x: b.x, y: b.y }, b, s); recalculer();
    }
  }
}

/* ---------- saisies ---------- */
function branchementsTaille() {
  $('saisie-taille').addEventListener('input', (e) => { filtrerNombre(e.target); S.texte = e.target.value; modifieDiffere(); });
  $('saisie-pc').addEventListener('input', (e) => { filtrerNombre(e.target); S.pourcent = lireNombre(e.target.value); S.mode = 'pourcent'; modifieDiffere(); });
  $('curseur-pc').addEventListener('input', (e) => { S.pourcent = Number(e.target.value); modifie(); });
  for (const b of $('modes-taille').children) b.addEventListener('click', () => changerMode(b.dataset.mode));
  for (const b of $('seg-unite').children) b.addEventListener('click', () => changerUnite(b.dataset.unite));

  for (const [id, cle, champ] of [['perso-l', 'l', 'champ-pl'], ['perso-h', 'h', 'champ-ph']]) {
    $(id).addEventListener('input', (e) => {
      filtrerNombre(e.target);
      const v = lireNombre(e.target.value);
      const ok = v >= PERSO_MIN && v <= PERSO_MAX;
      $(champ).classList.toggle('err', !ok && e.target.value !== '');
      persoInvalide = !(lireNombre($('perso-l').value) >= PERSO_MIN && lireNombre($('perso-l').value) <= PERSO_MAX
        && lireNombre($('perso-h').value) >= PERSO_MIN && lireNombre($('perso-h').value) <= PERSO_MAX);
      if (ok) { S.prefs.perso = { ...S.prefs.perso, [cle]: v }; sauver(); razPositions(); }
      effacerResultat(); recalculer();
    });
  }
  for (const b of document.querySelectorAll('[data-orientation]')) b.addEventListener('click', () => { S.prefs.orientation = b.dataset.orientation; apresPapier(); });
  for (const b of $('pos').children) b.addEventListener('click', () => {
    const id = b.dataset.place;
    if (id === 'libre') { S.libre = R?.boite ? { x: R.boite.x, y: R.boite.y } : S.libre; }
    S.placement = id; modifie();
  });
  $('bascule-coupe').addEventListener('click', () => { S.coupe = !S.coupe; modifie(); });
  $('btn-ok-clavier').addEventListener('click', () => document.activeElement?.blur());
  for (const id of ['saisie-taille', 'saisie-pc', 'perso-l', 'perso-h']) {
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  }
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

/** Les trois onglets partagent l'unité : toutes les tailles saisies sont converties. */
function changerUnite(u) {
  if (u === S.prefs.unite) return;
  const conv = (t) => { const v = lireNombre(t); return Number.isFinite(v) ? (u === 'cm' ? fr(v / 10, 2) : fr(v * 10, 1)) : t; };
  S.texte = conv(S.texte);
  S.affiche.texte = conv(S.affiche.texte);
  for (const el of S.planche.elements) el.texte = conv(el.texte);
  S.prefs.unite = u; sauver();
  renderListePlanche(); modifie();
}

/* ---------- image (onglets Image et Affiche : une seule image courante) ---------- */
async function chargerFichier(fichier, idMessage = 'msg-image') {
  const msg = $(idMessage); msg.hidden = true;
  let img;
  try { img = await lireImage(fichier); }
  catch (e) {
    msg.textContent = e.code === 'format' ? MESSAGES.format : MESSAGES.illisible;
    msg.hidden = false;
    return;
  }
  if (S.image?.url) URL.revokeObjectURL(S.image.url);
  S.image = img; S.libre = null; if (S.placement === 'libre') S.placement = 'centre';
  const premiere = !S.texte || S.mode === 'format' || S.mode === 'pourcent';
  effacerResultat(true);
  if (premiere) {
    S.mode = 'largeur';
    let l = 100;
    try {
      const z = zones(construirePapier({ papier: S.prefs.papier, orientation: S.prefs.orientation, perso: S.prefs.perso }), profilActif(), margeEffective(S.prefs.margeSecurite, S.coupe));
      l = z.sure.l / 2;
    } catch { /* papier perso invalide : valeur par defaut */ }
    S.texte = S.prefs.unite === 'cm' ? fr(l / 10, 1) : fr(Math.round(l), 0);
  }
  recalculer();
  if (S.onglet === 'image') {
    $('sec-taille').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const champ = S.mode === 'pourcent' ? $('saisie-pc') : $('saisie-taille');
    champ.focus({ preventScroll: true });
    if (champ.select) champ.select();
  } else {
    $('af-reglages').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}

/* ---------- fabrication ---------- */
async function fabriquer() {
  const onglet = S.onglet;
  const plan = onglet === 'image' ? R?.plan : onglet === 'planche' ? P?.plan : A?.plan;
  if (!plan || enCours) return;
  enCours = true; erreurFabrication = ''; rendre();
  try {
    await new Promise((r) => setTimeout(r, 30)); // laisse le navigateur peindre « Fabrication… »
    const pdfLib = await import('../vendor/pdf-lib.esm.min.js');
    let images;
    if (onglet === 'planche') {
      images = {};
      for (const el of S.planche.elements) if (S.planche.images[el.src]) images[el.src] = S.planche.images[el.src].octets;
    } else images = { img: S.image.octets };
    const octets = await rendrePdfOctets(plan, { pdfLib, images });
    S.resultats[onglet] = { fichier: pdfEnFichier(octets, plan.nomFichier), pages: plan.pages.length };
    vibrer(20);
  } catch (e) {
    erreurFabrication = `Impossible de fabriquer le PDF : ${e?.message ?? e}`;
  } finally { enCours = false; rendre(); }
}

/* ---------- navigation ---------- */
let scrollImage = 0;
function afficher(nom) {
  const et = nom === 'etalonnage';
  if (et) scrollImage = window.scrollY;
  $('ecran-image').hidden = et; $('ecran-etalonnage').hidden = !et;
  if (!et) { rendre(); window.scrollTo(0, scrollImage); }
  else window.scrollTo(0, 0);
}
export function versEtalonnage({ versControle = false } = {}) {
  history.pushState({ ecran: 'etalonnage' }, '');
  afficher('etalonnage');
  if (versControle) $('btn-page-controle').scrollIntoView({ block: 'center' });
}
function retour() {
  if (history.state?.ecran === 'etalonnage') history.back(); else afficher('image');
}
window.addEventListener('popstate', () => afficher(history.state?.ecran === 'etalonnage' ? 'etalonnage' : 'image'));

function changerOnglet(nom) {
  if (nom === S.onglet) return;
  S.onglet = nom; erreurFabrication = '';
  recalculer(); window.scrollTo(0, 0);
}

/* ---------- clavier ouvert : aperçu épinglé (Image) ou barre d'action masquée (Planche, Affiche) ---------- */
function majClavier() {
  const hauteur = Math.min(window.innerHeight, window.visualViewport?.height ?? Infinity);
  const champ = document.activeElement;
  const tactile = hauteur < 600 && matchMedia('(pointer: coarse)').matches;
  const dansReglages = champ?.matches?.('#reglages input[type=text], #reglages input:not([type])') && !$('ecran-image').hidden;
  const ouvert = S.onglet === 'image' && !!S.image && !!dansReglages && tactile;
  document.body.classList.toggle('clavier', ouvert);
  $('epingle').hidden = !ouvert;
  $('btn-ok-clavier').hidden = !ouvert;
  const autre = S.onglet !== 'image' && tactile && !$('ecran-image').hidden && !!champ?.matches?.('input[type=text], input:not([type])');
  document.body.classList.toggle('clavier-autre', autre);
}

/* ---------- démarrage ---------- */
function init() {
  construirePuces();
  branchementsTaille();
  branchementsPlanche();
  branchementsAffiche();
  $('btn-choisir').addEventListener('click', () => $('fichier-image').click());
  $('btn-changer').addEventListener('click', () => $('fichier-image').click());
  $('fichier-image').addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (f) await chargerFichier(f);
  });
  $('btn-fabriquer').addEventListener('click', fabriquer);
  $('btn-ouvrir').addEventListener('click', async () => { const r = S.resultats[S.onglet]; if (r) await partagerOuTelecharger(r.fichier); });
  $('btn-enregistrer').addEventListener('click', () => { const r = S.resultats[S.onglet]; if (r) telecharger(r.fichier, r.fichier.name); });
  $('btn-modifier').addEventListener('click', () => { effacerResultat(); rendre(); });
  $('bandeau-profil').addEventListener('click', () => versEtalonnage());
  $('btn-retour').addEventListener('click', retour);
  for (const b of document.querySelectorAll('[data-onglet]')) b.addEventListener('click', () => changerOnglet(b.dataset.onglet));
  document.addEventListener('focusin', majClavier);
  document.addEventListener('focusout', () => setTimeout(majClavier, 50));
  window.visualViewport?.addEventListener('resize', majClavier);

  initEtalonnage({ retour: () => { recalculer(); } });
  surChangement(() => { effacerResultat(true); razPositions(); recalculer(); }); // profil ou reglage modifie depuis l'etalonnage

  recalculer();

  initMiseAJour({
    travailEnCours: () => enCours || !!S.image || S.planche.elements.length > 0 || Object.values(S.resultats).some(Boolean),
    affichageVersion: (v) => { for (const el of document.querySelectorAll('.ver-sw')) el.textContent = `· ${String(v).slice(0, 6)}`; },
  });

  if (aUnPartageEnAttente()) {
    recupererPartages().then(async (fichiers) => {
      history.replaceState(null, '', location.pathname);
      if (!fichiers.length) return;
      const onglet = ongletPourPartage(fichiers.length);
      S.onglet = onglet; recalculer();
      if (onglet === 'planche') await ajouterPlanche(fichiers);
      else await chargerFichier(fichiers[0]);
    });
  }
}

init();
