// Labcare V2 — base de données SQLite (sql.js, SQLite compilé en WebAssembly).
// Aucune compilation native : fonctionne sur Node 22 comme sur Node 24.
// La base est gardée en mémoire et sauvegardée dans un fichier après chaque écriture.
// Schéma : document 05 (Backend Schema), PRD final du 21 novembre 2026.
// Données fictives de test uniquement — pas de vrais dossiers.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { isProd } = require('./lib/config');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'labcare.db');

let SQL = null;
let db = null;

function save() {
  if (!db) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const data = db.export();
  // Écriture atomique : on écrit d'abord dans un fichier temporaire, puis on
  // renomme vers le fichier final. Un arrêt en plein milieu d'une écriture
  // ne corrompt jamais la base (le fichier final est remplacé d'un coup).
  const tmpPath = DB_PATH + '.tmp';
  fs.writeFileSync(tmpPath, Buffer.from(data));
  // La base contient les dossiers et les hash de mots de passe : elle
  // n'est lisible que par le propriétaire du fichier (0600), jamais par
  // les autres comptes du serveur.
  try { fs.chmodSync(tmpPath, 0o600); } catch (_) { /* permissions non critiques */ }
  fs.renameSync(tmpPath, DB_PATH);
  try { fs.chmodSync(DB_PATH, 0o600); } catch (_) { /* idem */ }
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows[0] || null;
}

function run(sql, params = []) {
  db.run(sql, params);
  const row = get('SELECT last_insert_rowid() AS id');
  const changes = db.getRowsModified();
  save();
  return { id: row ? row.id : null, changes };
}

function exec(sql) {
  db.exec(sql);
  save();
}

