// Test de la base de tests elle-même (Tâche 1 du plan Superpowers).
// Le serveur de test démarre sur un port libre, avec une base vide,
// jamais dans data/ (les données d'Hervé).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

test('le serveur de test démarre et répond, sans être connecté', async () => {
  const srv = await startTestServer();
  try {
    const res = await srv.api('GET', '/api/meta');
    assert.equal(res.status, 401);
  } finally {
    await srv.close();
  }
});

test('on peut se connecter comme Secrétariat avec un compte de test', async () => {
  const srv = await startTestServer();
  try {
    await srv.login('secretariat@labcare-test.ci', 'Labcare2026Accueil');
    const res = await srv.api('GET', '/api/meta');
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.roles, 'object');
  } finally {
    await srv.close();
  }
});
