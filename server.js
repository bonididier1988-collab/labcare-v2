// Labcare V2 — serveur unique (Express + SQLite).
// Sert le frontend et l'API. Construit à partir du PRD final Labcare
// (21 novembre 2026) et des documents 02 à 06.
// Usage interne uniquement — aucun accès patient, aucun contenu médical affiché.
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const dbModule = require('./db');
const logger = require('./lib/logger');
const { isProd } = require('./lib/config');
const { signSessionToken, verifySessionToken, hashTokenId, DESKTOP_TTL_MS, MOBILE_TTL_MS } = require('./lib/jwt');

const PORT = process.env.PORT || 3200;

// --- Référentiel PRD final ---
// Les 3 parcours (un dossier = un parcours). Chaque étape a un rôle précis :
// seul l'utilisateur dont le rôle correspond à l'étape en cours peut la
// faire avancer.
const JOURNEYS = {
  particulier: [
    { n: 1, label: 'RDV pris', role: 'secretariat' },
    { n: 2, label: 'RDV confirmé', role: 'secretariat' },
    { n: 3, label: 'Prélèvement ou Examen effectué', role: 'intervention' },
    { n: 4, label: 'Au laboratoire pour analyse', role: 'technicien' },
    { n: 5, label: 'Pour validation', role: 'biologiste' },
    { n: 6, label: 'Résultats délivrés', role: 'resident' },
  ],
  entreprise: [
    { n: 1, label: 'RDV pris', role: 'secretariat' },
    { n: 2, label: 'RDV confirmé', role: 'secretariat' },
    { n: 3, label: 'Prélèvement ou Examen effectué', role: 'intervention' },
    { n: 4, label: 'Au laboratoire pour analyse', role: 'technicien' },
    { n: 5, label: 'Pour validation', role: 'biologiste' },
    { n: 6, label: 'Compilations des résultats', role: 'secretariat' },
    { n: 7, label: 'Rapport', role: 'resident' },
    { n: 8, label: 'Résultats délivrés', role: 'resident' },
  ],
  campagne: [
    { n: 1, label: 'Prise de RDV', role: 'secretariat' },
    { n: 2, label: 'RDV confirmé', role: 'secretariat' },
    { n: 3, label: 'Intervention', role: 'intervention' },
    { n: 4, label: 'Rapport', role: 'resident' },
  ],
};
const ROLES = {
  secretariat: 'Secrétariat / Accueil',
  intervention: 'Équipe d\'intervention',
  technicien: 'Technicien de biologie médicale',
  biologiste: 'Médecin Biologiste',
  resident: 'Médecin résident',
  admin: 'Administrateur',
};
const TYPE_DOSSIER = ['Avec prélèvement', 'Sans prélèvement', 'Les deux'];
const TYPE_ORGANISATION = ['ONG', 'ASSOCIATION', 'EGLISE', 'COMMUNAUTE', 'MOSQUÉE'];
const FORMULES = ['Formule 1', 'Formule 2'];
// Comptes de test (DÉVELOPPEMENT UNIQUEMENT) : ils n'existent que si la
// base a été remplie par seed() (hors production). La liste est exposée au
// frontend par /api/test-accounts, jamais en production.
const TEST_ACCOUNTS = [
  { name: 'Boni Didier', email: 'boni.didier1988@gmail.com', pass: 'Labcare2026Admin', roles: 'Administrateur' },
  { name: 'Awa Coulibaly', email: 'secretariat@labcare-test.ci', pass: 'Labcare2026Accueil', roles: 'Secrétariat / Accueil' },
  { name: 'Fatou Traoré', email: 'fatou@labcare-test.ci', pass: 'Labcare2026Fatou', roles: 'Secrétariat / Accueil' },
  { name: 'Koffi Yao', email: 'intervention@labcare-test.ci', pass: 'Labcare2026Equipe', roles: 'Équipe d\'intervention' },
  { name: 'Serge Kouassi', email: 'technicien@labcare-test.ci', pass: 'Labcare2026Labo', roles: 'Technicien de biologie médicale' },
  { name: 'Dr Marie Koné', email: 'biologiste@labcare-test.ci', pass: 'Labcare2026Biologiste', roles: 'Médecin Biologiste' },
  { name: 'Dr Jean Bamba', email: 'resident@labcare-test.ci', pass: 'Labcare2026Resident', roles: 'Médecin résident' },
  { name: "Paul N'Guessan", email: 'paul@labcare-test.ci', pass: 'Labcare2026Cumul', roles: 'Équipe d\'intervention + Secrétariat' },
];
// Les exceptions dépendent du type de client (décision d'Hervé, 22 nov.
// 2026) : un particulier, une entreprise et une campagne n'ont pas les
// mêmes. « closes » veut dire que l'exception clôture le dossier ;
// sinon, le dossier est bloqué et peut reprendre à l'étape où il était
// bloqué (reprise par un rôle de « notify »). « types » dit pour quels
// types de client l'exception peut être signalée à la main.
// « Résultat en retard » n'est plus une exception à signaler : le dossier
// est bloqué automatiquement quand le délai est dépassé. La clé reste ici
// pour l'affichage et la reprise des dossiers déjà bloqués pour ce motif.
// « steps » dit à quelles étapes l'exception a un sens (cohérence rôle /
// action, 27 nov. 2026) : une annulation de RDV avant ou pendant
// l'intervention (étapes 1 à 3) ; un patient absent ou un prélèvement
// impossible pendant l'intervention (étape 3) ; un échantillon non
// conforme au laboratoire ou à la validation (étapes 4 et 5). Après la
// validation (compilation, rapport, remise), il n'y a plus d'exception à
// signaler. « when » ajoute une condition sur le dossier (lieu, type).
const hasSample = (d) => d.type_dossier !== 'Sans prélèvement';
const EXCEPTIONS = {
  annule: { label: 'RDV annulé par le patient', closes: true, notify: ['secretariat'], types: ['particulier'], steps: [1, 2, 3] },
  // « reprogram » : l'examen n'a pas pu se faire (ou doit être refait).
  // L'équipe rentre à la base (ou le patient repart de chez Labcare) ; la
  // Secrétaire reprogramme un nouveau RDV et le parcours repart à l'étape
  // 1 « RDV pris » (décision d'Hervé, 27 nov. 2026, confirmée le 29 nov.
  // 2026 : reprogrammer n'est pas confirmer, la confirmation vient après).
  absent: { label: 'Patient absent à domicile', closes: false, reprogram: true, notify: ['secretariat'], types: ['particulier'], steps: [3], when: (d) => (d.lieu || 'À domicile') === 'À domicile' },
  absent_labcare: { label: 'Patient absent à Labcare', closes: false, reprogram: true, notify: ['secretariat'], types: ['particulier'], steps: [3], when: (d) => d.lieu === 'Chez Labcare' },
  prelevement_impossible: { label: 'Prélèvement impossible', closes: false, reprogram: true, notify: ['secretariat'], types: ['particulier', 'entreprise'], steps: [3], when: hasSample },
  echantillon: { label: 'Échantillon à refaire / non conforme', closes: false, reprogram: true, notify: ['secretariat'], types: ['particulier', 'entreprise'], steps: [4, 5], when: hasSample },
  annule_entreprise: { label: "RDV annulé par l'entreprise", closes: true, notify: ['secretariat'], types: ['entreprise'], steps: [1, 2, 3] },
  annule_organisation: { label: "RDV annulé par l'organisation", closes: true, notify: ['secretariat'], types: ['campagne'], steps: [1, 2, 3] },
  // Pas une exception à signaler : blocage automatique quand le délai est
  // dépassé, seulement tant que le résultat n'est pas validé (étapes 4 et 5).
  resultat_retard: { label: 'Résultat en retard', closes: false, notify: ['biologiste', 'resident'], types: [], steps: [] },
};
// Exceptions que l'on peut signaler sur ce dossier, à son étape actuelle.
function exceptionsFor(d) {
  return Object.entries(EXCEPTIONS)
    .filter(([, e]) => e.types.includes(d.type_client) && e.steps.includes(d.etape_en_cours) && (!e.when || e.when(d)))
    .map(([key, e]) => ({ key, label: e.label, closes: e.closes, reprogram: !!e.reprogram }));
}
// Étapes où un résultat peut être « en retard » : analyse (4) et
// validation (5). Une fois l'étape 5 validée, le résultat est disponible.
const LATE_STEPS = [4, 5];
const LOCKOUT_AFTER = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

let db;

