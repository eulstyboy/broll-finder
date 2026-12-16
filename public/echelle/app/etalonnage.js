// Etalonnage guide (4 ecrans), « Mon imprimante » et Reglages. Tout est local ; aucune requete reseau.
// Calcul pur dans etalonnage-calcul.js ; moteur impression-exacte inchange.
import {
  analyserReleves, creerProfil, composerControle, papier, rendrePdfOctets, ErreurImpression,
} from '../impression-exacte/index.js';
import { S, $, fr, fixe, filtrerNombre, profilActif, sauver, notifier, stock } from './etat.js';
import { lireNombre } from './calcul.js';
import { exporter, importer, marquerPremierLancementVu } from './stockage.js';
import { pdfEnFichier, partagerOuTelecharger, telecharger } from './sortie.js';
import { verifierLongueurs, verifierLongueur, profilDepuisLongueurs } from './etalonnage-calcul.js';

const SERVICES = { android: 'Android', hpsmart: 'HP Smart' };
const MODES = { ajuster: 'Ajuster', remplir: 'Remplir' };
const URL_PAGE = 'etalonnage/echelle_etalonnage_A4.pdf';
const CHAMPS = ['xA0', 'xA18', 'yB0', 'yB18'];
const NOM_PAR_DEFAUT = 'Mon imprimante';

let nav = null;

export const estEtalonne = (p) => !!p && p.source !== 'brouillon';
export const libelleChemin = (p) => `${SERVICES[p.chemin.service]} · ${MODES[p.chemin.mode]}`;

function message(el, texte, { erreur = false } = {}) {
  el.hidden = !texte;
  const g = el.querySelector('.g'); if (g) g.textContent = texte ?? '';
  el.classList.toggle('erreur', erreur);
}

/* ======================================================================================================
   ETALONNAGE GUIDE
   ====================================================================================================== */
function calculer() {
  const r = verifierLongueurs($('cal-haut').value, $('cal-gauche').value);
  // champs vides : on le dit aussi (pas seulement les valeurs hors bornes)
  for (const [champ, err, v] of [[$('champ-haut'), $('err-haut'), r.haut], [$('champ-gauche'), $('err-gauche'), r.gauche]]) {
    champ.classList.toggle('err', !v.ok);
    err.hidden = v.ok; err.textContent = v.ok ? '' : v.message;
  }
  if (!r.ok) { ($('champ-haut').classList.contains('err') ? $('cal-haut') : $('cal-gauche')).focus(); return; }
  const base = profilActif();
  const profil = profilDepuisLongueurs({ hautCm: r.haut.valeur, gaucheCm: r.gauche.valeur, base, nom: NOM_PAR_DEFAUT });
  S.profils = base ? S.profils.map((p) => (p.id === base.id ? profil : p)) : [...S.profils, profil];
  S.actif = profil.id;
  sauver(); marquerPremierLancementVu(stock); notifier();
  nav.aller('cal-4');
}

/* ---------- livraison des pages ---------- */
async function pageEtalonnage(msgEl) {
  message(msgEl, '');
  // Le PDF est un fichier statique du cache hors ligne. connect-src 'none' interdit fetch() : on lit le cache directement.
  try {
    const rep = typeof caches !== 'undefined' ? await caches.match(new URL(URL_PAGE, document.baseURI).href) : null;
    if (rep) { await partagerOuTelecharger(pdfEnFichier(await rep.arrayBuffer(), 'echelle_etalonnage_A4.pdf')); return; }
  } catch { /* on retombe sur le lien direct */ }
  const a = document.createElement('a'); a.href = URL_PAGE; a.download = 'echelle_etalonnage_A4.pdf'; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
}

