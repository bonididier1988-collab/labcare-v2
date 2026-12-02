// Parcours verrouillés (Tâche 2 du plan Superpowers).
// PRD final : Particulier 6 étapes, Entreprise 8 étapes, Campagne 4 étapes.
// Validation (étape 5) obligatoire partout : Sans prélèvement va de 3 à 5,
// Avec prélèvement passe par 4 puis 5.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

async function advanceAs(srv, role, id) {
  await srv.loginAs(role);
  const res = await srv.api('POST', '/api/dossiers/' + id + '/advance', {});
  assert.equal(res.status, 200, `avancer en ${role} -> ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.dossier;
}

test('particulier avec prélèvement : 1-2-3-4-5-6 puis terminé', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Avec prélèvement' });
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 2);
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 3);
    assert.equal((await advanceAs(srv, 'intervention', d.id)).etape_en_cours, 4);
    assert.equal((await advanceAs(srv, 'technicien', d.id)).etape_en_cours, 5);
    assert.equal((await advanceAs(srv, 'biologiste', d.id)).etape_en_cours, 6);
    const fin = await advanceAs(srv, 'resident', d.id);
    assert.equal(fin.statut, 'termine');
  } finally {
    await srv.close();
  }
});

test('particulier sans prélèvement : 1-2-3-5-6 (pas de laboratoire)', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Sans prélèvement' });
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 2);
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 3);
    // Après l'étape 3, on va direct à l'étape 5 (validation), sans l'étape 4.
    assert.equal((await advanceAs(srv, 'intervention', d.id)).etape_en_cours, 5);
    assert.equal((await advanceAs(srv, 'biologiste', d.id)).etape_en_cours, 6);
    const fin = await advanceAs(srv, 'resident', d.id);
    assert.equal(fin.statut, 'termine');
  } finally {
    await srv.close();
  }
});

test('entreprise avec prélèvement : 1-2-3-4-5-6-7-8 puis terminé', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createEntreprise({ type_dossier: 'Avec prélèvement', effectif_prevu: 60 });
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 2);
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 3);
    assert.equal((await advanceAs(srv, 'intervention', d.id)).etape_en_cours, 4);
    assert.equal((await advanceAs(srv, 'technicien', d.id)).etape_en_cours, 5);
    assert.equal((await advanceAs(srv, 'biologiste', d.id)).etape_en_cours, 6);
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 7);
    assert.equal((await advanceAs(srv, 'resident', d.id)).etape_en_cours, 8);
    const fin = await advanceAs(srv, 'resident', d.id);
    assert.equal(fin.statut, 'termine');
  } finally {
    await srv.close();
  }
});

test('entreprise sans prélèvement : 1-2-3-5-6-7-8, et campagne : 1-2-3-4', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const e = await srv.createEntreprise({ type_dossier: 'Sans prélèvement', effectif_prevu: 25 });
    assert.equal((await advanceAs(srv, 'secretariat', e.id)).etape_en_cours, 2);
    assert.equal((await advanceAs(srv, 'secretariat', e.id)).etape_en_cours, 3);
    assert.equal((await advanceAs(srv, 'intervention', e.id)).etape_en_cours, 5);
    assert.equal((await advanceAs(srv, 'biologiste', e.id)).etape_en_cours, 6);
    assert.equal((await advanceAs(srv, 'secretariat', e.id)).etape_en_cours, 7);
    assert.equal((await advanceAs(srv, 'resident', e.id)).etape_en_cours, 8);
    const finE = await advanceAs(srv, 'resident', e.id);
    assert.equal(finE.statut, 'termine');

    await srv.loginAs('secretariat');
    const c = await srv.createCampagne();
    assert.equal((await advanceAs(srv, 'secretariat', c.id)).etape_en_cours, 2);
    assert.equal((await advanceAs(srv, 'secretariat', c.id)).etape_en_cours, 3);
    assert.equal((await advanceAs(srv, 'intervention', c.id)).etape_en_cours, 4);
    const finC = await advanceAs(srv, 'resident', c.id);
    assert.equal(finC.statut, 'termine');
  } finally {
    await srv.close();
  }
});
