// Fonction / Poste obligatoire (Tâche 6 du plan Superpowers).
// Décision d'Hervé du 29 novembre 2026 : la fonction est obligatoire
// pour chaque compte, distincte du rôle dans l'application. Ces tests
// verrouillent ce comportement pour qu'il ne puisse pas régresser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

function nouveauCompte(overrides = {}) {
  return {
    username: 'marie.test',
    full_name: 'Marie Test',
    email: 'marie.test@labcare-test.ci',
    password: 'Labcare2026Test1',
    roles: ['secretariat'],
    is_active: 1,
    must_change_password: true,
    fonction: 'Secrétaire médicale',
    ...overrides,
  };
}

test('créer un compte sans fonction, ou avec une fonction vide, est refusé', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('admin');
    for (const fonction of [undefined, '', '   ']) {
      const body = nouveauCompte();
      if (fonction === undefined) delete body.fonction;
      else body.fonction = fonction;
      const res = await srv.api('POST', '/api/users', body);
      assert.equal(res.status, 400, `créer sans fonction (${JSON.stringify(fonction)}) doit être 400, reçu ${res.status}`);
    }
    // Et la création avec une fonction marche toujours.
    const ok = await srv.api('POST', '/api/users', nouveauCompte());
    assert.equal(ok.status, 201, `création avec fonction : ${JSON.stringify(ok.body)}`);
    assert.equal(ok.body.user.fonction, 'Secrétaire médicale');
  } finally {
    await srv.close();
  }
});

test('vider la fonction d\u2019un compte existant est refusé, la changer marche', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('admin');
    const created = await srv.api('POST', '/api/users', nouveauCompte());
    assert.equal(created.status, 201);
    const id = created.body.user.id;
    for (const fonction of ['', '   ']) {
      const res = await srv.api('PATCH', '/api/users/' + id, { fonction });
      assert.equal(res.status, 400, `vider la fonction (${JSON.stringify(fonction)}) doit être 400, reçu ${res.status}`);
    }
    const list = await srv.api('GET', '/api/users');
    const user = list.body.users.find((u) => u.id === id);
    assert.equal(user.fonction, 'Secrétaire médicale');
    // Changer la fonction pour une autre valeur valide marche toujours.
    const ok = await srv.api('PATCH', '/api/users/' + id, { fonction: 'Infirmière' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.fonction, 'Infirmière');
  } finally {
    await srv.close();
  }
});

test('tous les comptes de test ont une fonction', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('admin');
    const list = await srv.api('GET', '/api/users');
    assert.equal(list.status, 200);
    assert.ok(list.body.users.length >= 8, 'au moins 8 comptes de test');
    for (const u of list.body.users) {
      assert.ok(u.fonction && String(u.fonction).trim(), `le compte ${u.email} doit avoir une fonction`);
    }
  } finally {
    await srv.close();
  }
});
