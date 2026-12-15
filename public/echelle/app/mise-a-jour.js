// Mise a jour sans geste : quand un nouveau service worker prend la main, la page se recharge une seule fois si elle est inactive.
// Si l'utilisateur est en train de travailler (saisie, fabrication, image ou PDF en cours), on affiche un bandeau a la place.
// Rien n'est perdu : profils et reglages sont deja dans localStorage ; l'image, elle, n'est jamais persistee (vie privee), d'ou le bandeau.
const CLE = 'echelle-rechargement';   // sessionStorage : garde contre les boucles de rechargement
const FENETRE_MS = 10000;

/** Etat « occupe » : champ en cours de saisie, ou travail en cours (voir main.js). */
export function estOccupe(travailEnCours = () => false) {
  const a = document.activeElement;
  const saisie = !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'button' && a.type !== 'checkbox' && a.type !== 'radio';
  return saisie || !!travailEnCours();
}

export function initMiseAJour({ travailEnCours = () => false, affichageVersion = null } = {}) {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  let avaitControleur = !!sw.controller; // premiere installation : le 1er controllerchange (claim) ne recharge pas
  let bandeau = null, enAttente = false;

  const recharger = () => {
    try { sessionStorage.setItem(CLE, String(Date.now())); } catch { /* stockage indisponible : on recharge quand meme une fois (voir deja) */ }
    location.reload();
  };
  const dejaRecharge = () => {
    try { const t = Number(sessionStorage.getItem(CLE)); return t && Date.now() - t < FENETRE_MS; } catch { return false; }
  };

  function montrerBandeau() {
    if (bandeau) return;
    bandeau = document.createElement('div');
    bandeau.className = 'maj-bandeau'; bandeau.setAttribute('role', 'status');
    const t = document.createElement('span'); t.textContent = 'Nouvelle version prête';
    const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Recharger'; b.addEventListener('click', recharger);
    bandeau.append(t, document.createTextNode(' · '), b);
    document.body.append(bandeau);
  }

  function nouvelleVersionPrise() {
    if (!avaitControleur) { avaitControleur = true; return; }
    if (dejaRecharge()) return; // deja recharge a l'instant : on ne reboucle pas
    if (estOccupe(travailEnCours)) { enAttente = true; montrerBandeau(); return; }
    recharger();
  }
  sw.addEventListener('controllerchange', nouvelleVersionPrise);

  // Numero de version : demande au service worker actif.
  sw.addEventListener('message', (e) => {
    if (e.data?.type === 'version' && affichageVersion) affichageVersion(e.data.version);
  });
  const demanderVersion = () => sw.controller?.postMessage({ type: 'version' });
  sw.addEventListener('controllerchange', demanderVersion);
  if (sw.controller) demanderVersion();

  sw.register('sw.js', { scope: './' }).then((reg) => {
    // Une version deja installee mais en attente (cas d'une ancienne page) : on la fait passer.
    if (reg.waiting) reg.waiting.postMessage({ type: 'skipWaiting' });
    if (navigator.onLine) reg.update().catch(() => { /* hors ligne ou serveur absent : sans importance */ });
    sw.ready.then(demanderVersion);
    // Retour au premier plan d'une appli restee ouverte (TWA) : nouvelle verification.
    document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine) reg.update().catch(() => {}); });
  }).catch(() => { /* hors HTTPS : pas d'installation, l'appli marche quand meme */ });
  return { occupe: () => enAttente };
}
