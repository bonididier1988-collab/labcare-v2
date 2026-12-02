// Base de tests Labcare V2 (Task 1 du plan Superpowers).
// Démarre le vrai serveur sur un port libre, avec une base vide dans un
// dossier temporaire — jamais dans data/ (les données d'Hervé).
// Aucune nouvelle dépendance : node:test + fetch natif (Node 24).
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const TEST_ACCOUNTS = {
  secretariat: { email: 'secretariat@labcare-test.ci', password: 'Labcare2026Accueil' },
  intervention: { email: 'intervention@labcare-test.ci', password: 'Labcare2026Equipe' },
  technicien: { email: 'technicien@labcare-test.ci', password: 'Labcare2026Labo' },
  biologiste: { email: 'biologiste@labcare-test.ci', password: 'Labcare2026Biologiste' },
  resident: { email: 'resident@labcare-test.ci', password: 'Labcare2026Resident' },
  admin: { email: 'boni.didier1988@gmail.com', password: 'Labcare2026Admin' },
};

function tomorrow() {
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function parseCookies(setCookieHeaders) {
  const out = {};
  for (const h of setCookieHeaders || []) {
    const pair = h.split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) out[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return out;
}

async function startTestServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcare-test-'));
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = 35200 + Math.floor(Math.random() * 500);
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: dataDir,
        NODE_ENV: 'development',
        JWT_SECRET: 'test-secret-pour-les-tests-labcare-0123456789',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    const started = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 10000);
      child.stdout.on('data', (d) => {
        if (String(d).includes('en écoute')) { clearTimeout(timer); resolve(true); }
      });
      child.on('exit', () => { clearTimeout(timer); resolve(false); });
    });
    if (started) {
      const base = `http://127.0.0.1:${port}`;
      const jar = {};
      const srv = {
        base,
        child,
        dataDir,
        async api(method, p, body, extraHeaders) {
          const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
          const cookies = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
          if (cookies) headers.Cookie = cookies;
          if (jar.labcare_csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
            headers['X-CSRF-Token'] = jar.labcare_csrf;
          }
          const res = await fetch(base + p, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          Object.assign(jar, parseCookies(res.headers.getSetCookie ? res.headers.getSetCookie() : []));
          let parsed = null;
          const text = await res.text();
          try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
          return { status: res.status, body: parsed, text };
        },
        async initCsrf() {
          await srv.api('GET', '/');
        },
        async login(email, password) {
          await srv.initCsrf();
          const res = await srv.api('POST', '/api/auth/login', { email, password });
          if (res.status !== 200) throw new Error(`login ${email} -> ${res.status}: ${JSON.stringify(res.body)}`);
          return res.body.user;
        },
        async loginAs(role) {
          const acc = TEST_ACCOUNTS[role];
          if (!acc) throw new Error(`rôle de test inconnu : ${role}`);
          return srv.login(acc.email, acc.password);
        },
        async createDossier(body) {
          const res = await srv.api('POST', '/api/dossiers', body);
          if (res.status !== 201) throw new Error(`création dossier -> ${res.status}: ${JSON.stringify(res.body)}`);
          return res.body.dossier;
        },
        async createParticulier(overrides) {
          return srv.createDossier({
            type_client: 'particulier',
            date_rdv: tomorrow(),
            nombre_participants: 1,
            nom: 'Test Particulier',
            telephone: '0700000001',
            adresse_domicile: 'Cocody, Abidjan',
            lieu: 'À domicile',
            type_dossier: 'Avec prélèvement',
            ...(overrides || {}),
          });
        },
        async createEntreprise(overrides) {
          return srv.createDossier({
            type_client: 'entreprise',
            date_rdv: tomorrow(),
            nom_entreprise: 'Test Entreprise',
            point_focal_nom: 'Awa Test',
            point_focal_contact: '0700000002',
            effectif_prevu: 60,
            type_dossier: 'Avec prélèvement',
            ...(overrides || {}),
          });
        },
        async createCampagne(overrides) {
          return srv.createDossier({
            type_client: 'campagne',
            nombre_participants: 10,
            nom_campagne: 'Test Campagne',
            dates_campagne: '12 au 14 mars 2027',
            lieu_campagne: 'Yopougon',
            ...(overrides || {}),
          });
        },
        async close() {
          try { child.kill('SIGTERM'); } catch { /* déjà arrêté */ }
          await new Promise((r) => { child.on('exit', r); setTimeout(r, 3000); });
          try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* déjà supprimé */ }
        },
      };
      return srv;
    }
    lastError = new Error(`le serveur de test n'a pas démarré sur le port ${port} : ${output.slice(-500)}`);
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
  }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  throw lastError;
}

module.exports = { startTestServer, TEST_ACCOUNTS, tomorrow };