async function pageControle() {
  const msg = $('ctl-msg'); message(msg, '');
  const profil = profilActif();
  if (!profil) { message(msg, 'Étalonne d\'abord ton imprimante : la page de contrôle sert à vérifier la correction.', { erreur: true }); return; }
  try {
    const pdfLib = await import('../vendor/pdf-lib.esm.min.js');
    const plan = composerControle({ papier: papier('A4'), profil, margeSecurite: S.prefs.margeSecurite });
    await partagerOuTelecharger(pdfEnFichier(await rendrePdfOctets(plan, { pdfLib }), plan.nomFichier));
  } catch (e) { message(msg, `Impossible de fabriquer la page : ${e.message}`, { erreur: true }); }
}

/* ---------- carre de 10 cm : verdict ---------- */
function rendreVerdict() {
  const l = lireNombre($('c-l').value), h = lireNombre($('c-h').value);
  const v = $('verdict');
  if (!Number.isFinite(l) || !Number.isFinite(h)) { v.hidden = true; return; }
  const ecart = Math.max(Math.abs(l - 100), Math.abs(h - 100));
  v.hidden = false; v.classList.toggle('bad', ecart > 1);
  v.textContent = ecart <= 1 ? `C'est juste : écart de ${fr(ecart, 1)} mm, sous 1 mm.` : `Écart de ${fr(ecart, 1)} mm. Refais l'étalonnage.`;
}

/* ======================================================================================================
   MESURES DETAILLEES (xA0, xA18, yB0, yB18) : bords reels de l'impression
   ====================================================================================================== */
let analyse = null;
const lireReleves = () => Object.fromEntries(CHAMPS.map((c) => [c, lireNombre($(`r-${c}`).value)]));
function rendreReleves() {
  const r = lireReleves();
  const remplis = CHAMPS.filter((c) => $(`r-${c}`).value.trim() !== '');
  analyse = analyserReleves(r);
  for (const c of CHAMPS) {
    const champ = document.querySelector(`[data-releve="${c}"]`);
    champ.classList.toggle('err', remplis.length > 0 && analyse.manquants.includes(c));
  }
  let msg = '';
  if (remplis.length && analyse.manquants.length) msg = `Il manque : ${analyse.manquants.join(', ')}.`;
  else if (analyse.erreurs.length) msg = analyse.erreurs[0];
  message($('mes-note'), msg, { erreur: true });
  const res = $('mes-resultat');
  res.hidden = !analyse.ok;
  $('mes-enregistrer').disabled = !analyse.ok;
  if (analyse.ok) {
    const m = analyse.blancs;
    res.textContent = `Largeur imprimée à ${fixe(analyse.kx * 100, 2)} %, hauteur à ${fixe(analyse.ky * 100, 2)} %. Bords blancs : gauche ${fr(m.gauche, 1)}, haut ${fr(m.haut, 1)}, droite ${fr(m.droite, 1)}, bas ${fr(m.bas, 1)} mm.`;
  }
}

function enregistrerMesures() {
  if (!analyse?.ok) return;
  const r = lireReleves(), base = profilActif();
  let profil;
  try {
    profil = creerProfil({
      id: base?.id ?? `p-${Date.now().toString(36)}`, nom: base?.nom ?? NOM_PAR_DEFAUT, chemin: base?.chemin ?? { service: 'android', mode: 'ajuster' },
      kx: analyse.kx, ky: analyse.ky, decalage: { x: r.xA0 - analyse.kx * 15, y: r.yB0 - analyse.ky * 58.5 },
      blancs: analyse.blancs, papierReference: 'A4', source: 'mesure', date: new Date().toISOString(), notes: base?.notes ?? '',
    });
  } catch (e) { message($('mes-note'), e instanceof ErreurImpression ? e.message : 'Mesures impossibles.', { erreur: true }); return; }
  S.profils = base ? S.profils.map((p) => (p.id === base.id ? profil : p)) : [...S.profils, profil];
  S.actif = profil.id;
  sauver(); marquerPremierLancementVu(stock); notifier();
  nav.retour();
  message($('rg-msg'), 'Mesures enregistrées.');
}

/* ======================================================================================================
   REGLAGES / MON IMPRIMANTE
   ====================================================================================================== */