function validPassword(pw) {
  // bcrypt ne retient que les 72 premiers octets d'un mot de passe : un
  // mot de passe plus long serait tronqué silencieusement (deux mots de
  // passe différents avec les mêmes 72 premiers octets donneraient le
  // même hash). On impose donc aussi un maximum de 72 octets.
  return typeof pw === 'string' && pw.length >= 10 && Buffer.byteLength(pw, 'utf8') <= 72 && /[A-Za-z]/.test(pw) && /[0-9]/.test(pw);
}
// Longueurs maximales des champs texte : un champ trop long est rejeté
// (400) plutôt que stocké. En complément de la limite de 100 ko du corps
// JSON, cela évite qu'un texte géant soit enregistré puis affiché.
const TEXT_LIMITS = {
  username: [200, "nom d'utilisateur"], full_name: [200, 'nom complet'], fonction: [200, 'fonction / poste'],
  nom: [200, 'nom'], telephone: [40, 'téléphone'], contact: [200, 'contact'],
  adresse_domicile: [500, 'adresse du domicile'],
  nom_entreprise: [200, "nom de l'entreprise"],
  point_focal_nom: [200, 'nom du point focal'], point_focal_contact: [200, 'contact du point focal'],
  fonction_point_focal: [200, 'fonction du point focal'],
  formule: [100, 'formule'], formule_entreprise: [100, 'formule entreprise'],
  email: [254, 'adresse e-mail'],
  nom_campagne: [200, 'nom de la campagne'], dates_campagne: [200, 'dates de la campagne'],
  lieu_campagne: [200, 'lieu de la campagne'], theme: [200, 'thème'],
  nom_organisation: [200, "nom de l'organisation"], type_organisation: [40, "type d'organisation"],
  note: [1000, 'note'], motif: [1000, 'motif'], reason: [1000, 'motif'],
};
function textLengthError(body) {
  for (const [key, [max, label]] of Object.entries(TEXT_LIMITS)) {
    const v = body[key];
    if (typeof v === 'string' && v.length > max) return `Le champ « ${label} » est trop long (maximum ${max} caractères).`;
  }
  return null;
}
function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}
// Empreinte d'un jeton d'activation ou de réinitialisation : on ne stocke
// jamais le jeton en clair en base, seulement son sha256. La comparaison
// se fait sur le hash, jamais sur le clair.
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
// Faux hash bcrypt, généré une fois au démarrage : pour un e-mail inconnu,
// on compare quand même le mot de passe contre lui, pour que le temps de
// réponse soit comparable à celui d'un vrai compte (anti-énumération).
const FAKE_PASSWORD_HASH = bcrypt.hashSync(randomToken(), 10);
// Révoque toutes les sessions d'un compte (après un changement de mot de
// passe, par exemple) : les jetons existants ne fonctionnent plus, même si
// leur signature reste valide, car leur ligne a disparu du registre.
function revokeSessions(userId) {
  db.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
}
// Purge des sessions expirées et des jetons expirés ou déjà utilisés :
// les tables ne grossissent pas.
function purgeExpired() {
  if (!db) return;
  const now = Date.now();
  db.run('DELETE FROM sessions WHERE expire_le < ?', [now]);
  db.run('DELETE FROM jetons WHERE expire_le < ? OR utilise = 1', [now]);
}
// Validation des champs de dossier : une date doit être une vraie date
// calendaire (2026-02-30 est rejetée), une heure doit être HH:MM.
function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function isMobile(req) {
  return /mobile|android|iphone|ipad/i.test(req.get('user-agent') || '');
}
function publicUser(u) {
  if (!u) return null;
  const { password_hash, ...rest } = u;
  return { ...rest, roles: Array.isArray(u.roles) ? u.roles : JSON.parse(u.roles || '[]') };
}
function logAuth(userId, email, event, ip) {
  db.run('INSERT INTO auth_logs (user_id, email, evenement, ip, created_at) VALUES (?,?,?,?,?)',
    [userId, email, event, ip || null, Date.now()]);
}
function notifyRoles(roles, dossierId, message) {
  const users = db.all('SELECT * FROM users WHERE is_active = 1');
  const now = Date.now();
  for (const u of users) {
    const r = JSON.parse(u.roles || '[]');
    if (r.some((x) => roles.includes(x))) {
      db.run('INSERT INTO notifications (dossier_id, destinataire_id, message, created_at) VALUES (?,?,?,?)',
        [dossierId, u.id, message, now]);
    }
  }
}
function addHistory(dossierId, user, etapeAvant, etapeApres, note, motifException) {
  db.run(
    'INSERT INTO dossier_historique (dossier_id, etape_avant, etape_apres, auteur_id, note, motif_exception, created_at) VALUES (?,?,?,?,?,?,?)',
    [dossierId, etapeAvant, etapeApres, user ? user.id : null, note || null, motifException || null, Date.now()]
  );
}
// Crée une session JWT : le jeton est signé (HS256) et sa ligne est
// inscrite dans le registre `sessions` (jeton_hash = sha256 du jti).
// Durée nominale : 30 min sur bureau, 7 jours sur mobile (PRD §8.4).
// Appelée uniquement après mot de passe correct.
// La session longue (7 jours) n'est accordée que sur un téléphone ET si
// l'utilisateur confirme que son téléphone est protégé par un code de
// verrouillage (case cochée à la connexion). Sinon : 30 minutes glissantes.
function createSession(user, req) {
  const mobile = isMobile(req) && !!(req.body && req.body.mobile === true);
  const { token, jti, expiresAt } = signSessionToken(user.id, mobile);
  const now = Date.now();
  db.run('INSERT INTO sessions (user_id, jeton_hash, created_at, expire_le) VALUES (?,?,?,?)',
    [user.id, hashTokenId(jti), now, expiresAt]);
  return { token, expires: expiresAt, mobile };
}
function setSessionCookie(res, session) {
  res.cookie('labcare_session', session.token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    path: '/',
    maxAge: session.expires - Date.now(),
  });
}
function dossierWithNames(row) {
  if (!row) return null;
  const assigned = row.intervenant_id ? db.get('SELECT id, full_name FROM users WHERE id = ?', [row.intervenant_id]) : null;
  const steps = JOURNEYS[row.type_client] || [];
  const step = steps.find((s) => s.n === row.etape_en_cours) || null;
  const exc = row.exception ? EXCEPTIONS[row.exception] : null;
  const acting = actionRoles(row);
  return {
    ...row,
    blocked: !!row.bloque,
    intervenant_nom: assigned ? assigned.full_name : null,
    etape_label: step ? step.label : null,
    etape_role_label: step ? ROLES[step.role] : null,
    exception_label: exc ? exc.label : null,
    // Blocage qui se règle par un nouveau RDV (et non par une reprise).
    exception_reprogram: !!(row.bloque && exc && exc.reprogram),
    // Qui doit agir maintenant (même règle que les boutons de la fiche) :
    // c'est ce qu'affichent les cartes (« À faire par » / « À reprendre par »).
    action_roles: acting,
    action_role_label: acting.map((r) => ROLES[r]).join(' ou '),
  };
}
// Rôles qui peuvent agir sur le dossier maintenant — une seule règle,
// utilisée pour les boutons, les refus du serveur et l'affichage :
// - en cours, non bloqué : le rôle de l'étape (valider, signaler) ;
// - en retard : le rôle de l'étape, qui valide son étape (pas de reprise) ;
// - bloqué par une exception : le rôle de l'étape et les rôles prévenus
//   par l'exception (reprendre) ;
// - terminé : personne.
// Ce que cet utilisateur peut faire sur ce dossier. Les routes
// (avancer, signaler, reprendre, clôturer, modifier) appliquent
// exactement les mêmes règles : un bouton visible marche toujours, et
// une action refusée n'a jamais de bouton.
function permissionsFor(d, user) {
  const roles = (user && user.roles) || [];
  const enCours = d.statut === 'en cours';
  const step = (JOURNEYS[d.type_client] || []).find((s) => s.n === d.etape_en_cours);
  const isStepRole = !!step && roles.includes(step.role);
  const late = !!d.bloque && d.exception === 'resultat_retard';
  const exc = d.exception ? EXCEPTIONS[d.exception] : null;
  const blockedByException = enCours && !!d.bloque && !late;
  return {
    // Le rôle de l'étape valide son étape, même en retard : c'est
    // justement ce qui fait avancer le dossier en retard.
    canAdvance: enCours && isStepRole && (!d.bloque || late),
    canSignalException: enCours && !d.bloque && isStepRole && exceptionsFor(d).length > 0,
    // Reprise sur place après une exception : le rôle de l'étape ou un
    // rôle prévenu — sauf si l'exception demande un nouveau RDV.
    canResume: blockedByException && !!exc && !exc.closes && !exc.reprogram && actionRoles(d).some((r) => roles.includes(r)),
    // Examen pas fait (patient absent, prélèvement impossible, échantillon
    // à refaire) : la Secrétaire reprogramme un RDV, le parcours repart.
    canReprogram: blockedByException && !!exc && !!exc.reprogram && roles.includes('secretariat'),
    // Clôturer (abandon) : le Secrétariat, pour un dossier bloqué par une
    // exception. Un simple retard ne se clôture pas : il se valide.
    canClose: blockedByException && roles.includes('secretariat'),
    canEdit: enCours && roles.includes('secretariat'),
  };
}
function actionRoles(d) {
  if (d.statut !== 'en cours') return [];
  const step = (JOURNEYS[d.type_client] || []).find((s) => s.n === d.etape_en_cours);
  if (!step) return [];
  if (!d.bloque || d.exception === 'resultat_retard') return [step.role];
  const exc = EXCEPTIONS[d.exception];
  // Nouveau RDV à fixer : seule la Secrétaire peut débloquer.
  if (exc && exc.reprogram) return ['secretariat'];
  const roles = [step.role, ...((exc && exc.notify) || [])];
  return roles.filter((r, i) => roles.indexOf(r) === i);
}
function activeAdminCount(exceptId) {
  const users = db.all('SELECT * FROM users WHERE is_active = 1');
  return users.filter((u) => u.is_admin === 1 && u.id !== exceptId).length;
}

// --- Règles des parcours (PRD §4) ---
function journeyFor(dossier) {
  return JOURNEYS[dossier.type_client] || [];
}
function stepOf(dossier, n) {
  return journeyFor(dossier).find((s) => s.n === n) || null;
}
// Étapes suivies par ce dossier, selon son type (Avec / Sans / Les deux).
// Pour une campagne, toutes les étapes du parcours sont suivies.
function allowedSteps(dossier) {
  const steps = journeyFor(dossier).map((s) => s.n);
  if (dossier.type_client === 'campagne') return steps;
  // La validation (étape 5) est obligatoire dans tous les parcours :
  // avec ou sans prélèvement, le dossier passe par la validation.
  if (dossier.type_dossier === 'Sans prélèvement') return steps.filter((n) => n !== 4);
  return steps; // Les deux : étapes 4 et 5 toutes les deux activées
}
// Étape suivante, ou null si le dossier est à sa dernière étape.
function nextStep(dossier) {
  const allowed = allowedSteps(dossier);
  const idx = allowed.indexOf(dossier.etape_en_cours);
  if (idx === -1) return null;
  return idx + 1 < allowed.length ? allowed[idx + 1] : null;
}
// Délai de disponibilité du résultat (PRD §10) : en millisecondes.
// Particulier : 48 h, ou 3 jours si l'examen est long (case cochée).
// Entreprise : 48 h (1-2 personnes), 1 semaine
// (3-8 ou 9-49 personnes), 2 semaines (50-100 ou plus de 100 personnes).
function delaiResultatMs(dossier) {
  const H = 60 * 60 * 1000;
  if (dossier.type_client === 'particulier') return dossier.examen_long ? 72 * H : 48 * H;
  if (dossier.type_client === 'entreprise') {
    const nb = dossier.nombre_participants || dossier.effectif_prevu || 0;
    if (nb <= 2) return 48 * H;
    if (nb <= 49) return 7 * 24 * H;
    return 14 * 24 * H;
  }
  return null; // Campagne : pas de délai de résultat
}
// Vérifie les dossiers en retard et les bloque automatiquement
// (PRD §10, AppFlow §7.2). Appelée à chaque lecture des dossiers et
// toutes les heures. Un dossier déjà bloqué n'est jamais re-notifié.
// Seules les étapes 4 et 5 comptent : une fois la validation faite, le
// résultat est disponible et le dossier n'est plus « en retard ».
function checkLateDossiers() {
  if (!db) return;
  const now = Date.now();
  // Un dossier bloqué « Résultat en retard » à une étape où le résultat
  // est déjà validé (compilation, rapport, remise) est débloqué : sinon le
  // rôle de cette étape (ex. Secrétariat à la compilation) ne peut plus agir.
  const stale = db.all(
    `SELECT * FROM dossiers WHERE statut = 'en cours' AND bloque = 1 AND exception = 'resultat_retard' AND etape_en_cours NOT IN (${LATE_STEPS.join(',')})`
  );
  for (const d of stale) {
    db.run('UPDATE dossiers SET bloque = 0, exception = NULL, motif_blocage = NULL, updated_at = ? WHERE id = ?', [now, d.id]);
    addHistory(d.id, null, d.etape_en_cours, d.etape_en_cours, 'Débloqué automatiquement : le résultat est validé, le délai ne s’applique plus à cette étape.');
  }
  const rows = db.all(
    `SELECT * FROM dossiers WHERE statut = 'en cours' AND bloque = 0 AND date_limite_resultat IS NOT NULL AND date_limite_resultat < ? AND etape_en_cours IN (${LATE_STEPS.join(',')})`,
    [now]
  );
  for (const d of rows) {
    db.run("UPDATE dossiers SET bloque = 1, exception = 'resultat_retard', motif_blocage = ? WHERE id = ?",
      ['Résultat en retard : le délai est dépassé.', d.id]);
    const st = stepOf(d, d.etape_en_cours);
    addHistory(d.id, null, d.etape_en_cours, d.etape_en_cours, 'Délai de disponibilité du résultat dépassé.', 'resultat_retard');
    notifyRoles(['biologiste', 'resident'], d.id, `${d.code} : résultat en retard à « ${st ? st.label : ''} » — à valider en priorité.`);
    logger.warn('dossier_late', { dossierCode: d.code });
  }
}

