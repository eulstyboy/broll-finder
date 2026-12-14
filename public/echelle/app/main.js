// Échelle · écran principal (usage « image seule »). Tout est local : aucun appel réseau.
import { rendrePdfOctets, formaterFr, FORMATS_TYPES } from '../impression-exacte/index.js';
import { S, $, fr, fixe, enrichir, filtrerNombre, profilActif, sauver, surChangement } from './etat.js';
import { lireImage, rapportTexte, pixelsAffiches, MESSAGES } from './lecture-image.js';
import {
  calculer, construireAlertes, libelleBouton, boiteFormat, lireNombre, nomOrientation, phrasePlacement,
  PAPIERS_CHIPS, FORMATS_CHIPS, PERSO_MIN, PERSO_MAX, zones, construirePapier, margeEffective,
} from './calcul.js';
import { Apercu } from './apercu.js';
import { replacerDans } from './apercu-geometrie.js';
import { pdfEnFichier, peutPartager, telecharger, partagerOuTelecharger, tailleLisible } from './sortie.js';
import { recupererPartage, aUnPartageEnAttente } from './partage.js';
import { initEtalonnage, ouvrirEtalonnage } from './etalonnage.js';

let R = null;                 // dernier calcul
let enCours = false;          // fabrication en cours
let persoInvalide = false;
let erreurFabrication = '';
let minuteur = 0;

const apercu = new Apercu($('apercu'), { wMax: 232, hMax: 340, regles: true, interactif: true, cotes: true, onDeplacer: (p) => { S.placement = 'libre'; S.libre = p; modifie(); } });
const apercuMini = new Apercu($('apercu-mini'), { wMax: 100, hMax: 141, regles: false, interactif: false, cotes: false });

/* ---------- calcul / rendu ---------- */
function params() {
  return {
    image: S.image, papier: S.prefs.papier, orientation: S.prefs.orientation, perso: S.prefs.perso,
    mode: S.mode, texte: S.texte, unite: S.prefs.unite, pourcent: S.pourcent, format: S.format,
    placement: S.placement, libre: S.libre, coupe: S.coupe, profil: profilActif(), marge: S.prefs.margeSecurite, seuil: S.prefs.seuilPpp,
  };
}
const vibrer = (ms) => { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(ms); };
function recalculer() { R = calculer(params()); rendre(); }
function modifie() { effacerResultat(); recalculer(); }
function modifieDiffere() { clearTimeout(minuteur); minuteur = setTimeout(modifie, 100); }

function effacerResultat() { S.resultat = null; erreurFabrication = ''; }

const ETIQ_SERVICE = { android: 'Android', hpsmart: 'HP Smart' };
const ETIQ_MODE = { ajuster: 'Ajuster', remplir: 'Remplir' };

function rendre() {
  const p = profilActif();
  // bandeau profil
  const bandeau = $('bandeau-profil');
  bandeau.classList.toggle('none', !p);
  $('profil-l1').textContent = p ? `${p.nom} · ${ETIQ_SERVICE[p.chemin.service]} · ${ETIQ_MODE[p.chemin.mode]}` : 'Aucun profil d\'imprimante';
  $('profil-l2').textContent = p ? `Correction ×${fixe(1 / p.kx, 3)} largeur · ×${fixe(1 / p.ky, 3)} hauteur` : 'Impression sans correction · toucher pour étalonner';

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
  for (const b of $('chips-papier').children) b.setAttribute('aria-pressed', String(b.dataset.papier === S.prefs.papier));
  $('chip-perso').setAttribute('aria-pressed', String(S.prefs.papier === 'perso'));
  for (const b of document.querySelectorAll('[data-orientation]')) b.setAttribute('aria-pressed', String(b.dataset.orientation === S.prefs.orientation));
  $('bloc-perso').hidden = S.prefs.papier !== 'perso';
  if (R?.papier) {
    const pa = R.papier;
    $('papier-dim').textContent = `${pa.libelle} · ${fr(pa.largeur)} × ${fr(pa.hauteur)} mm`;
    $('apercu-papier').textContent = nomOrientation(pa);
  }

  // 03 taille
  for (const b of $('modes-taille').children) b.setAttribute('aria-selected', String(b.dataset.mode === S.mode));
  $('taille-mesure').hidden = !(S.mode === 'largeur' || S.mode === 'hauteur');
  $('taille-format').hidden = S.mode !== 'format';
  $('taille-pourcent').hidden = S.mode !== 'pourcent';
  for (const b of $('seg-unite').children) b.setAttribute('aria-pressed', String(b.dataset.unite === S.prefs.unite));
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
  rendreAlertes(alertes);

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

  // barre d'action
  const btn = $('btn-fabriquer'), fichier = $('nom-fichier-prevu');
  const bloque = !plan || alertes.some((a) => a.bloquante) || persoInvalide;
  $('sum').hidden = !plan; $('sum-place').hidden = !plan;
  if (plan) {
    const r = plan.resume, net = r.ppp >= S.prefs.seuilPpp - 1e-9;
    $('sum-taille').textContent = `${fr(r.l / 10, 1)} × ${fr(r.h / 10, 1)}`;
    const petit = document.createElement('small'); petit.textContent = ' cm'; $('sum-taille').append(petit);
    $('sum-ppp').textContent = `${Math.round(r.ppp)} ppp`;
    $('sum-net').textContent = net ? '✓ net' : `seuil ${S.prefs.seuilPpp}`;
    $('sum-ppp').parentElement.classList.toggle('faible', !net);
    $('sum-place').textContent = `sur ${nomOrientation(R.papier)} · ${phrasePlacement(S.placement)}`;
    $('ep-papier').textContent = nomOrientation(R.papier);
    $('ep-taille').textContent = `${fr(r.l / 10, 1)} × ${fr(r.h / 10, 1)} cm`;
    $('ep-ppp').textContent = `${Math.round(r.ppp)} ppp ${net ? '✓' : '!'}`;
  }
  btn.disabled = bloque || enCours;
  btn.textContent = enCours ? 'Fabrication…' : libelleBouton(alertes);
  $('progression').hidden = !enCours;
  fichier.classList.toggle('erreur', !!erreurFabrication);
  fichier.textContent = erreurFabrication || (!img ? 'Choisir une image pour commencer'
    : plan ? plan.nomFichier : R?.vide ? 'Saisir une taille' : 'Corriger la taille pour continuer');
  $('fabrication').hidden = !!S.resultat;
  $('resultat').hidden = !S.resultat;
  if (S.resultat) {
    $('res-nom').textContent = `${S.resultat.fichier.name} · ${tailleLisible(S.resultat.fichier.size)}`;
    $('btn-ouvrir').hidden = !peutPartager(S.resultat.fichier);
  }
}