function parseRoles(user) {
  if (!user) return null;
  return { ...user, roles: JSON.parse(user.roles || '[]') };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  fonction TEXT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  roles TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dossiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  type_client TEXT NOT NULL,
  type_dossier TEXT,
  formule TEXT,
  etape_en_cours INTEGER NOT NULL DEFAULT 1,
  statut TEXT NOT NULL DEFAULT 'en cours',
  bloque INTEGER NOT NULL DEFAULT 0,
  exception TEXT,
  motif_blocage TEXT,
  intervenant_id INTEGER REFERENCES users(id),
  date_rdv TEXT,
  nombre_participants INTEGER,
  examen_long INTEGER NOT NULL DEFAULT 0,
  date_limite_resultat INTEGER,
  fin_interventions INTEGER,
  nom TEXT,
  telephone TEXT,
  contact TEXT,
  adresse_domicile TEXT,
  lieu TEXT,
  nom_entreprise TEXT,
  point_focal_nom TEXT,
  point_focal_contact TEXT,
  fonction_point_focal TEXT,
  effectif_prevu INTEGER,
  formule_entreprise TEXT,
  nom_campagne TEXT,
  dates_campagne TEXT,
  lieu_campagne TEXT,
  theme TEXT,
  nom_organisation TEXT,
  type_organisation TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dossier_historique (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_id INTEGER NOT NULL REFERENCES dossiers(id),
  etape_avant INTEGER,
  etape_apres INTEGER NOT NULL,
  auteur_id INTEGER REFERENCES users(id),
  note TEXT,
  motif_exception TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  jeton_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expire_le INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS jetons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  jeton_hash TEXT NOT NULL,
  expire_le INTEGER NOT NULL,
  utilise INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  email TEXT NOT NULL,
  evenement TEXT NOT NULL,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dossier_id INTEGER NOT NULL REFERENCES dossiers(id),
  destinataire_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT NOT NULL,
  lue INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
`;

// --- Comptes de test (DÉVELOPPEMENT UNIQUEMENT) ---
// Mots de passe simples et lisibles, notés dans TEST-ACCOUNTS.md.
// Ne jamais partager hors de l'équipe.
// « fonction » = le poste réel de la personne (information) ; « roles » =
// ce qu'elle peut faire dans l'application (les étapes qu'elle valide).
// Exemple de la nuance : Paul est infirmier (fonction) et a deux rôles.
const SEED_USERS = [
  { username: 'herve', full_name: 'Boni Didier', fonction: 'Direction', email: 'boni.didier1988@gmail.com', roles: ['admin'], is_admin: 1, password: 'Labcare2026Admin' },
  { username: 'awa', full_name: 'Awa Coulibaly', fonction: 'Secrétaire médicale', email: 'secretariat@labcare-test.ci', roles: ['secretariat'], password: 'Labcare2026Accueil' },
  { username: 'fatou', full_name: 'Fatou Traoré', fonction: "Agent d'accueil", email: 'fatou@labcare-test.ci', roles: ['secretariat'], password: 'Labcare2026Fatou' },
  { username: 'koffi', full_name: 'Koffi Yao', fonction: 'Infirmier préleveur', email: 'intervention@labcare-test.ci', roles: ['intervention'], password: 'Labcare2026Equipe' },
  { username: 'serge', full_name: 'Serge Kouassi', fonction: 'Technicien de laboratoire', email: 'technicien@labcare-test.ci', roles: ['technicien'], password: 'Labcare2026Labo' },
  { username: 'marie', full_name: 'Dr Marie Koné', fonction: 'Médecin biologiste', email: 'biologiste@labcare-test.ci', roles: ['biologiste'], password: 'Labcare2026Biologiste' },
  { username: 'jean', full_name: 'Dr Jean Bamba', fonction: 'Médecin généraliste', email: 'resident@labcare-test.ci', roles: ['resident'], password: 'Labcare2026Resident' },
  { username: 'paul', full_name: "Paul N'Guessan", fonction: 'Infirmier polyvalent', email: 'paul@labcare-test.ci', roles: ['intervention', 'secretariat'], password: 'Labcare2026Cumul' },
];

const STEP_LABELS = {
  particulier: { 1: 'RDV pris', 2: 'RDV confirmé', 3: 'Prélèvement ou Examen effectué', 4: 'Au laboratoire pour analyse', 5: 'Pour validation', 6: 'Résultats délivrés' },
  entreprise: { 1: 'RDV pris', 2: 'RDV confirmé', 3: 'Prélèvement ou Examen effectué', 4: 'Au laboratoire pour analyse', 5: 'Pour validation', 6: 'Compilations des résultats', 7: 'Rapport', 8: 'Résultats délivrés' },
  campagne: { 1: 'Prise de RDV', 2: 'RDV confirmé', 3: 'Intervention', 4: 'Rapport' },
};

function seed() {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const hour = 60 * 60 * 1000;
  const d = (offset) => new Date(now + offset * day).toISOString().slice(0, 10);

  // Utilisateurs de test : insérés seulement si la table est vide.
  // Les dossiers, eux, sont insérés si leur table est vide —
  // indépendamment : une base partielle (utilisateurs sans dossiers,
  // après une erreur de seed) se complète au démarrage suivant au lieu
  // de rester vide.
  // Chaque compte de test est ajouté s'il manque (repéré par son e-mail
  // ou son nom d'utilisateur) : une base créée avant l'ajout d'un rôle
  // (ex. Technicien de biologie médicale, 25 nov. 2026) reçoit le compte
  // manquant au démarrage suivant, sans toucher aux comptes existants.
  const userIds = {};
  for (const row of all('SELECT id, email FROM users')) userIds[row.email] = row.id;
  for (const u of SEED_USERS) {
    if (userIds[u.email]) {
      // Compte de test déjà là, sans fonction (base d'avant le 27 nov.) :
      // on complète seulement la fonction, sans toucher au reste.
      run("UPDATE users SET fonction = ? WHERE id = ? AND (fonction IS NULL OR fonction = '')", [u.fonction, userIds[u.email]]);
      continue;
    }
    if (get('SELECT id FROM users WHERE username = ?', [u.username])) continue;
    // Un seul Administrateur : on n'en ajoute jamais un deuxième.
    if (u.is_admin && get('SELECT id FROM users WHERE is_admin = 1')) continue;
    const r = run(
      'INSERT INTO users (username, full_name, fonction, email, password_hash, roles, is_admin, is_active, must_change_password, failed_attempts, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,?,?)',
      [u.username, u.full_name, u.fonction, u.email, bcrypt.hashSync(u.password, 10), JSON.stringify(u.roles), u.is_admin ? 1 : 0, 1, 0, now, now]
    );
    userIds[u.email] = r.id;
  }
  if (get('SELECT COUNT(*) AS c FROM dossiers').c > 0) return;
  // Sans l'équipe de test complète, impossible de rattacher les dossiers.
  const need = ['boni.didier1988@gmail.com', 'secretariat@labcare-test.ci', 'fatou@labcare-test.ci', 'intervention@labcare-test.ci', 'technicien@labcare-test.ci', 'biologiste@labcare-test.ci', 'resident@labcare-test.ci', 'paul@labcare-test.ci'];
  if (need.some((email) => !userIds[email])) return;
  const admin = userIds['boni.didier1988@gmail.com'];
  const sec = userIds['secretariat@labcare-test.ci'];
  const sec2 = userIds['fatou@labcare-test.ci'];
  const inter = userIds['intervention@labcare-test.ci'];
  const tech = userIds['technicien@labcare-test.ci'];
  const bio = userIds['biologiste@labcare-test.ci'];
  const res = userIds['resident@labcare-test.ci'];
  const cumul = userIds['paul@labcare-test.ci'];

  const names = {
    [admin]: 'Boni Didier', [sec]: 'Awa Coulibaly', [sec2]: 'Fatou Traoré',
    [inter]: 'Koffi Yao', [tech]: 'Serge Kouassi', [bio]: 'Dr Marie Koné', [res]: 'Dr Jean Bamba', [cumul]: "Paul N'Guessan",
  };
  // Qui fait avancer chaque étape, pour l'historique de test.
  const stepUser = {
    particulier: { 1: sec, 2: sec, 3: inter, 4: tech, 5: bio, 6: res },
    entreprise: { 1: sec, 2: sec, 3: inter, 4: tech, 5: bio, 6: sec, 7: res, 8: res },
    campagne: { 1: sec, 2: sec, 3: inter, 4: res },
  };

  // 16 dossiers fictifs : chaque parcours, les 3 types, 2 bloqués.
  const dossiers = [
    // Particulier
    { code: 'LC-2026-0001', type_client: 'particulier', type_dossier: 'Avec prélèvement', formule: 'Formule 1', etape: 1, rdv: d(1), nb: 1, nom: 'Aminata Diallo', telephone: '+225 07 11 11 11', contact: '+225 07 11 11 11', adresse: '12 rue Fictive, Abidjan', assigned: sec },
    { code: 'LC-2026-0002', type_client: 'particulier', type_dossier: 'Sans prélèvement', formule: 'Formule 2', etape: 2, rdv: d(0), nb: 1, nom: 'Kouassi Yao', telephone: '+225 07 22 22 22', contact: '+225 07 22 22 22', adresse: '5 avenue Exemple, Abidjan', assigned: sec },
    { code: 'LC-2026-0003', type_client: 'particulier', type_dossier: 'Les deux', formule: 'Formule 1', etape: 3, rdv: d(0), nb: 2, nom: 'Mariam Koné', telephone: '+225 07 33 33 33', contact: '+225 07 33 33 33', adresse: '8 impasse Démo, Abidjan', assigned: inter },
    { code: 'LC-2026-0004', type_client: 'particulier', type_dossier: 'Avec prélèvement', formule: 'Formule 2', etape: 4, rdv: d(-1), nb: 1, nom: 'Jean-Marc Bamba', telephone: '+225 07 44 44 44', contact: '+225 07 44 44 44', adresse: '21 boulevard Test, Abidjan', assigned: tech, date_limite: now + 24 * hour },
    { code: 'LC-2026-0005', type_client: 'particulier', type_dossier: 'Sans prélèvement', formule: 'Formule 1', etape: 5, rdv: d(-1), nb: 1, nom: "Sophie N'Guessan", telephone: '+225 07 55 55 55', contact: '+225 07 55 55 55', adresse: '3 rue des Exemples, Abidjan', assigned: bio, date_limite: now + 30 * hour },
    { code: 'LC-2026-0006', type_client: 'particulier', type_dossier: 'Les deux', formule: 'Formule 1', etape: 6, rdv: d(-3), nb: 1, nom: 'Ibrahim Touré', telephone: '+225 07 66 66 66', contact: '+225 07 66 66 66', adresse: '17 rue Fictive, Abidjan', assigned: res, statut: 'termine' },
    // Particulier bloqué : résultat en retard (délai de 48 h dépassé).
    { code: 'LC-2026-0007', type_client: 'particulier', type_dossier: 'Avec prélèvement', formule: 'Formule 2', etape: 4, rdv: d(-4), nb: 1, nom: 'Aya Koffi', telephone: '+225 07 77 77 77', contact: '+225 07 77 77 77', adresse: '9 avenue Démo, Abidjan', assigned: tech, date_limite: now - 24 * hour, bloque: true, exception: 'resultat_retard', motif: 'Résultat en retard : le délai de 48 heures est dépassé.' },
    // Entreprise
    { code: 'LC-2026-0008', type_client: 'entreprise', type_dossier: 'Avec prélèvement', formule: 'Formule 1', etape: 1, rdv: d(2), nb: 25, nom_entreprise: 'Société Exemple SARL', pf_nom: 'Nadia Traoré', pf_contact: '+225 05 11 11 11', effectif: 25, formule_ent: 'Formule 1', assigned: sec },
    { code: 'LC-2026-0009', type_client: 'entreprise', type_dossier: 'Sans prélèvement', formule: 'Formule 2', etape: 3, rdv: d(0), nb: 12, nom_entreprise: 'Groupe Fictif SA', pf_nom: 'Serge Aka', pf_contact: '+225 05 22 22 22', effectif: 12, formule_ent: 'Formule 2', assigned: inter },
    { code: 'LC-2026-0010', type_client: 'entreprise', type_dossier: 'Les deux', formule: 'Formule 1', etape: 6, rdv: d(-2), nb: 40, nom_entreprise: 'Entreprise Démo CI', pf_nom: 'Aïcha Sy', pf_contact: '+225 05 33 33 33', pf_fonction: 'Directrice des Ressources Humaines', effectif: 40, formule_ent: 'Formule 1', assigned: sec, fin_interventions: now - 2 * day, date_limite: now + 5 * day },
    { code: 'LC-2026-0011', type_client: 'entreprise', type_dossier: 'Avec prélèvement', formule: 'Formule 2', etape: 7, rdv: d(-4), nb: 60, nom_entreprise: 'Compagnie Test SARL', pf_nom: 'Moussa Diallo', pf_contact: '+225 05 44 44 44', pf_fonction: 'Responsable HSE', effectif: 60, formule_ent: 'Formule 2', assigned: res, fin_interventions: now - 3 * day, date_limite: now + 11 * day },
    { code: 'LC-2026-0012', type_client: 'entreprise', type_dossier: 'Sans prélèvement', formule: 'Formule 1', etape: 8, rdv: d(-6), nb: 5, nom_entreprise: 'Petite Entreprise Test', pf_nom: 'Léa Kouadio', pf_contact: '+225 05 55 55 55', pf_fonction: 'Chef du personnel', effectif: 5, formule_ent: 'Formule 1', assigned: res, statut: 'termine', fin_interventions: now - 5 * day },
    // Entreprise bloquée : échantillon à refaire.
    { code: 'LC-2026-0013', type_client: 'entreprise', type_dossier: 'Avec prélèvement', formule: 'Formule 2', etape: 5, rdv: d(-2), nb: 20, nom_entreprise: 'Société Démo Plus', pf_nom: 'Yao N’Guessan', pf_contact: '+225 05 66 66 66', pf_fonction: 'Directeur Administratif', effectif: 20, formule_ent: 'Formule 2', assigned: bio, fin_interventions: now - 1 * day, date_limite: now + 6 * day, bloque: true, exception: 'echantillon', motif: 'Échantillon non conforme, à refaire.' },
    // Campagnes
    { code: 'LC-2026-0014', type_client: 'campagne', formule: null, etape: 1, rdv: d(5), nb: 80, nom_campagne: 'Octobre Rose', dates: 'du 1er au 31 octobre 2026', lieu: 'Yopougon, Abidjan', theme: 'Dépistage du cancer du sein', org_nom: 'Association des Femmes de Yopougon', org_type: 'ASSOCIATION', assigned: sec },
    { code: 'LC-2026-0015', type_client: 'campagne', formule: null, etape: 3, rdv: d(0), nb: 120, nom_campagne: 'Novembre Bleu', dates: 'du 1er au 30 novembre 2026', lieu: 'Plateau, Abidjan', theme: 'Santé des hommes', assigned: inter },
    { code: 'LC-2026-0016', type_client: 'campagne', formule: null, etape: 4, rdv: d(-7), nb: 60, nom_campagne: 'Journée Santé', dates: 'le 10 novembre 2026', lieu: 'Cocody, Abidjan', theme: 'Prévention du diabète', assigned: res, statut: 'termine' },
  ];

  for (const dos of dossiers) {
    const statut = dos.statut || 'en cours';
    const bloque = dos.bloque ? 1 : 0;
    const r = run(
      `INSERT INTO dossiers (code, type_client, type_dossier, formule, etape_en_cours, statut, bloque, exception, motif_blocage,
        intervenant_id, date_rdv, nombre_participants, date_limite_resultat, fin_interventions,
        nom, telephone, contact, adresse_domicile,
        nom_entreprise, point_focal_nom, point_focal_contact, fonction_point_focal, effectif_prevu, formule_entreprise,
        nom_campagne, dates_campagne, lieu_campagne, theme, nom_organisation, type_organisation, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [dos.code, dos.type_client, dos.type_dossier || null, dos.formule || null, dos.etape, statut, bloque, dos.exception || null,
        dos.motif || null, dos.assigned, dos.rdv, dos.nb, dos.date_limite || null, dos.fin_interventions || null,
        dos.nom || null, dos.telephone || null, dos.contact || null, dos.adresse || null,
        dos.nom_entreprise || null, dos.pf_nom || null, dos.pf_contact || null, dos.pf_fonction || null, dos.effectif || null, dos.formule_ent || null,
        dos.nom_campagne || null, dos.dates || null, dos.lieu || null, dos.theme || null,
        dos.org_nom || null, dos.org_type || null,
        now - 5 * day, now - 1 * day]
    );
    const id = r.id;
    const labels = STEP_LABELS[dos.type_client];
    // Historique : création puis chaque étape atteinte. L'étape 4 est
    // sautée pour « Sans prélèvement » ; la validation (étape 5) est
    // obligatoire dans tous les parcours (décision du 25 nov. 2026).
    run(
      'INSERT INTO dossier_historique (dossier_id, etape_avant, etape_apres, auteur_id, note, created_at) VALUES (?,?,?,?,?,?)',
      [id, null, 1, sec, 'Dossier créé.', now - 5 * day]
    );
    let prev = 1;
    for (let s = 2; s <= dos.etape; s++) {
      if (dos.type_dossier === 'Sans prélèvement' && s === 4) continue;
      const auteur = stepUser[dos.type_client][s] || sec;
      run(
        'INSERT INTO dossier_historique (dossier_id, etape_avant, etape_apres, auteur_id, note, created_at) VALUES (?,?,?,?,?,?)',
        [id, prev, s, auteur, `Passage à « ${labels[s]} ».`, now - (5 - s * 0.4) * day]
      );
      prev = s;
    }
    if (dos.bloque) {
      // Le retard est posé par le système, l'échantillon non conforme par
      // le rôle de l'étape en cours.
      const step = { 4: tech, 5: bio }[dos.etape] || bio;
      const auteur = dos.exception === 'resultat_retard' ? null : step;
      run(
        'INSERT INTO dossier_historique (dossier_id, etape_avant, etape_apres, auteur_id, note, motif_exception, created_at) VALUES (?,?,?,?,?,?,?)',
        [id, dos.etape, dos.etape, auteur, dos.motif, dos.exception, now - 1 * day]
      );
    }
  }
}