function modifierProfil(patch) {
  const p = profilActif(); if (!p) return;
  const nouveau = creerProfil({ ...p, ...patch, date: p.creeLe });
  S.profils = S.profils.map((x) => (x.id === p.id ? nouveau : x));
  sauver(); notifier(); rendreReglages();
}

export function rendreReglages() {
  const p = profilActif();
  $('rg-nom').textContent = p ? p.nom : 'Aucune imprimante';
  $('rg-chemin').textContent = p ? (estEtalonne(p) ? libelleChemin(p) : `${libelleChemin(p)} · pas étalonnée`) : 'Pas encore étalonnée';
  const st = $('rg-statut');
  st.classList.toggle('non', !estEtalonne(p));
  st.lastChild.textContent = estEtalonne(p) ? 'étalonnée' : 'pas étalonnée';
  st.querySelector('svg').hidden = !estEtalonne(p);
  $('rg-refaire').textContent = p ? 'Refaire l\'étalonnage' : 'Étalonner mon imprimante';
  for (const id of ['rg-nom-saisie']) $(id).closest('.row').hidden = !p;
  $('lbl-service').closest('.row').hidden = !p; $('rg-service').hidden = !p; $('rg-mode').hidden = !p;
  $('rg-supprimer').hidden = !p;
  if (p) {
    if (document.activeElement !== $('rg-nom-saisie')) $('rg-nom-saisie').value = p.nom;
    for (const b of $('rg-service').children) b.setAttribute('aria-checked', String(b.dataset.service === p.chemin.service));
    for (const b of $('rg-mode').children) b.setAttribute('aria-checked', String(b.dataset.mode === p.chemin.mode));
  }
  if (document.activeElement !== $('rg-marge')) $('rg-marge').value = fr(S.prefs.margeSecurite, 1);
  if (document.activeElement !== $('rg-seuil')) $('rg-seuil').value = String(S.prefs.seuilPpp);
  $('rg-pourcent').setAttribute('aria-checked', String(S.prefs.pourcentPage));
  $('rg-coupe').setAttribute('aria-checked', String(S.prefs.coupeImage));
}

/** Ecrans de l'etalonnage a (re)preparer quand ils s'affichent. */
export function preparerEcran(nom) {
  if (nom === 'cal-3') {
    $('champ-haut').classList.remove('err'); $('champ-gauche').classList.remove('err');
    $('err-haut').hidden = true; $('err-gauche').hidden = true;
  } else if (nom === 'cal-4') {
    const p = profilActif();
    const g = $('cal-ok-nom'); g.textContent = '';
    g.append(document.createTextNode(p?.nom ?? NOM_PAR_DEFAUT));
    if (p) { const s = document.createElement('small'); s.textContent = libelleChemin(p); g.append(s); }
  } else if (nom === 'reglages') {
    rendreReglages();
  } else if (nom === 'mesures') {
    rendreReleves();
  } else if (nom === 'controle') {
    message($('ctl-msg'), ''); rendreVerdict();
  }
}

