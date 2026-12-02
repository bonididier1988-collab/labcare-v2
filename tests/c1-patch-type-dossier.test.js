// C1, suite — revue du 2026-11-29, points 1, 4 et 5.
// Le type de dossier choisit le parcours : il ne doit jamais devenir vide.
// Le lieu d'un Particulier ne doit pas devenir vide non plus.
// Et un PATCH refusé ne doit pas changer le délai du dossier.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

async function getDossier(srv, id) {
  const res = await srv.api('GET', '/api/dossiers/' + id);
  assert.equal(res.status, 200);
  return res.body.dossier;
}

async function advance(srv, id) {
  const res = await srv.api('POST', '/api/dossiers/' + id + '/advance', {});
  assert.equal(res.status, 200, `avancer -> ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.dossier;
}

test('C1 type_dossier : PATCH avec type vide ou null → 400, dossier inchangé', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const part = await srv.createParticulier();
    for (const value of ['', null]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + part.id, { type_dossier: value });
      assert.equal(res.status, 400, `PATCH type_dossier=${JSON.stringify(value)} doit être 400, reçu ${res.status}`);
      assert.equal((await getDossier(srv, part.id)).type_dossier, 'Avec prélèvement');
    }
    const ent = await srv.createEntreprise({ effectif_prevu: 60 });
    for (const value of ['', null]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + ent.id, { type_dossier: value });
      assert.equal(res.status, 400, `PATCH type_dossier=${JSON.stringify(value)} doit être 400, reçu ${res.status}`);
      assert.equal((await getDossier(srv, ent.id)).type_dossier, 'Avec prélèvement');
    }
    // Un changement de type valide, avant l'étape 4, marche toujours.
    const ok = await srv.api('PATCH', '/api/dossiers/' + ent.id, { type_dossier: 'Sans prélèvement' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.dossier.type_dossier, 'Sans prélèvement');
  } finally {
    await srv.close();
  }
});

test('C1 type_dossier : à l\'étape 4, un type vide ne contourne pas le verrou', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const ent = await srv.createEntreprise({ effectif_prevu: 60 });
    await advance(srv, ent.id); // 1 -> 2
    await advance(srv, ent.id); // 2 -> 3
    await srv.loginAs('intervention');
    const at4 = await advance(srv, ent.id); // 3 -> 4
    assert.equal(at4.etape_en_cours, 4);
    assert.ok(at4.date_limite_resultat, 'le délai doit être fixé après l\'étape 3');
    await srv.loginAs('secretariat');
    const res = await srv.api('PATCH', '/api/dossiers/' + ent.id, { type_dossier: '' });
    assert.equal(res.status, 400, `PATCH type_dossier vide à l'étape 4 doit être 400, reçu ${res.status}`);
    assert.equal((await getDossier(srv, ent.id)).type_dossier, 'Avec prélèvement');
  } finally {
    await srv.close();
  }
});

test('C1 espaces et lieu : PATCH nom avec espaces seuls, ou lieu vide → 400', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier();
    for (const [field, value] of [['nom', '   '], ['telephone', '   '], ['lieu', '']]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + d.id, { [field]: value });
      assert.equal(res.status, 400, `PATCH ${field}=${JSON.stringify(value)} doit être 400, reçu ${res.status}`);
      assert.equal((await getDossier(srv, d.id))[field], d[field]);
    }
  } finally {
    await srv.close();
  }
});

test('C1 délai : un PATCH effectif vide refusé ne change ni l\'effectif ni le délai', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createEntreprise({ effectif_prevu: 60 });
    await advance(srv, d.id); // 1 -> 2
    await advance(srv, d.id); // 2 -> 3
    await srv.loginAs('intervention');
    const at4 = await advance(srv, d.id); // 3 -> 4, délai 14 jours
    assert.equal(at4.etape_en_cours, 4);
    const limiteAvant = at4.date_limite_resultat;
    assert.ok(limiteAvant, 'le délai doit être fixé');
    await srv.loginAs('secretariat');
    const res = await srv.api('PATCH', '/api/dossiers/' + d.id, { effectif_prevu: '' });
    assert.equal(res.status, 400);
    const after = await getDossier(srv, d.id);
    assert.equal(after.effectif_prevu, 60);
    assert.equal(after.date_limite_resultat, limiteAvant);
  } finally {
    await srv.close();
  }
});