function rendreAlertes(alertes) {
  const c = $('alertes');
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
  }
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
  effacerResultat(); recalculer();
  // « Libre » : si l'image sort de la zone sure apres le changement de papier, on la recentre (specs 6.9)
  if (S.placement === 'libre' && R?.boite && R.zones) {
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
      if (ok) { S.prefs.perso = { ...S.prefs.perso, [cle]: v }; sauver(); }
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

const texteDepuisMm = (mm) => (S.prefs.unite === 'cm' ? fr(mm / 10, 2) : fr(mm, 1));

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

function changerUnite(u) {
  if (u === S.prefs.unite) return;
  const v = lireNombre(S.texte);
  if (Number.isFinite(v)) S.texte = u === 'cm' ? fr(v / 10, 2) : fr(v * 10, 1);
  S.prefs.unite = u; sauver(); modifie();
}

/* ---------- image ---------- */
async function chargerFichier(fichier) {
  const msg = $('msg-image'); msg.hidden = true;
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
  effacerResultat();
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
  $('sec-taille').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const champ = S.mode === 'pourcent' ? $('saisie-pc') : $('saisie-taille');
  champ.focus({ preventScroll: true });
  if (champ.select) champ.select();
}

/* ---------- fabrication ---------- */
async function fabriquer() {
  if (!R?.plan || enCours) return;
  enCours = true; erreurFabrication = ''; rendre();
  try {
    await new Promise((r) => setTimeout(r, 30)); // laisse le navigateur peindre « Fabrication… »
    const pdfLib = await import('../vendor/pdf-lib.esm.min.js');
    const octets = await rendrePdfOctets(R.plan, { pdfLib, images: { img: S.image.octets } });
    S.resultat = { fichier: pdfEnFichier(octets, R.plan.nomFichier) };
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

/* ---------- clavier ouvert : aperçu épinglé (specs 6.7) ---------- */
function majClavier() {
  const hauteur = Math.min(window.innerHeight, window.visualViewport?.height ?? Infinity);
  const champ = document.activeElement;
  const dansReglages = champ?.matches?.('#reglages input[type=text], #reglages input:not([type])') && !$('ecran-image').hidden;
  const ouvert = !!S.image && !!dansReglages && hauteur < 600 && matchMedia('(pointer: coarse)').matches;
  document.body.classList.toggle('clavier', ouvert);
  $('epingle').hidden = !ouvert;
  $('btn-ok-clavier').hidden = !ouvert;
}

/* ---------- démarrage ---------- */
function init() {
  construirePuces();
  branchementsTaille();
  $('btn-choisir').addEventListener('click', () => $('fichier-image').click());
  $('btn-changer').addEventListener('click', () => $('fichier-image').click());
  $('fichier-image').addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (f) await chargerFichier(f);
  });
  $('btn-fabriquer').addEventListener('click', fabriquer);
  $('btn-ouvrir').addEventListener('click', async () => { if (S.resultat) await partagerOuTelecharger(S.resultat.fichier); });
  $('btn-enregistrer').addEventListener('click', () => { if (S.resultat) telecharger(S.resultat.fichier, S.resultat.fichier.name); });
  $('btn-modifier').addEventListener('click', () => { effacerResultat(); rendre(); });
  $('bandeau-profil').addEventListener('click', () => versEtalonnage());
  $('btn-retour').addEventListener('click', retour);
  for (const b of document.querySelectorAll('[data-bientot]')) {
    b.addEventListener('click', () => {
      const n = $('bientot'); n.hidden = false;
      n.textContent = b.dataset.bientot === 'Planche'
        ? 'Planche, bientôt : plusieurs images sur une feuille, rangement automatique, espacement réglable, traits de coupe.'
        : 'Affiche, bientôt : un grand visuel sur plusieurs feuilles, recouvrement, repères en croix, page de plan.';
      clearTimeout(init.t); init.t = setTimeout(() => { n.hidden = true; }, 6000);
    });
  }
  document.addEventListener('focusin', majClavier);
  document.addEventListener('focusout', () => setTimeout(majClavier, 50));
  window.visualViewport?.addEventListener('resize', majClavier);

  initEtalonnage({ retour: () => { recalculer(); } });
  surChangement(() => { effacerResultat(); recalculer(); }); // profil ou reglage modifie depuis l'etalonnage

  recalculer();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => { /* hors HTTPS : pas d'installation, l'appli marche quand meme */ });

  if (aUnPartageEnAttente()) {
    recupererPartage().then(async (f) => {
      history.replaceState(null, '', location.pathname);
      if (f) await chargerFichier(f);
    });
  }
}

init();