export function initEtalonnage(navigation) {
  nav = navigation;

  /* saisie guidee */
  for (const id of ['cal-haut', 'cal-gauche']) {
    $(id).addEventListener('input', (e) => {
      filtrerNombre(e.target);
      const v = verifierLongueur(e.target.value);
      if (v.ok || v.vide) { const c = e.target.closest('.champ'); c.classList.remove('err'); c.querySelector('.aide-champ').hidden = true; }
    });
  }
  $('cal-haut').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('cal-gauche').focus(); } });
  $('cal-gauche').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); calculer(); } });

  /* mesures */
  for (const c of CHAMPS) $(`r-${c}`).addEventListener('input', (e) => { filtrerNombre(e.target); rendreReleves(); });
  for (const id of ['c-l', 'c-h']) $(id).addEventListener('input', (e) => { filtrerNombre(e.target); rendreVerdict(); });

  /* reglages */
  $('rg-nom-saisie').addEventListener('input', (e) => { const nom = e.target.value.trim(); if (nom && profilActif()) modifierProfil({ nom }); });
  for (const b of $('rg-service').children) b.addEventListener('click', () => modifierProfil({ chemin: { ...profilActif().chemin, service: b.dataset.service } }));
  for (const b of $('rg-mode').children) b.addEventListener('click', () => modifierProfil({ chemin: { ...profilActif().chemin, mode: b.dataset.mode } }));
  $('rg-marge').addEventListener('input', (e) => {
    filtrerNombre(e.target);
    const v = lireNombre(e.target.value);
    if (Number.isFinite(v)) { S.prefs.margeSecurite = Math.min(10, Math.max(0, v)); sauver(); notifier(); }
  });
  $('rg-marge').addEventListener('change', () => { $('rg-marge').value = fr(S.prefs.margeSecurite, 1); });
  $('rg-seuil').addEventListener('input', (e) => {
    filtrerNombre(e.target, { decimal: false });
    const v = parseInt(e.target.value, 10);
    if (Number.isFinite(v) && v >= 20) { S.prefs.seuilPpp = Math.min(600, v); sauver(); notifier(); }
  });
  $('rg-seuil').addEventListener('change', () => { $('rg-seuil').value = String(S.prefs.seuilPpp); });
  $('rg-pourcent').addEventListener('click', () => {
    S.prefs.pourcentPage = !S.prefs.pourcentPage;
    if (!S.prefs.pourcentPage && S.mode === 'pourcent') S.mode = 'largeur';
    sauver(); notifier(); rendreReglages();
  });
  $('rg-coupe').addEventListener('click', () => { S.prefs.coupeImage = !S.prefs.coupeImage; S.coupe = S.prefs.coupeImage; sauver(); notifier(); rendreReglages(); });
  $('rg-deplier').addEventListener('click', (e) => {
    const ouvert = e.currentTarget.getAttribute('aria-expanded') !== 'true';
    e.currentTarget.setAttribute('aria-expanded', String(ouvert)); $('rg-avance').hidden = !ouvert;
  });

  $('fichier-import').addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const r = importer(await f.text(), S.profils);
      S.profils = r.profils;
      if (!profilActif() && S.profils.length) S.actif = S.profils[0].id;
      sauver(); marquerPremierLancementVu(stock); notifier(); rendreReglages();
      message($('rg-msg'), `${r.importes} imprimante${r.importes > 1 ? 's' : ''} importée${r.importes > 1 ? 's' : ''}.`);
    } catch { message($('rg-msg'), 'Ce fichier n\'est pas un réglage Échelle valide.', { erreur: true }); }
  });
}

/** Actions des boutons `data-act` qui relevent de l'etalonnage. @returns {boolean} true si l'action a ete traitee. */
export function actionEtalonnage(act) {
  switch (act) {
    case 'calculer': calculer(); return true;
    case 'page-etalonnage': pageEtalonnage($('cal-msg')); return true;
    case 'page-etalonnage-complete': pageEtalonnage($('rg-msg')); return true;
    case 'page-controle': pageControle(); return true;
    case 'mes-enregistrer': enregistrerMesures(); return true;
    case 'exporter':
      telecharger(new Blob([exporter(S)], { type: 'application/json' }), 'echelle_reglages.json'); return true;
    case 'importer': $('fichier-import').click(); return true;
    case 'supprimer': nav.ouvrirFeuille('d-suppr'); return true;
    case 'supprimer-confirme': {
      const p = profilActif();
      nav.fermerFeuille().then(() => {
        if (!p) return;
        S.profils = S.profils.filter((x) => x.id !== p.id);
        S.actif = S.profils[0]?.id ?? null;
        sauver(); notifier(); rendreReglages();
        message($('rg-msg'), 'Imprimante supprimée.');
      });
      return true;
    }
    default: return false;
  }
}