async function main() {
  db = await dbModule.init();
  // Purge au démarrage, puis toutes les heures (le minuteur ne retient pas
  // le processus à la sortie).
  purgeExpired();
  checkLateDossiers();
  setInterval(() => { purgeExpired(); checkLateDossiers(); }, 60 * 60 * 1000).unref();

  const app = express();
  app.set('trust proxy', 1);
  // En-têtes de sécurité (helmet) + politique CSP. Les styles inline
  // (style="...") sont utilisés dans le frontend : ils restent autorisés ;
  // les scripts inline, eux, sont interdits (aucun n'existe).
  // « useDefaults: false » : sans cela, Helmet ajoute
  // « upgrade-insecure-requests », qui oblige le navigateur à aller
  // chercher le style, le script et les images en https. Sur le réseau
  // local (le PC et les téléphones en Wi-Fi), l'application est en http,
  // sans https : le navigateur ne trouve rien et la page s'affiche sans
  // couleurs ni logo (constaté le 29 novembre 2026). En production, tout
  // est déjà en https, donc rien n'est perdu à le retirer ici.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  }));
  // --- HTTPS imposé en production ---
  // Quand la requête arrive par un proxy qui dit que le visiteur a utilisé
  // http (en-tête X-Forwarded-Proto: http), on redirige vers https. Les
  // accès directs sans cet en-tête et les adresses locales ne sont jamais
  // redirigés : la plateforme d'hébergement termine TLS elle-même.
  function httpsRedirect(req, res, next) {
    if (!isProd) return next();
    const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    if (forwardedProto !== 'http') return next();
    const host = req.hostname || '';
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return next();
    return res.redirect(301, `https://${req.get('host')}${req.originalUrl}`);
  }
  // --- Protection CSRF (double envoi de jeton) ---
  // Le navigateur ne peut pas être trompé par un site tiers : chaque
  // réponse pose un cookie « labcare_csrf » lisible par le JavaScript du
  // site (il ne sert qu'à cela, ce n'est pas le cookie de session), et
  // chaque requête qui modifie des données (/api/* en POST, PATCH, ...)
  // doit renvoyer la même valeur dans l'en-tête X-CSRF-Token. Un site
  // malveillant ne connaît pas cette valeur et ne peut pas la lire
  // (politique de même origine) : sa requête est rejetée (403). Le cookie
  // de session, lui, reste httpOnly et SameSite=lax : c'est la deuxième
  // barrière contre le CSRF.
  const CSRF_COOKIE = 'labcare_csrf';
  function csrfProtection(req, res, next) {
    let token = req.cookies[CSRF_COOKIE];
    if (!token || typeof token !== 'string') {
      token = crypto.randomBytes(32).toString('hex');
      res.cookie(CSRF_COOKIE, token, { httpOnly: false, sameSite: 'lax', secure: isProd, path: '/' });
    }
    if (req.path.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const header = req.get('x-csrf-token') || '';
      // Comparaison en temps constant (sur les condensés, pour accepter
      // des valeurs de longueurs différentes sans fuite de timing).
      const a = crypto.createHash('sha256').update(String(header)).digest();
      const b = crypto.createHash('sha256').update(String(token)).digest();
      if (!crypto.timingSafeEqual(a, b)) {
        return res.status(403).json({ error: 'Jeton de sécurité manquant ou invalide. Rechargez la page et réessayez.' });
      }
    }
    next();
  }
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(httpsRedirect);
  app.use(csrfProtection);
  app.use(express.static(path.join(__dirname, 'public')));

  // Limitation de débit sur les routes sensibles, EN PLUS du verrouillage
  // à 5 échecs (qui reste en place) : elle protège contre les essais
  // massifs venus d'une même adresse. Les limites sont larges pour ne pas
  // gêner l'équipe (environ 5 personnes, éventuellement derrière une même
  // adresse).
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
    validate: { trustProxy: false },
    message: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' },
  });
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    // Seuls les échecs comptent : une équipe derrière une même adresse
    // IP ne se bloque pas en se connectant normalement.
    skipSuccessfulRequests: true,
    validate: { trustProxy: false },
    message: { error: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.' },
  });

  const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // --- Authentification (JWT) ---
  async function auth(req, res, next) {
    const token = req.cookies.labcare_session;
    if (!token) return res.status(401).json({ error: 'Non connecté.' });
    // 1. Signature du jeton (HS256) — un jeton forgé ou modifié est rejeté ici.
    const decoded = verifySessionToken(token);
    if (!decoded || !decoded.jti || typeof decoded.sub !== 'number') {
      return res.status(401).json({ error: 'Non connecté.' });
    }
    // 2. Ligne présente dans le registre `sessions` : la révocation
    //    (déconnexion, désactivation du compte) supprime la ligne, et le
    //    jeton ne fonctionne alors plus, même si sa signature est valide.
    const sess = db.get('SELECT * FROM sessions WHERE jeton_hash = ?', [hashTokenId(decoded.jti)]);
    if (!sess || sess.user_id !== decoded.sub) return res.status(401).json({ error: 'Non connecté.' });
    // 3. Ligne non expirée (c'est le registre qui fait foi : 30 min
    //    glissantes sur bureau, 7 jours fixes sur mobile).
    if (sess.expire_le < Date.now()) {
      db.run('DELETE FROM sessions WHERE id = ?', [sess.id]);
      return res.status(401).json({ error: 'Session expirée, reconnectez-vous.' });
    }
    const user = db.get('SELECT * FROM users WHERE id = ?', [sess.user_id]);
    if (!user || user.is_active !== 1) {
      db.run('DELETE FROM sessions WHERE id = ?', [sess.id]);
      return res.status(401).json({ error: 'Non connecté.' });
    }
    // Session : 30 min d'inactivité sur ordinateur (glissante), 7 jours sur mobile (fixe).
    if (!decoded.mobile) {
      const newExpires = Date.now() + DESKTOP_TTL_MS;
      db.run('UPDATE sessions SET expire_le = ? WHERE id = ?', [newExpires, sess.id]);
      // Le cookie est rafraîchi avec la même valeur : sans cela, le
      // navigateur supprimerait le cookie 30 minutes après la connexion,
      // même si l'utilisateur est actif (le serveur seul prolongeait).
      setSessionCookie(res, { token, expires: newExpires });
    }
    req.user = db.parseRoles(user);
    req.session = sess;
    return next();
  }
  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user.roles.some((r) => roles.includes(r))) {
        return res.status(403).json({ error: 'Votre rôle ne permet pas cette action.' });
      }
      next();
    };
  }
  // Crée un jeton d'activation ou de réinitialisation (stocké haché,
  // usage unique, avec expiration) et retourne le jeton en clair
  // (à envoyer par e-mail en production, affiché en test).
  function createJeton(userId, type, ttlMs) {
    const token = randomToken();
    db.run('INSERT INTO jetons (user_id, type, jeton_hash, expire_le, created_at) VALUES (?,?,?,?,?)',
      [userId, type, hashToken(token), Date.now() + ttlMs, Date.now()]);
    return token;
  }

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  // Routes publiques (sans connexion) : la page de connexion en a besoin
  // avant même qu'un utilisateur soit connecté.
  app.get('/api/public-meta', (req, res) => res.json({ showTestAccounts: !isProd }));
  // Comptes de test : DÉVELOPPEMENT UNIQUEMENT. La table (e-mails + mots
  // de passe) n'est jamais exposée en production : la route répond 404.
  app.get('/api/test-accounts', (req, res) => {
    if (isProd) return res.status(404).json({ error: 'Route inconnue.' });
    res.json({ accounts: TEST_ACCOUNTS });
  });
  // Premier Administrateur (production) : utilisable uniquement tant
  // qu'aucun compte n'existe. Après la création du premier compte, la
  // route répond 404. C'est le seul moyen de créer un compte sans être
  // déjà Administrateur.
  app.post('/api/setup', asyncHandler(async (req, res) => {
    const count = db.get('SELECT COUNT(*) AS c FROM users').c;
    if (count > 0) return res.status(404).json({ error: 'Route inconnue.' });
    const { username, full_name, email, password } = req.body;
    if (!username || !String(username).trim()) return res.status(400).json({ error: "Le nom d'utilisateur est obligatoire." });
    if (!full_name || !String(full_name).trim()) return res.status(400).json({ error: 'Le nom complet est obligatoire.' });
    const em = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return res.status(400).json({ error: 'Adresse e-mail invalide.' });
    const lenErrSetup = textLengthError(req.body);
    if (lenErrSetup) return res.status(400).json({ error: lenErrSetup });
    if (!validPassword(password)) {
      return res.status(400).json({ error: 'Mot de passe invalide : 10 caractères minimum et 72 maximum, avec des lettres et des chiffres.' });
    }
    const now = Date.now();
    const r = db.run(
      'INSERT INTO users (username, full_name, email, password_hash, roles, is_admin, is_active, must_change_password, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [String(username).trim(), String(full_name).trim(), em, bcrypt.hashSync(password, 10), JSON.stringify(['admin']), 1, 1, 0, now, now]
    );
    logAuth(r.id, em, 'setup_admin_created', req.ip);
    logger.info('setup_admin_created', { userId: r.id, email: em });
    res.status(201).json({ user: publicUser(db.get('SELECT * FROM users WHERE id = ?', [r.id])) });
  }));
  app.get('/api/meta', auth, (req, res) => res.json({
    journeys: JOURNEYS, roles: ROLES, exceptions: EXCEPTIONS,
    typeDossier: TYPE_DOSSIER, formules: FORMULES,
  }));

  app.post('/api/auth/login', loginLimiter, asyncHandler(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = req.body.password || '';
    const user = db.get('SELECT * FROM users WHERE email = ?', [email]);
    // Anti-énumération : pour un e-mail inconnu (ou un compte inactif /
    // sans mot de passe), on compare quand même le mot de passe contre un
    // faux hash, pour que le temps de réponse soit comparable à celui d'un
    // vrai compte. La réponse est ensuite la même erreur générique que pour
    // un mauvais mot de passe : rien ne révèle si le compte existe.
    if (!user || user.is_active !== 1 || !user.password_hash) {
      bcrypt.compareSync(password, FAKE_PASSWORD_HASH);
      logAuth(user ? user.id : null, email, 'login', req.ip);
      logger.warn('login_failed', { ip: req.ip, email });
      return res.status(401).json({ error: 'E-mail ou mot de passe incorrect.' });
    }
    // Compte verrouillé : on compare quand même le mot de passe (temps de
    // réponse comparable) mais on ne renvoie jamais 423 : la réponse est la
    // même erreur générique. Le verrouillage reste actif côté serveur et
    // journalisé ; un Administrateur peut toujours déverrouiller le compte.
    const locked = user.locked_until && user.locked_until > Date.now();
    const ok = bcrypt.compareSync(password, user.password_hash);
    if (locked || !ok) {
      if (locked) {
        logAuth(user.id, email, 'login', req.ip);
        logger.warn('login_failed', { ip: req.ip, userId: user.id, email, reason: 'compte verrouillé' });
      } else {
        const attempts = (user.failed_attempts || 0) + 1;
        const lockedUntil = attempts >= LOCKOUT_AFTER ? Date.now() + LOCKOUT_MS : null;
        db.run('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [attempts, lockedUntil, user.id]);
        logAuth(user.id, email, 'login', req.ip);
        logger.warn('login_failed', { ip: req.ip, userId: user.id, email, attempts });
        if (lockedUntil) logger.warn('account_locked', { ip: req.ip, userId: user.id, email });
      }
      return res.status(401).json({ error: 'E-mail ou mot de passe incorrect.' });
    }
    db.run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [user.id]);
    // Changement de mot de passe obligatoire à la première connexion :
    // pas de session tant que le mot de passe n'a pas été changé.
    if (user.must_change_password === 1) {
      return res.json({ mustChangePassword: true, email: user.email });
    }
    const session = createSession(user, req);
    db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [Date.now(), user.id]);
    logAuth(user.id, email, 'login', req.ip);
    logger.info('login_success', { userId: user.id, email });
    setSessionCookie(res, session);
    res.json({ user: publicUser(user) });
  }));

  // Premier changement de mot de passe (case cochée à la création du
  // compte) : l'utilisateur se connecte avec le mot de passe donné par
  // l'Admin, puis doit en choisir un nouveau avant d'accéder à l'application.
  app.post('/api/auth/first-change', loginLimiter, asyncHandler(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const currentPassword = req.body.currentPassword || '';
    const newPassword = req.body.newPassword || '';
    const user = db.get('SELECT * FROM users WHERE email = ?', [email]);
    if (!user || user.is_active !== 1 || !user.password_hash || !bcrypt.compareSync(currentPassword, user.password_hash)) {
      bcrypt.compareSync(currentPassword || 'x', FAKE_PASSWORD_HASH);
      return res.status(401).json({ error: 'Mot de passe actuel incorrect.' });
    }
    if (!validPassword(newPassword)) {
      return res.status(400).json({ error: 'Nouveau mot de passe invalide : 10 caractères minimum et 72 maximum, avec des lettres et des chiffres.' });
    }
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?',
      [bcrypt.hashSync(newPassword, 10), user.id]);
    revokeSessions(user.id);
    logAuth(user.id, user.email, 'password_change', req.ip);
    logger.info('password_changed', { userId: user.id, email: user.email });
    const session = createSession(user, req);
    db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [Date.now(), user.id]);
    setSessionCookie(res, session);
    res.json({ user: publicUser(db.get('SELECT * FROM users WHERE id = ?', [user.id])) });
  }));

  app.post('/api/auth/logout', auth, (req, res) => {
    db.run('DELETE FROM sessions WHERE id = ?', [req.session.id]);
    logger.info('logout', { userId: req.user.id, email: req.user.email });
    // La suppression doit porter les mêmes attributs que la pose du cookie
    // (secure, sameSite) : sinon le navigateur garde l'ancien cookie.
    res.clearCookie('labcare_session', { path: '/', httpOnly: true, sameSite: 'lax', secure: isProd });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

  app.post('/api/auth/forgot', authLimiter, asyncHandler(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const user = db.get('SELECT * FROM users WHERE email = ?', [email]);
    // Le message ne révèle jamais si l'adresse existe (PRD §8.4) :
    // la réponse est strictement identique que le compte existe ou non.
    // Le lien n'est jamais renvoyé ici, même en version de test.
    // En production, il part uniquement par e-mail ; en test, la
    // réinitialisation passe par l'Admin (POST /api/users/:id/reset-password).
    if (user && user.is_active === 1) {
      createJeton(user.id, 'reset', 60 * 60 * 1000);
      logAuth(user.id, email, 'reset_requested', req.ip);
      logger.info('password_reset_requested', { userId: user.id, email });
    }
    return res.json({ ok: true, message: 'Si cet e-mail existe, un lien de réinitialisation a été envoyé.' });
  }));

  app.post('/api/auth/reset', authLimiter, asyncHandler(async (req, res) => {
    const { token, password } = req.body;
    if (!validPassword(password)) {
      return res.status(400).json({ error: 'Mot de passe invalide : 10 caractères minimum et 72 maximum, avec des lettres et des chiffres.' });
    }
    const rec = db.get("SELECT * FROM jetons WHERE type = 'reset' AND jeton_hash = ? AND utilise = 0", [hashToken(String(token || ''))]);
    if (!rec || rec.expire_le < Date.now()) {
      return res.status(400).json({ error: 'Lien invalide ou expiré (1 heure, usage unique).' });
    }
    const user = db.get('SELECT * FROM users WHERE id = ?', [rec.user_id]);
    if (!user || user.is_active !== 1) {
      return res.status(400).json({ error: 'Lien invalide ou expiré (1 heure, usage unique).' });
    }
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked_until = NULL WHERE id = ?',
      [bcrypt.hashSync(password, 10), user.id]);
    db.run('UPDATE jetons SET utilise = 1 WHERE id = ?', [rec.id]);
    // Le mot de passe a changé : toutes les sessions existantes sont
    // révoquées (un jeton volé ne fonctionne plus).
    revokeSessions(user.id);
    logAuth(user.id, user.email, 'password_reset', req.ip);
    logger.info('password_reset', { userId: user.id, email: user.email });
    res.json({ ok: true, message: 'Mot de passe changé. Vous pouvez vous connecter.' });
  }));

  app.post('/api/auth/activate', authLimiter, asyncHandler(async (req, res) => {
    const { token, password } = req.body;
    if (!validPassword(password)) {
      return res.status(400).json({ error: 'Mot de passe invalide : 10 caractères minimum et 72 maximum, avec des lettres et des chiffres.' });
    }
    const rec = db.get("SELECT * FROM jetons WHERE type = 'activation' AND jeton_hash = ? AND utilise = 0", [hashToken(String(token || ''))]);
    if (!rec || rec.expire_le < Date.now()) {
      return res.status(400).json({ error: "Lien d'activation invalide ou expiré (48 heures). Demandez à un Administrateur de le renvoyer." });
    }
    const user = db.get('SELECT * FROM users WHERE id = ?', [rec.user_id]);
    if (!user || user.is_active !== 1) {
      return res.status(400).json({ error: "Lien d'activation invalide ou expiré (48 heures). Demandez à un Administrateur de le renvoyer." });
    }
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?',
      [bcrypt.hashSync(password, 10), user.id]);
    db.run('UPDATE jetons SET utilise = 1 WHERE id = ?', [rec.id]);
    logAuth(user.id, user.email, 'activated', req.ip);
    logger.info('account_activated', { userId: user.id, email: user.email });
    res.json({ ok: true, message: 'Compte activé. Vous pouvez vous connecter.' });
  }));

  app.post('/api/auth/change-password', auth, asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const user = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!user.password_hash || !bcrypt.compareSync(currentPassword || '', user.password_hash)) {
      return res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
    }
    if (!validPassword(newPassword)) {
      return res.status(400).json({ error: 'Nouveau mot de passe invalide : 10 caractères minimum et 72 maximum, avec des lettres et des chiffres.' });
    }
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [bcrypt.hashSync(newPassword, 10), user.id]);
    // Le mot de passe a changé : toutes les sessions existantes sont
    // révoquées — l'utilisateur se reconnecte avec son nouveau mot de passe.
    revokeSessions(user.id);
    logAuth(user.id, user.email, 'password_change', req.ip);
    logger.info('password_changed', { userId: user.id, email: user.email });
    res.json({ ok: true, message: 'Mot de passe changé.' });
  }));

  // --- Dossiers ---
  app.get('/api/dossiers', auth, (req, res) => {
    // Les dossiers en retard passent en « Bloqué — Résultat en retard »
    // dès qu'on consulte la liste (PRD §10).
    checkLateDossiers();
    const q = String(req.query.q || '').trim().toLowerCase();
    const typeFilter = String(req.query.type_client || '').trim();
    // Pagination : ?page= (défaut 1), ?limit= (défaut 10, maximum 50).
    let page = parseInt(req.query.page, 10);
    if (!Number.isFinite(page) || page < 1) page = 1;
    let limit = parseInt(req.query.limit, 10);
    if (!Number.isFinite(limit) || limit < 1) limit = 10;
    if (limit > 50) limit = 50;
    let rows = db.all('SELECT * FROM dossiers ORDER BY bloque DESC, date_rdv ASC, code ASC');
    if (['particulier', 'entreprise', 'campagne'].includes(typeFilter)) {
      rows = rows.filter((d) => d.type_client === typeFilter);
    }
    // La recherche s'applique AVANT la pagination.
    if (q) {
      rows = rows.filter((d) => [d.code, d.nom, d.nom_entreprise, d.nom_campagne, d.telephone].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
    }
    const total = rows.length;
    const totalPages = Math.ceil(total / limit);
    const start = (page - 1) * limit;
    const pageRows = rows.slice(start, start + limit);
    res.json({ dossiers: pageRows.map(dossierWithNames), total, page, limit, totalPages });
  });

  app.get('/api/dashboard', auth, (req, res) => {
    // Tableau de bord : Administrateur et Médecin résident seulement.
    if (!req.user.roles.some((r) => ['admin', 'resident'].includes(r))) {
      return res.status(403).json({ error: 'Seuls l’Administrateur et le Médecin résident peuvent voir le tableau de bord.' });
    }
    checkLateDossiers();
    const all = db.all('SELECT * FROM dossiers');
    const types = ['particulier', 'entreprise', 'campagne'];
    const typeLabels = { particulier: 'Particulier', entreprise: 'Entreprise', campagne: 'Campagne' };
    const count = (rows) => ({
      total: rows.length,
      enCours: rows.filter((d) => d.statut === 'en cours').length,
      termine: rows.filter((d) => d.statut === 'termine').length,
      bloque: rows.filter((d) => d.bloque).length,
    });
    const totals = count(all);
    const byType = {};
    for (const t of types) byType[t] = count(all.filter((d) => d.type_client === t));
    const byStep = {};
    for (const t of types) {
      byStep[t] = (JOURNEYS[t] || []).map((s) => ({
        n: s.n, label: s.label,
        count: all.filter((d) => d.type_client === t && d.statut === 'en cours' && d.etape_en_cours === s.n).length,
      }));
    }
    const byTypeDossier = {};
    for (const td of TYPE_DOSSIER) byTypeDossier[td] = all.filter((d) => d.type_dossier === td && d.statut === 'en cours').length;
    const dossierName = (d) => d.nom || d.nom_entreprise || d.nom_campagne || d.code;
    const blocked = all.filter((d) => d.bloque).map((d) => {
      const step = stepOf(d, d.etape_en_cours);
      const exc = d.exception ? EXCEPTIONS[d.exception] : null;
      return { id: d.id, code: d.code, type_client: d.type_client, type_label: typeLabels[d.type_client], nom: dossierName(d), etape_label: step ? step.label : '', exception_label: exc ? exc.label : '', motif: d.motif_blocage || '', updated_at: d.updated_at };
    }).sort((a, b) => b.updated_at - a.updated_at);
    const late = all.filter((d) => d.statut === 'en cours' && d.bloque && d.exception === 'resultat_retard').length;
    const now = Date.now();
    const in7days = now + 7 * 24 * 60 * 60 * 1000;
    const upcoming = all.filter((d) => d.statut === 'en cours' && !d.bloque && d.date_rdv && d.etape_en_cours <= 2)
      .map((d) => ({ ...d, _ts: new Date(d.date_rdv + 'T00:00:00').getTime() }))
      .filter((d) => Number.isFinite(d._ts) && d._ts >= now - 24 * 60 * 60 * 1000 && d._ts <= in7days)
      .sort((a, b) => a._ts - b._ts)
      .slice(0, 10)
      .map((d) => ({ id: d.id, code: d.code, type_client: d.type_client, type_label: typeLabels[d.type_client], nom: dossierName(d), date_rdv: d.date_rdv }));
    const recent = db.all('SELECT h.*, d.code, d.type_client, u.full_name AS auteur_nom FROM dossier_historique h LEFT JOIN dossiers d ON d.id = h.dossier_id LEFT JOIN users u ON u.id = h.auteur_id ORDER BY h.created_at DESC, h.id DESC LIMIT 10')
      .map((h) => {
        const exc = h.motif_exception ? EXCEPTIONS[h.motif_exception] : null;
        return { code: h.code, type_client: h.type_client, auteur: h.auteur_nom || 'Système', note: h.note || '', exception_label: exc ? exc.label : '', created_at: h.created_at };
      });
    const participants = {
      particulier: all.filter((d) => d.type_client === 'particulier').reduce((s, d) => s + (d.nombre_participants || 1), 0),
      entreprise: all.filter((d) => d.type_client === 'entreprise').reduce((s, d) => s + (d.effectif_prevu || 0), 0),
      campagne: all.filter((d) => d.type_client === 'campagne').reduce((s, d) => s + (d.nombre_participants || 0), 0),
    };
    participants.total = participants.particulier + participants.entreprise + participants.campagne;
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
    const createdThisWeek = all.filter((d) => d.created_at >= weekAgo).length;
    const finishedThisWeek = all.filter((d) => d.statut === 'termine' && d.updated_at >= weekAgo).length;
    // Dossiers créés par jour, 7 derniers jours, du plus ancien au plus
    // récent (pour la courbe du tableau de bord). created_at est un
    // nombre (millisecondes depuis 1970) ; les jours sont découpés en UTC
    // (Abidjan est à GMT, comme le serveur).
    const DAY = 24 * 60 * 60 * 1000;
    const dayStart = (ts) => { const d = new Date(ts); d.setUTCHours(0, 0, 0, 0); return d.getTime(); };
    const todayStart = dayStart(now);
    const createdByDay = [];
    for (let i = 6; i >= 0; i--) {
      const start = todayStart - i * DAY;
      const count = all.filter((d) => {
        const c = Number(d.created_at);
        return Number.isFinite(c) && c >= start && c < start + DAY;
      }).length;
      createdByDay.push({
        date: new Date(start).toISOString().slice(0, 10),
        label: new Date(start).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }).replace('.', ''),
        count,
      });
    }
    // Part des dossiers dans leur délai (pas en retard).
    const onTimePct = totals.total ? Math.round(((totals.total - late) / totals.total) * 100) : 100;
    res.json({ totals, byType, byStep, byTypeDossier, blocked, late, upcoming, recent, participants, createdThisWeek, finishedThisWeek, createdByDay, onTimePct });
  });

  app.get('/api/dossiers/:id', auth, (req, res) => {
    checkLateDossiers();
    const d = db.get('SELECT * FROM dossiers WHERE id = ?', [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Dossier introuvable.' });
    const history = db.all('SELECT * FROM dossier_historique WHERE dossier_id = ? ORDER BY created_at ASC, id ASC', [d.id]);
    // Noms des auteurs de l'historique (le nom reste même si le compte
    // est désactivé, puisque la table garde l'identifiant).
    const historyWithNames = history.map((h) => {
      const auteur = h.auteur_id ? db.get('SELECT full_name FROM users WHERE id = ?', [h.auteur_id]) : null;
      const exc = h.motif_exception ? EXCEPTIONS[h.motif_exception] : null;
      return { ...h, auteur_nom: auteur ? auteur.full_name : null, exception_label: exc ? exc.label : (h.motif_exception || '') };
    });
    const { canAdvance, canSignalException, canResume, canReprogram, canClose, canEdit } = permissionsFor(d, req.user);
    // Exceptions proposées : seulement celles qui ont un sens à cette étape.
    const exceptions = canSignalException ? exceptionsFor(d) : [];
    // Étape suivante proposée (une seule, dans l'ordre du parcours et
    // selon le type du dossier) : affichée dans la fenêtre de changement
    // de statut. null = dernière étape (le parcours se termine).
    const nextN = nextStep(d);
    const nextDef = nextN ? stepOf(d, nextN) : null;
    const next = nextDef ? { n: nextDef.n, label: nextDef.label, role_label: ROLES[nextDef.role] } : null;
    res.json({ dossier: dossierWithNames(d), history: historyWithNames, next, exceptions, permissions: { canAdvance, canSignalException, canResume, canReprogram, canClose, canEdit } });
  });

  app.post('/api/dossiers', auth, requireRole('secretariat'), asyncHandler(async (req, res) => {
    const b = req.body;
    const lenErrDossier = textLengthError(b);
    if (lenErrDossier) return res.status(400).json({ error: lenErrDossier });
    if (!['particulier', 'entreprise', 'campagne'].includes(b.type_client)) {
      return res.status(400).json({ error: 'Type de client invalide.' });
    }
    // Date du RDV : obligatoire sauf pour une campagne (une seule date :
    // les dates de la campagne).
    if (b.type_client !== 'campagne') {
      if (!b.date_rdv) return res.status(400).json({ error: 'La date du RDV est obligatoire.' });
      if (!isValidDate(b.date_rdv)) return res.status(400).json({ error: 'Date de RDV invalide (format attendu : AAAA-MM-JJ).' });
    } else if (b.date_rdv && !isValidDate(b.date_rdv)) {
      return res.status(400).json({ error: 'Date de RDV invalide (format attendu : AAAA-MM-JJ).' });
    }
    // Nombre de participants : obligatoire (au moins 1) pour un particulier
    // et une campagne ; une entreprise n'en a pas (seul l'effectif prévu compte).
    let nb = null;
    if (b.type_client !== 'entreprise') {
      nb = Number(b.nombre_participants);
      if (!Number.isInteger(nb) || nb < 1) return res.status(400).json({ error: 'Le nombre de participants est obligatoire (au moins 1).' });
    }
    if (b.type_client === 'particulier' || b.type_client === 'entreprise') {
      if (!TYPE_DOSSIER.includes(b.type_dossier)) return res.status(400).json({ error: 'Type de dossier invalide (Avec prélèvement, Sans prélèvement ou Les deux).' });
    }
    // Formule et intervenant assigné : ignorés — le formulaire ne les
    // envoie plus (notes d'Hervé, 21 nov. 2026). Les dossiers existants
    // gardent leurs valeurs enregistrées.
    if (b.type_client === 'particulier') {
      if (!b.nom) return res.status(400).json({ error: 'Le nom du client est obligatoire.' });
      if (!b.telephone) return res.status(400).json({ error: 'Le numéro de téléphone est obligatoire.' });
      if (!b.adresse_domicile) return res.status(400).json({ error: "L'adresse du domicile est obligatoire." });
      if (b.lieu !== undefined && b.lieu !== null && !['À domicile', 'Chez Labcare'].includes(b.lieu)) {
        return res.status(400).json({ error: "Lieu d'intervention invalide (À domicile ou Chez Labcare)." });
      }
    }
    if (b.type_client === 'entreprise') {
      if (!b.nom_entreprise) return res.status(400).json({ error: "Le nom de l'entreprise est obligatoire." });
      if (!b.point_focal_nom) return res.status(400).json({ error: 'Le nom du point focal est obligatoire.' });
      if (!b.point_focal_contact) return res.status(400).json({ error: 'Le contact du point focal est obligatoire.' });
      const eff = Number(b.effectif_prevu);
      if (!Number.isInteger(eff) || eff < 0) return res.status(400).json({ error: 'Effectif prévu invalide : un nombre entier positif ou nul.' });
    }
    if (b.type_client === 'campagne') {
      if (!b.nom_campagne) return res.status(400).json({ error: 'Le nom de la campagne est obligatoire.' });
      if (!b.dates_campagne) return res.status(400).json({ error: 'Les dates de la campagne sont obligatoires.' });
      if (!b.lieu_campagne) return res.status(400).json({ error: 'Le lieu de la campagne est obligatoire.' });
      if (b.type_organisation !== undefined && b.type_organisation !== null && b.type_organisation !== '' && !TYPE_ORGANISATION.includes(b.type_organisation)) {
        return res.status(400).json({ error: "Type d'organisation invalide (ONG, ASSOCIATION, EGLISE, COMMUNAUTE ou MOSQUÉE)." });
      }
    }
    const maxRow = db.get("SELECT MAX(CAST(substr(code, 9) AS INTEGER)) AS m FROM dossiers WHERE code LIKE 'LC-%'");
    const num = (maxRow && maxRow.m ? maxRow.m : 0) + 1;
    // Le code porte l'année courante, pas une année figée.
    const code = `LC-${new Date().getFullYear()}-${String(num).padStart(4, '0')}`;
    // Pas d'intervenant assigné à la création : le processus est
    // automatique et fondé sur les rôles, pas sur une personne.
    const now = Date.now();
    const r = db.run(
      `INSERT INTO dossiers (code, type_client, type_dossier, formule, etape_en_cours, statut,
        intervenant_id, date_rdv, nombre_participants, examen_long,
        nom, telephone, contact, adresse_domicile, lieu,
        nom_entreprise, point_focal_nom, point_focal_contact, fonction_point_focal, effectif_prevu, formule_entreprise,
        nom_campagne, dates_campagne, lieu_campagne, theme, nom_organisation, type_organisation, created_at, updated_at)
       VALUES (?,?,?,?,1,'en cours',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [code, b.type_client, b.type_dossier || null, null,
        null, b.date_rdv || null, nb, b.examen_long ? 1 : 0,
        b.nom || null, b.telephone || null, b.contact || null, b.adresse_domicile || null,
        b.type_client === 'particulier' ? (b.lieu || 'À domicile') : null,
        b.nom_entreprise || null, b.point_focal_nom || null, b.point_focal_contact || null, b.fonction_point_focal || null,
        b.effectif_prevu ? Number(b.effectif_prevu) : null, null,
        b.nom_campagne || null, b.dates_campagne || null, b.lieu_campagne || null, b.theme || null,
        b.nom_organisation || null, b.type_organisation || null,
        now, now]
    );
    addHistory(r.id, req.user, null, 1, 'Dossier créé.');
    logger.info('dossier_created', { userId: req.user.id, email: req.user.email, dossierCode: code });
    res.status(201).json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [r.id])) });
  }));

  app.post('/api/dossiers/:id/advance', auth, asyncHandler(async (req, res) => {
    const d = db.get('SELECT * FROM dossiers WHERE id = ?', [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Dossier introuvable.' });
    if (d.statut !== 'en cours') return res.status(400).json({ error: 'Ce dossier est terminé.' });
    const late = !!d.bloque && d.exception === 'resultat_retard';
    // Bloqué par une exception : il faut d'abord reprendre (ou clôturer).
    // En retard : le rôle de l'étape peut valider, c'est ce qui débloque.
    if (d.bloque && !late) return res.status(400).json({ error: 'Ce dossier est bloqué. Reprenez-le ou clôturez-le d’abord.' });
    const step = stepOf(d, d.etape_en_cours);
    if (!step || !req.user.roles.includes(step.role)) {
      return res.status(403).json({ error: `Seul le rôle « ${ROLES[step ? step.role : 'secretariat']} » peut valider l'étape « ${step ? step.label : ''} ».` });
    }
    if (late) {
      db.run('UPDATE dossiers SET bloque = 0, exception = NULL, motif_blocage = NULL WHERE id = ?', [d.id]);
      d.bloque = 0; d.exception = null;
    }
    const lenErrAdv = textLengthError(req.body || {});
    if (lenErrAdv) return res.status(400).json({ error: lenErrAdv });
    const note = req.body && typeof req.body.note === 'string' ? req.body.note.trim() : '';
    const next = nextStep(d);
    const now = Date.now();
    if (next === null) {
      // Dernière étape validée : le parcours est terminé, le dossier est clos.
      db.run("UPDATE dossiers SET statut = 'termine', updated_at = ? WHERE id = ?", [now, d.id]);
      addHistory(d.id, req.user, d.etape_en_cours, d.etape_en_cours, 'Parcours terminé : résultats délivrés.');
      logger.info('dossier_closed', { userId: req.user.id, email: req.user.email, dossierCode: d.code, fromStep: d.etape_en_cours });
      return res.json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [d.id])) });
    }
    const nextStepDef = stepOf(d, next);
    // Fin des interventions (étape 3 validée) : c'est le point de départ
    // du délai de disponibilité du résultat (PRD §10).
    let finInterventions = d.fin_interventions;
    let dateLimite = d.date_limite_resultat;
    if (d.etape_en_cours === 3) {
      finInterventions = now;
      const delay = delaiResultatMs(d);
      if (delay !== null) dateLimite = now + delay;
    }
    db.run('UPDATE dossiers SET etape_en_cours = ?, fin_interventions = ?, date_limite_resultat = ?, updated_at = ? WHERE id = ?',
      [next, finInterventions, dateLimite, now, d.id]);
    addHistory(d.id, req.user, d.etape_en_cours, next, (note || `Passage à « ${nextStepDef.label} ».`) + (late ? ' (étape validée après le délai)' : ''));
    logger.info('dossier_advanced', { userId: req.user.id, email: req.user.email, dossierCode: d.code, fromStep: d.etape_en_cours, toStep: next });
    notifyRoles([nextStepDef.role], d.id, `${d.code} est passé à « ${nextStepDef.label} » — c'est à vous.`);
    // Le résultat devient disponible à l'étape 6 (compilation des
    // résultats pour une entreprise, remise pour un particulier) : on
    // prévient l'autre partie (PRD §10).
    if (next === 6 && d.type_client === 'particulier') {
      notifyRoles(['secretariat'], d.id, `Le résultat est disponible pour ${d.code} (sans le résultat lui-même).`);
    }
    if (next === 6 && d.type_client === 'entreprise') {
      notifyRoles(['resident'], d.id, `Le résultat est disponible pour ${d.code} (sans le résultat lui-même).`);
    }
    res.json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [d.id])) });
  }));

  app.post('/api/dossiers/:id/exception', auth, asyncHandler(async (req, res) => {
    const d = db.get('SELECT * FROM dossiers WHERE id = ?', [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Dossier introuvable.' });
    if (d.statut !== 'en cours') return res.status(400).json({ error: 'Ce dossier est terminé.' });
    if (d.bloque) return res.status(400).json({ error: 'Une exception est déjà signalée sur ce dossier.' });
    // Seul le rôle de l'étape en cours peut signaler une exception (même
    // règle que l'avancement) : un intervenant ne bloque pas un dossier
    // qui n'est pas à son étape.
    const step = stepOf(d, d.etape_en_cours);
    if (!step || !req.user.roles.includes(step.role)) {
      return res.status(403).json({ error: `Seul le rôle « ${ROLES[step ? step.role : 'secretariat']} » peut signaler une exception à l'étape « ${step ? step.label : ''} ».` });
    }
    const type = req.body.type;
    const exc = EXCEPTIONS[type];
    if (!exc) return res.status(400).json({ error: 'Exception inconnue.' });
    // L'exception doit s'appliquer au type de client du dossier
    // (ex. : « RDV annulé par l'entreprise » n'existe pas pour un
    // particulier) ; « Résultat en retard » ne se signale pas à la main.
    if (!exc.types.includes(d.type_client)) return res.status(400).json({ error: 'Cette exception ne s’applique pas à ce type de dossier.' });
    // … et à l'étape en cours (ex. : pas de « Prélèvement impossible » à
    // la compilation des résultats).
    if (!exceptionsFor(d).some((e) => e.key === type)) {
      return res.status(400).json({ error: `L'exception « ${exc.label} » ne s'applique pas à l'étape « ${step.label} ».` });
    }
    const lenErrExc = textLengthError(req.body);
    if (lenErrExc) return res.status(400).json({ error: lenErrExc });
    const motif = String(req.body.motif || '').trim();
    if (!motif) return res.status(400).json({ error: 'Le motif est obligatoire.' });
    const now = Date.now();
    if (exc.closes) {
      db.run("UPDATE dossiers SET statut = 'termine', exception = ?, motif_blocage = ?, updated_at = ? WHERE id = ?",
        [type, motif, now, d.id]);
      addHistory(d.id, req.user, d.etape_en_cours, d.etape_en_cours, `Dossier terminé : ${exc.label}.`, type);
      logger.warn('dossier_exception', { userId: req.user.id, email: req.user.email, dossierCode: d.code, exception: type });
      logger.info('dossier_closed', { userId: req.user.id, email: req.user.email, dossierCode: d.code, fromStep: d.etape_en_cours, reason: 'exception' });
      notifyRoles(exc.notify, d.id, `${d.code} : ${exc.label} — dossier terminé.`);
    } else {
      db.run('UPDATE dossiers SET exception = ?, motif_blocage = ?, bloque = 1, updated_at = ? WHERE id = ?',
        [type, motif, now, d.id]);
      addHistory(d.id, req.user, d.etape_en_cours, d.etape_en_cours, motif, type);
      logger.warn('dossier_exception', { userId: req.user.id, email: req.user.email, dossierCode: d.code, exception: type });
      notifyRoles(exc.notify, d.id, exc.reprogram
        ? `${d.code} : ${exc.label} — examen non fait, nouveau RDV à reprogrammer.`
        : `${d.code} : ${exc.label} — dossier bloqué, action requise.`);
    }
    res.json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [d.id])) });
  }));

  // Reprogrammer le RDV (règle de Labcare, 27 nov. 2026) : l'équipe
  // d'intervention n'a pas pu faire l'examen (patient absent, prélèvement
  // impossible) ou l'échantillon est à refaire. L'équipe rentre à la base
  // ou le patient repart de chez Labcare ; la Secrétaire fixe un nouveau
  // RDV et le parcours repart à l'étape 1 « RDV pris » (le nouveau RDV
  // est pris ; il reste à le confirmer avec le patient). Le délai de
  // résultat repart de zéro : il sera recalculé à la fin de l'intervention.
  app.post('/api/dossiers/:id/reprogram', auth, asyncHandler(async (req, res) => {
    const d = db.get('SELECT * FROM dossiers WHERE id = ?', [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Dossier introuvable.' });
    const exc = d.exception ? EXCEPTIONS[d.exception] : null;
    if (d.statut !== 'en cours' || !d.bloque || !exc || !exc.reprogram) {
      return res.status(400).json({ error: 'Ce dossier n’attend pas de nouveau rendez-vous.' });
    }
    if (!permissionsFor(d, req.user).canReprogram) {
      return res.status(403).json({ error: 'Seul le Secrétariat / Accueil peut reprogrammer un rendez-vous.' });
    }
    const b = req.body || {};
    const lenErr = textLengthError(b);
    if (lenErr) return res.status(400).json({ error: lenErr });
    const newDate = String(b.date_rdv || '').trim();
    if (!newDate) return res.status(400).json({ error: 'La nouvelle date du rendez-vous est obligatoire.' });
    if (!isValidDate(newDate)) return res.status(400).json({ error: 'Date de RDV invalide (format attendu : AAAA-MM-JJ).' });
    const today = new Date().toISOString().slice(0, 10);
    if (newDate < today) return res.status(400).json({ error: 'La nouvelle date ne peut pas être dans le passé.' });
    let lieu = d.lieu;
    if (d.type_client === 'particulier' && b.lieu !== undefined && b.lieu !== null && b.lieu !== '') {
      if (!['À domicile', 'Chez Labcare'].includes(b.lieu)) return res.status(400).json({ error: "Lieu d'intervention invalide (À domicile ou Chez Labcare)." });
      lieu = b.lieu;
    }
    const note = typeof b.note === 'string' ? b.note.trim() : '';
    const backTo = 1;
    const backStep = stepOf(d, backTo);
    const fmt = (s) => (s ? s.split('-').reverse().join('/') : '—');
    const now = Date.now();
    db.run(`UPDATE dossiers SET etape_en_cours = ?, bloque = 0, exception = NULL, motif_blocage = NULL,
      date_rdv = ?, lieu = ?, fin_interventions = NULL, date_limite_resultat = NULL, updated_at = ? WHERE id = ?`,
      [backTo, newDate, lieu, now, d.id]);
    const changes = [`RDV reprogrammé au ${fmt(newDate)} (avant : ${fmt(d.date_rdv)})`];
    if (lieu !== d.lieu) changes.push(`lieu : ${d.lieu || '—'} → ${lieu}`);
    addHistory(d.id, req.user, d.etape_en_cours, backTo,
      `${changes.join(' ; ')} après : ${exc.label}. Retour à « ${backStep ? backStep.label : ''} ».` + (note ? ` ${note}` : ''));
    logger.info('dossier_reprogrammed', { userId: req.user.id, email: req.user.email, dossierCode: d.code, fromStep: d.etape_en_cours, exception: d.exception });
    // Le dossier repart à l'étape 1 (Secrétariat) : le nouveau RDV sera
    // confirmé à l'étape 2 ; l'équipe d'intervention est prévenue de la
    // nouvelle date pour son planning.
    notifyRoles(['secretariat'], d.id, `${d.code} : nouveau RDV le ${fmt(newDate)} — à confirmer avec le ${d.type_client === 'entreprise' ? 'point focal' : 'patient'}.`);
    notifyRoles(['intervention'], d.id, `${d.code} : intervention reprogrammée au ${fmt(newDate)}${lieu ? ' (' + lieu + ')' : ''}.`);
    res.json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [d.id])) });
  }));

  app.post('/api/dossiers/:id/resume', auth, asyncHandler(async (req, res) => {
    const d = db.get('SELECT * FROM dossiers WHERE id = ?', [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Dossier introuvable.' });
    if (!d.bloque || !d.exception) return res.status(400).json({ error: 'Ce dossier n’est pas bloqué.' });
    const exc = EXCEPTIONS[d.exception];
    if (d.exception === 'resultat_retard') {
      return res.status(400).json({ error: 'Un résultat en retard ne se reprend pas : le rôle de l’étape en cours valide son étape, ce qui débloque le dossier.' });
    }
    if (!exc || exc.closes) return res.status(400).json({ error: 'Cette exception ne permet pas de reprise (dossier terminé).' });
    if (exc.reprogram) {
      return res.status(400).json({ error: 'L’examen n’a pas pu se faire : le Secrétariat / Accueil doit reprogrammer un nouveau rendez-vous (bouton « Reprogrammer le RDV »).' });
    }
    if (!permissionsFor(d, req.user).canResume) {
      return res.status(403).json({ error: `Seul le rôle « ${actionRoles(d).map((r) => ROLES[r]).join(' » ou « ')} » peut reprendre ce dossier.` });
    }
    // Reprise à l'étape où le dossier était bloqué (la suite à donner pour
    // chaque exception reste une proposition à valider, PRD §16 point 5).
    db.run('UPDATE dossiers SET exception = NULL, motif_blocage = NULL, bloque = 0, updated_at = ? WHERE id = ?', [Date.now(), d.id]);
    const step = stepOf(d, d.etape_en_cours);
    addHistory(d.id, req.user, d.etape_en_cours, d.etape_en_cours, `Reprise du parcours à « ${step ? step.label : ''} » après : ${exc.label}.`);
    logger.info('dossier_resumed', { userId: req.user.id, email: req.user.email, dossierCode: d.code, fromStep: d.etape_en_cours, exception: d.exception });
    if (step) notifyRoles([step.role], d.id, `${d.code} a repris à « ${step.label} » — c'est à vous.`);
    res.json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [d.id])) });
  }));

  app.post('/api/dossiers/:id/close', auth, asyncHandler(async (req, res) => {
    const d = db.get('SELECT * FROM dossiers WHERE id = ?', [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Dossier introuvable.' });
    if (d.statut !== 'en cours' || !d.bloque) return res.status(400).json({ error: 'Seul un dossier bloqué peut être clôturé ici.' });
    if (d.exception === 'resultat_retard') {
      return res.status(400).json({ error: 'Un dossier en retard ne se clôture pas : il doit être validé à son étape pour continuer son parcours.' });
    }
    if (!req.user.roles.includes('secretariat')) {
      return res.status(403).json({ error: 'Seul le Secrétariat / Accueil peut clôturer un dossier bloqué (l’Administrateur consulte seulement).' });
    }
    const lenErrClose = textLengthError(req.body || {});
    if (lenErrClose) return res.status(400).json({ error: lenErrClose });
    const reason = String((req.body && req.body.reason) || '').trim() || 'Clôturé depuis un dossier bloqué.';
    db.run("UPDATE dossiers SET statut = 'termine', bloque = 0, updated_at = ? WHERE id = ?", [Date.now(), d.id]);
    addHistory(d.id, req.user, d.etape_en_cours, d.etape_en_cours, reason, d.exception);
    logger.info('dossier_closed_blocked', { userId: req.user.id, email: req.user.email, dossierCode: d.code, exception: d.exception });
    // Notification à chaque changement de statut : la clôture d'un dossier
    // bloqué alerte le Secrétariat / Accueil, comme l'annulation.
    notifyRoles(['secretariat'], d.id, `${d.code} : dossier bloqué clôturé — ${reason}`);
    res.json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [d.id])) });
  }));

  app.patch('/api/dossiers/:id', auth, asyncHandler(async (req, res) => {
    const d = db.get('SELECT * FROM dossiers WHERE id = ?', [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Dossier introuvable.' });
    // Un dossier terminé ne peut plus être modifié.
    if (d.statut !== 'en cours') return res.status(400).json({ error: 'Ce dossier est terminé, il ne peut plus être modifié.' });
    if (!req.user.roles.includes('secretariat')) {
      return res.status(403).json({ error: 'Seul le Secrétariat / Accueil peut modifier un dossier (l’Administrateur consulte seulement).' });
    }
    const b = req.body;
    const lenErrDossierPatch = textLengthError(b);
    if (lenErrDossierPatch) return res.status(400).json({ error: lenErrDossierPatch });
    // Toute valeur non scalaire (objet, tableau) est rejetée : elle
    // provoquerait sinon une erreur 500 côté base.
    for (const [k, v] of Object.entries(b)) {
      if (v !== null && typeof v === 'object') {
        return res.status(400).json({ error: `Le champ « ${k} » doit être une valeur simple (texte ou nombre).` });
      }
    }
    const fields = {};
    const changes = [];
    const labels = {
      date_rdv: 'Date RDV', nom: 'Nom du client', telephone: 'Téléphone', contact: 'Contact',
      adresse_domicile: 'Adresse du domicile', lieu: "Lieu d'intervention", nom_entreprise: "Nom de l'entreprise",
      point_focal_nom: 'Nom du point focal', point_focal_contact: 'Contact du point focal',
      fonction_point_focal: 'Fonction du point focal', examen_long: 'Examen long',
      effectif_prevu: 'Effectif prévu', type_dossier: 'Type de dossier',
      nombre_participants: 'Nombre de participants', nom_campagne: 'Nom de la campagne',
      dates_campagne: 'Dates de la campagne', lieu_campagne: 'Lieu de la campagne',
      nom_organisation: "Nom de l'organisation",
      type_organisation: "Type d'organisation",
    };
    const fmtVal = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
    // Formule, formule_entreprise et intervenant_id envoyés sont ignorés
    // (le formulaire ne les envoie plus) : ils ne figurent pas dans les
    // champs modifiables ci-dessous.
    for (const k of ['date_rdv', 'nom', 'telephone', 'contact', 'adresse_domicile', 'lieu', 'nom_entreprise', 'point_focal_nom', 'point_focal_contact', 'fonction_point_focal', 'examen_long', 'type_dossier', 'nom_campagne', 'dates_campagne', 'lieu_campagne', 'nom_organisation', 'type_organisation']) {
      if (b[k] !== undefined) {
        const v = b[k] === '' ? null : b[k];
        if (k === 'date_rdv' && v !== null && !isValidDate(v)) {
          return res.status(400).json({ error: 'Date de RDV invalide (format attendu : AAAA-MM-JJ).' });
        }
        if (k === 'lieu' && v !== null && !['À domicile', 'Chez Labcare'].includes(v)) {
          return res.status(400).json({ error: "Lieu d'intervention invalide (À domicile ou Chez Labcare)." });
        }
        if (k === 'type_dossier' && v !== null && !TYPE_DOSSIER.includes(v)) {
          return res.status(400).json({ error: 'Type de dossier invalide (Avec prélèvement, Sans prélèvement ou Les deux).' });
        }
        // Le type de dossier choisit le parcours (étape 4 ou 5) : on ne
        // peut plus le changer une fois le dossier passé à l'étape 4 ou 5,
        // sinon l'étape en cours disparaîtrait du parcours.
        if (k === 'type_dossier' && v !== null && v !== d.type_dossier && d.etape_en_cours > 3) {
          return res.status(400).json({ error: 'Le type de dossier ne peut plus être modifié une fois le dossier passé à l’étape 4 ou 5 — le parcours est déjà engagé.' });
        }
        if (k === 'type_organisation' && v !== null && !TYPE_ORGANISATION.includes(v)) {
          return res.status(400).json({ error: "Type d'organisation invalide (ONG, ASSOCIATION, EGLISE, COMMUNAUTE ou MOSQUÉE)." });
        }
        // « Examen long » est une case à cocher : on stocke 0 ou 1, et
        // l'historique écrit « Oui » ou « Non ».
        if (k === 'examen_long') {
          const nv = v ? 1 : 0;
          fields[k] = nv;
          if ((d[k] ? 1 : 0) !== nv) changes.push(`Examen long : ${d[k] ? 'Oui' : 'Non'} → ${nv ? 'Oui' : 'Non'}`);
        } else {
          fields[k] = v;
          if (String(d[k] ?? '') !== String(v ?? '')) changes.push(`${labels[k]} : ${fmtVal(d[k])} → ${fmtVal(v)}`);
        }
      }
    }
    for (const k of ['effectif_prevu', 'nombre_participants']) {
      if (b[k] !== undefined) {
        if (b[k] === '' || b[k] === null) {
          // Une entreprise n'a pas de nombre de participants (seul
          // l'effectif prévu compte) : il peut être vide.
          if (k === 'nombre_participants' && d.type_client !== 'entreprise') return res.status(400).json({ error: 'Le nombre de participants est obligatoire (au moins 1).' });
          fields[k] = null;
          if (d[k] !== null) changes.push(`${labels[k]} : ${d[k]} → —`);
        } else {
          const n = Number(b[k]);
          if (!Number.isInteger(n) || n < 0 || (k === 'nombre_participants' && n < 1)) {
            return res.status(400).json({ error: `${labels[k]} invalide : un nombre entier positif.` });
          }
          fields[k] = n;
          if (d[k] !== n) changes.push(`${labels[k]} : ${fmtVal(d[k])} → ${n}`);
        }
      }
    }
    // C1 (correction 29 nov. 2026, test C1) : une modification ne doit
    // jamais effacer un champ obligatoire. Avant, un champ vide devenait
    // null sans erreur — une entreprise de 60 personnes perdait son
    // effectif et son délai tombait de 14 jours à 48 h. On vérifie donc
    // le dossier complet après fusion (valeurs existantes + modifications),
    // avec les mêmes règles qu'à la création (PRD §7).
    const merged = { ...d, ...fields };
    const isEmptyText = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
    const requiredText = {
      particulier: ['nom', 'telephone', 'adresse_domicile'],
      entreprise: ['nom_entreprise', 'point_focal_nom', 'point_focal_contact'],
      campagne: ['nom_campagne', 'dates_campagne', 'lieu_campagne'],
    }[d.type_client] || [];
    for (const k of requiredText) {
      if (isEmptyText(merged[k])) {
        return res.status(400).json({ error: `Le champ « ${labels[k]} » est obligatoire — remplissez-le, il ne peut pas rester vide.` });
      }
    }
    // Type de dossier (revue C1, point 1) : obligatoire pour un
    // Particulier et une Entreprise, il choisit le parcours. Une valeur
    // vide ne doit pas effacer le type, ni contourner le verrou après
    // l'étape 3 (le contrôle ci-dessus sautait quand la valeur était null).
    // Une campagne n'a pas de type de dossier.
    if ((d.type_client === 'particulier' || d.type_client === 'entreprise') && isEmptyText(merged.type_dossier)) {
      return res.status(400).json({ error: 'Le champ « Type de dossier » est obligatoire — remplissez-le, il ne peut pas rester vide.' });
    }
    // Lieu d'intervention (revue C1, point 4) : obligatoire pour un
    // Particulier (À domicile ou Chez Labcare). À la création il vaut
    // « À domicile » par défaut, il ne doit donc jamais devenir vide.
    if (d.type_client === 'particulier' && isEmptyText(merged.lieu)) {
      return res.status(400).json({ error: 'Le champ « Lieu d\'intervention » est obligatoire — remplissez-le, il ne peut pas rester vide.' });
    }
    // Date du RDV : obligatoire sauf pour une campagne (qui n'a que les
    // dates de la campagne).
    if (d.type_client !== 'campagne' && (!merged.date_rdv || !isValidDate(merged.date_rdv))) {
      return res.status(400).json({ error: 'La date du RDV est obligatoire — remplissez-la, elle ne peut pas rester vide.' });
    }
    // Effectif prévu : obligatoire pour une entreprise, entier positif ou nul.
    if (d.type_client === 'entreprise' && (merged.effectif_prevu === null || merged.effectif_prevu === undefined || !Number.isInteger(merged.effectif_prevu) || merged.effectif_prevu < 0)) {
      return res.status(400).json({ error: 'Effectif prévu obligatoire : un nombre entier positif ou nul.' });
    }
    // Nombre de participants : obligatoire (au moins 1) pour un
    // particulier et une campagne ; une entreprise n'en a pas.
    if (d.type_client !== 'entreprise' && (merged.nombre_participants === null || merged.nombre_participants === undefined || !Number.isInteger(merged.nombre_participants) || merged.nombre_participants < 1)) {
      return res.status(400).json({ error: 'Le nombre de participants est obligatoire (au moins 1).' });
    }
    const keys = Object.keys(fields);
    if (keys.length) {
      db.run(`UPDATE dossiers SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...keys.map((k) => fields[k]), Date.now(), d.id]);
      // Si la case « Examen long » change alors que le délai est déjà
      // fixé (dossier passé à l'étape 4 ou 5), on recalcule le délai à
      // partir de la fin des interventions.
      if (fields.examen_long !== undefined && d.fin_interventions && d.date_limite_resultat) {
        const newDelay = delaiResultatMs({ ...d, examen_long: fields.examen_long });
        if (newDelay !== null) {
          db.run('UPDATE dossiers SET date_limite_resultat = ? WHERE id = ?', [d.fin_interventions + newDelay, d.id]);
        }
      }
      // L'historique garde l'ancienne et la nouvelle valeur de chaque champ
      // modifié : « Effectif prévu : 12 → 15 ».
      addHistory(d.id, req.user, d.etape_en_cours, d.etape_en_cours, changes.length ? changes.join(' ; ') : 'Informations du dossier modifiées.');
      logger.info('dossier_updated', { userId: req.user.id, email: req.user.email, dossierCode: d.code });
    }
    res.json({ dossier: dossierWithNames(db.get('SELECT * FROM dossiers WHERE id = ?', [d.id])) });
  }));

  // --- Notifications ---
  app.get('/api/notifications', auth, (req, res) => {
    const list = db.all('SELECT * FROM notifications WHERE destinataire_id = ? ORDER BY created_at DESC, id DESC LIMIT 50', [req.user.id]);
    const unread = db.get('SELECT COUNT(*) AS c FROM notifications WHERE destinataire_id = ? AND lue = 0', [req.user.id]).c;
    res.json({ notifications: list, unread });
  });
  app.post('/api/notifications/read-all', auth, (req, res) => {
    db.run('UPDATE notifications SET lue = 1 WHERE destinataire_id = ?', [req.user.id]);
    res.json({ ok: true });
  });

  // --- Administration (Utilisateurs) ---
  // Liste minimale des collègues actifs, pour choisir l'intervenant à
  // assigner à un dossier (création ou modification). Tous les
  // intervenants voient déjà tous les dossiers : seuls l'identifiant, le
  // nom complet et les rôles sont exposés ici (ni e-mail, ni autre donnée).
  app.get('/api/users/assignable', auth, (req, res) => {
    const users = db.all('SELECT id, full_name, roles FROM users WHERE is_active = 1 ORDER BY full_name ASC')
      .map((u) => ({ id: u.id, full_name: u.full_name, roles: JSON.parse(u.roles || '[]') }));
    res.json({ users });
  });

  app.get('/api/users', auth, requireRole('admin'), (req, res) => {
    const users = db.all('SELECT * FROM users ORDER BY full_name ASC').map((u) => ({
      ...publicUser(u),
      locked: !!(u.locked_until && u.locked_until > Date.now()),
      hasPassword: !!u.password_hash,
    }));
    res.json({ users });
  });

  // Création d'un compte par l'Admin, fidèle à la maquette d'Hervé
  // (PRD §8.1, document 04 §8) : nom d'utilisateur, nom complet, adresse
  // e-mail, mot de passe, rôles à cocher, statut « Compte actif », case
  // « L'utilisateur devra changer son mot de passe ». SANS téléphone,
  // SANS confirmation du mot de passe. Le rôle Administrateur n'est pas
  // proposable : il n'y a qu'un seul Administrateur.
  app.post('/api/users', auth, requireRole('admin'), asyncHandler(async (req, res) => {
    const { username, full_name, fonction, email, password, roles, is_active, must_change_password } = req.body;
    if (!username || !String(username).trim()) return res.status(400).json({ error: "Le nom d'utilisateur est obligatoire." });
    if (!full_name || !String(full_name).trim()) return res.status(400).json({ error: 'Le nom complet est obligatoire.' });
    // La fonction (poste réel) est distincte des rôles (ce que la personne
    // peut faire dans l'application) : les deux sont demandés.
    if (!fonction || !String(fonction).trim()) return res.status(400).json({ error: 'La fonction / le poste est obligatoire (ex. : Secrétaire médicale, Infirmier préleveur).' });
    const em = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return res.status(400).json({ error: 'Adresse e-mail invalide.' });
    const lenErrUser = textLengthError(req.body);
    if (lenErrUser) return res.status(400).json({ error: lenErrUser });
    if (!validPassword(password)) {
      return res.status(400).json({ error: 'Mot de passe invalide : 10 caractères minimum et 72 maximum, avec des lettres et des chiffres.' });
    }
    if (!Array.isArray(roles) || roles.length === 0 || roles.some((r) => !ROLES[r] || r === 'admin')) {
      return res.status(400).json({ error: 'Choisissez au moins un rôle valide (le rôle Administrateur ne peut pas être donné).' });
    }
    const active = (is_active === undefined || is_active === null) ? 1 : (is_active === 0 || is_active === '0' || is_active === false ? 0 : (is_active === 1 || is_active === '1' || is_active === true ? 1 : null));
    if (active === null) return res.status(400).json({ error: 'Statut invalide.' });
    if (db.get('SELECT * FROM users WHERE username = ?', [String(username).trim()])) {
      return res.status(400).json({ error: "Un compte existe déjà avec ce nom d'utilisateur." });
    }
    if (db.get('SELECT * FROM users WHERE email = ?', [em])) return res.status(400).json({ error: 'Cette adresse e-mail est déjà utilisée.' });
    const now = Date.now();
    const r = db.run(
      'INSERT INTO users (username, full_name, fonction, email, password_hash, roles, is_admin, is_active, must_change_password, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?,?,?)',
      [String(username).trim(), String(full_name).trim(), String(fonction).trim(), em, bcrypt.hashSync(password, 10), JSON.stringify(roles), active, must_change_password === false ? 0 : 1, now, now]
    );
    const token = createJeton(r.id, 'activation', 48 * 60 * 60 * 1000);
    logAuth(req.user.id, req.user.email, 'user_created', req.ip);
    logger.info('account_created', { userId: req.user.id, email: req.user.email, newUserEmail: em });
    const activationUrl = `${req.protocol}://${req.get('host')}/#/activate?token=${token}`;
    // VERSION DE TEST : pas d'envoi d'e-mail, le lien s'affiche (simulation).
    res.status(201).json({ user: publicUser(db.get('SELECT * FROM users WHERE id = ?', [r.id])), activationUrl });
  }));

  app.patch('/api/users/:id', auth, requireRole('admin'), asyncHandler(async (req, res) => {
    const target = db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'Compte introuvable.' });
    const b = req.body;
    const lenErrUserPatch = textLengthError(b);
    if (lenErrUserPatch) return res.status(400).json({ error: lenErrUserPatch });
    if (b.is_active === 0 && target.is_active !== 0) {
      if (target.id === req.user.id) return res.status(400).json({ error: 'Vous ne pouvez pas désactiver votre propre compte.' });
      if (target.is_admin === 1) {
        return res.status(400).json({ error: 'Impossible : il doit rester un Administrateur actif.' });
      }
      const open = db.get("SELECT COUNT(*) AS c FROM dossiers WHERE intervenant_id = ? AND statut = 'en cours'", [target.id]);
      if (open.c > 0 && !b.reassign_to) {
        return res.status(400).json({ error: `Ce compte a ${open.c} dossier(s) en cours. Réassignez-les d’abord (champ « Réassigner à »).`, openCount: open.c });
      }
      if (b.reassign_to) {
        const to = db.get('SELECT * FROM users WHERE id = ? AND is_active = 1', [b.reassign_to]);
        if (!to) return res.status(400).json({ error: 'Compte de réassignation introuvable ou désactivé.' });
        db.run("UPDATE dossiers SET intervenant_id = ? WHERE intervenant_id = ? AND statut = 'en cours'", [to.id, target.id]);
      }
    }
    const updates = {};
    if (b.full_name !== undefined) {
      updates.full_name = String(b.full_name).trim();
      if (!updates.full_name) return res.status(400).json({ error: 'Le nom complet est obligatoire.' });
    }
    if (b.username !== undefined) {
      updates.username = String(b.username).trim();
      if (!updates.username) return res.status(400).json({ error: "Le nom d'utilisateur est obligatoire." });
    }
    if (b.fonction !== undefined) {
      updates.fonction = String(b.fonction || '').trim();
      if (!updates.fonction) return res.status(400).json({ error: 'La fonction / le poste est obligatoire.' });
    }
    if (b.email !== undefined) {
      const em = String(b.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return res.status(400).json({ error: "L'adresse e-mail n'est pas valide." });
      if (db.get('SELECT id FROM users WHERE email = ? AND id != ?', [em, target.id])) {
        return res.status(400).json({ error: 'Cette adresse e-mail est déjà utilisée.' });
      }
      updates.email = em;
    }
    if (b.roles !== undefined) {
      if (!Array.isArray(b.roles) || b.roles.length === 0 || b.roles.some((r) => !ROLES[r] || r === 'admin')) {
        return res.status(400).json({ error: 'Choisissez au moins un rôle valide (le rôle Administrateur ne peut pas être donné).' });
      }
      if (target.is_admin === 1) {
        return res.status(400).json({ error: 'Impossible : il doit rester un Administrateur actif.' });
      }
      updates.roles = JSON.stringify(b.roles);
    }
    if (b.is_active !== undefined) {
      if (![0, 1, true, false].includes(b.is_active)) return res.status(400).json({ error: 'Statut invalide.' });
      updates.is_active = b.is_active ? 1 : 0;
      if (updates.is_active === 0) db.run('DELETE FROM sessions WHERE user_id = ?', [target.id]);
    }
    if (b.username !== undefined) {
      const clash = db.get('SELECT * FROM users WHERE username = ? AND id != ?', [updates.username, target.id]);
      if (clash) return res.status(400).json({ error: "Un compte existe déjà avec ce nom d'utilisateur." });
    }
    const keys = Object.keys(updates);
    if (keys.length) {
      db.run(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...keys.map((k) => updates[k]), Date.now(), target.id]);
      logAuth(req.user.id, req.user.email, 'user_updated', req.ip);
      logger.info(updates.is_active === 0 ? 'account_disabled' : 'account_updated', { userId: req.user.id, email: req.user.email, targetUserId: target.id, targetEmail: target.email });
    }
    res.json({ user: publicUser(db.get('SELECT * FROM users WHERE id = ?', [target.id])) });
  }));

  app.post('/api/users/:id/unlock', auth, requireRole('admin'), (req, res) => {
    const target = db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'Compte introuvable.' });
    db.run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [target.id]);
    logAuth(req.user.id, req.user.email, 'unlock', req.ip);
    logger.info('account_unlocked', { userId: req.user.id, email: req.user.email, targetUserId: target.id, targetEmail: target.email });
    res.json({ ok: true });
  });

  app.post('/api/users/:id/resend-invitation', auth, requireRole('admin'), (req, res) => {
    const target = db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'Compte introuvable.' });
    if (target.password_hash) return res.status(400).json({ error: 'Ce compte est déjà activé.' });
    const token = createJeton(target.id, 'activation', 48 * 60 * 60 * 1000);
    logger.info('invitation_resent', { userId: req.user.id, email: req.user.email, targetUserId: target.id, targetEmail: target.email });
    const activationUrl = `${req.protocol}://${req.get('host')}/#/activate?token=${token}`;
    res.json({ ok: true, activationUrl });
  });

  // Réinitialisation déclenchée par l'Admin, pour un compte déjà activé.
  // Distincte de « renvoyer l'invitation », réservée aux comptes non
  // activés. Mêmes règles que le reset libre-service : lien valable
  // 1 heure, utilisable une seule fois. Le lien est renvoyé à l'Admin,
  // qui connaît déjà le compte : ce n'est pas une fuite d'existence.
  app.post('/api/users/:id/reset-password', auth, requireRole('admin'), (req, res) => {
    const target = db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'Compte introuvable.' });
    if (target.is_active !== 1) return res.status(400).json({ error: 'Ce compte est désactivé.' });
    if (!target.password_hash) return res.status(400).json({ error: "Ce compte n'est pas encore activé. Renvoyez l'invitation." });
    // Un Administrateur ne peut pas réinitialiser le mot de passe d'un
    // autre Administrateur : il n'y en a qu'un seul, et c'est lui-même.
    if (target.is_admin === 1 && target.id !== req.user.id) {
      return res.status(403).json({ error: 'Un Administrateur ne peut pas réinitialiser le mot de passe d’un autre Administrateur. L’autre Admin utilise « Mot de passe oublié ».' });
    }
    const token = createJeton(target.id, 'reset', 60 * 60 * 1000);
    // Le compte va changer de mot de passe : ses sessions sont révoquées
    // dès maintenant.
    revokeSessions(target.id);
    logAuth(req.user.id, req.user.email, 'admin_reset_requested', req.ip);
    logger.info('admin_password_reset', { userId: req.user.id, email: req.user.email, targetUserId: target.id, targetEmail: target.email });
    const resetUrl = `${req.protocol}://${req.get('host')}/#/reset?token=${token}`;
    // VERSION DE TEST : pas d'envoi d'e-mail, le lien s'affiche à l'Admin (simulation).
    res.json({ ok: true, resetUrl });
  });

  app.get('/api/admin/auth-logs', auth, requireRole('admin'), (req, res) => {
    const logs = db.all('SELECT * FROM auth_logs ORDER BY created_at DESC, id DESC LIMIT 100');
    res.json({ logs });
  });

  // Toute route /api/* inconnue, quelle que soit la méthode, répond 404 JSON.
  // Placé avant le renvoi SPA : les chemins hors /api/ renvoient toujours index.html.
  app.all('/api/*', (req, res) => res.status(404).json({ error: 'Route inconnue.' }));

  // --- Frontend (SPA) ---
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Route inconnue.' });
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    logger.error('api_error', { message: err.message, path: req.path, method: req.method });
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  });

  const server = app.listen(PORT, () => {
    console.log(`Labcare V2 en écoute sur le port ${PORT}`);
    logger.info('server_started', { port: PORT });
  });
  // Sans ce gestionnaire, un port déjà occupé ferait planter le processus
  // avec une erreur non interceptée et sans message clair dans le journal.
  server.on('error', (err) => {
    logger.error('server_listen_failed', { message: err.message, port: PORT });
    console.error(`Labcare V2 : impossible d'écouter sur le port ${PORT} (${err.message})`);
    process.exit(1);
  });
  const shutdown = () => {
    db.save();
    // closeAllConnections() : les connexions keep-alive (navigateur, tests)
    // ne retiennent pas l'arrêt — sinon server.close() attend leur fin.
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    server.close(() => process.exit(0));
    // Sécurité : si la fermeture traîne, on sort quand même après 5 s.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  logger.error('server_start_failed', { message: err.message });
  process.exit(1);
});