// Migration du 21 novembre 2026 (décisions d'Hervé sur le formulaire
// « Nouveau dossier ») : nouvelle colonne « lieu » pour les particuliers
// (« À domicile » ou « Chez Labcare »), « date_rdv » et
// « nombre_participants » deviennent nullables (campagne sans date de RDV,
// entreprise sans nombre de participants). SQLite ne permet pas de modifier
// une colonne en place : sur une base déjà créée, la table est recréée avec
// le nouveau schéma et les données sont recopiées. Les dossiers
// particuliers existants reçoivent « À domicile » comme lieu par défaut.
function migrateDossiers() {
  const cols = all('PRAGMA table_info(dossiers)');
  const hasLieu = cols.some((c) => c.name === 'lieu');
  const dateRdv = cols.find((c) => c.name === 'date_rdv');
  const nb = cols.find((c) => c.name === 'nombre_participants');
  if (hasLieu && dateRdv && dateRdv.notnull === 0 && nb && nb.notnull === 0) return; // déjà migré
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE dossiers_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      type_client TEXT NOT NULL,
      type_dossier TEXT,
      formule TEXT,
      etape_en_cours INTEGER NOT NULL DEFAULT 1,
      statut TEXT NOT NULL DEFAULT 'en cours',
      bloque INTEGER NOT NULL DEFAULT 0,
      exception TEXT,
      motif_blocage TEXT,
      intervenant_id INTEGER REFERENCES users(id),
      date_rdv TEXT,
      nombre_participants INTEGER,
      examen_long INTEGER NOT NULL DEFAULT 0,
      date_limite_resultat INTEGER,
      fin_interventions INTEGER,
      nom TEXT,
      telephone TEXT,
      contact TEXT,
      adresse_domicile TEXT,
      lieu TEXT,
      nom_entreprise TEXT,
      point_focal_nom TEXT,
      point_focal_contact TEXT,
      fonction_point_focal TEXT,
      effectif_prevu INTEGER,
      formule_entreprise TEXT,
      nom_campagne TEXT,
      dates_campagne TEXT,
      lieu_campagne TEXT,
      theme TEXT,
      nom_organisation TEXT,
      type_organisation TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    const oldCols = cols.map((c) => c.name).join(', ');
    db.exec(`INSERT INTO dossiers_new (${oldCols}) SELECT ${oldCols} FROM dossiers`);
    db.exec('DROP TABLE dossiers');
    db.exec('ALTER TABLE dossiers_new RENAME TO dossiers');
    db.exec("UPDATE dossiers SET lieu = 'À domicile' WHERE type_client = 'particulier' AND lieu IS NULL");
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Migration du 25 novembre 2026 (décision des décideurs) : une nouvelle
// colonne pour les particuliers — la case « Examen long » (l'examen prend
// quelques jours, le délai de résultat passe de 48 h à 3 jours). Simple
// colonne avec valeur par défaut 0 : un ALTER TABLE suffit, les données
// existantes ne sont pas touchées.
function migrateExamenLong() {
  const cols = all('PRAGMA table_info(dossiers)');
  if (!cols.some((c) => c.name === 'examen_long')) {
    db.exec('ALTER TABLE dossiers ADD COLUMN examen_long INTEGER NOT NULL DEFAULT 0');
  }
}

// Migration du 25 novembre 2026 (décision des décideurs) : une nouvelle
// colonne pour l'entreprise — la fonction du point focal. Simple colonne
// nullable : un ALTER TABLE suffit, les données existantes ne sont pas
// touchées.
function migrateFonctionPointFocal() {
  const cols = all('PRAGMA table_info(dossiers)');
  if (!cols.some((c) => c.name === 'fonction_point_focal')) {
    db.exec('ALTER TABLE dossiers ADD COLUMN fonction_point_focal TEXT');
  }
}

// Migration du 22 novembre 2026 (décisions d'Hervé) : deux nouvelles
// colonnes pour les campagnes de sensibilisation et de dépistage — le nom
// de l'organisation et son type (ONG, ASSOCIATION, EGLISE, COMMUNAUTE).
// Simples colonnes nullables : un ALTER TABLE suffit, les données
// existantes ne sont pas touchées.
function migrateOrganisation() {
  const cols = all('PRAGMA table_info(dossiers)');
  if (!cols.some((c) => c.name === 'nom_organisation')) {
    db.exec('ALTER TABLE dossiers ADD COLUMN nom_organisation TEXT');
  }
  if (!cols.some((c) => c.name === 'type_organisation')) {
    db.exec('ALTER TABLE dossiers ADD COLUMN type_organisation TEXT');
  }
}

// Migration du 27 novembre 2026 : la fonction (poste) de chaque compte,
// distincte des rôles dans l'application. Colonne nullable : un ALTER
// TABLE suffit, les comptes existants ne sont pas touchés.
function migrateFonction() {
  const cols = all('PRAGMA table_info(users)');
  if (!cols.some((c) => c.name === 'fonction')) {
    db.exec('ALTER TABLE users ADD COLUMN fonction TEXT');
  }
}

async function init() {
  const initSqlJs = require('sql.js');
  SQL = await initSqlJs({
    locateFile: (file) => path.join(__dirname, 'node_modules', 'sql.js', 'dist', file),
  });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    db = new SQL.Database(new Uint8Array(buf));
  } else {
    db = new SQL.Database();
  }
  db.exec(SCHEMA);
  migrateDossiers();
  migrateOrganisation();
  migrateFonctionPointFocal();
  migrateExamenLong();
  migrateFonction();
  // Comptes et dossiers de test : DÉVELOPPEMENT UNIQUEMENT. En production,
  // la base démarre vide — aucun compte test n'est jamais créé. Le premier
  // Administrateur est créé par la route /api/setup (voir server.js),
  // utilisable uniquement tant qu'aucun compte n'existe.
  if (!isProd) seed();
  save();
  return { all, get, run, exec, save, parseRoles };
}

module.exports = { init };
