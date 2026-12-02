// Droits et validation obligatoire (Tâche 2 du plan Superpowers).
// PRD final : l'Admin crée les comptes et voit tout, il ne fait avancer
// aucune étape, ne modifie pas les dossiers, ne clôture pas les dossiers
// bloqués. Seul le rôle de l'étape en cours peut la valider.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

async function advanceAs(srv, role, id) {
  await srv.loginAs(role);
  return srv.api('POST', '/api/dossiers/' + id + '/advance', {});
}

test('admin ne peut pas avancer une étape, ni modifier, ni clôturer', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier();
    // L'Admin ne fait avancer aucune étape.
    await srv.loginAs('admin');
    const adv = await srv.api('POST', '/api/dossiers/' + d.id + '/advance', {});
    assert.equal(adv.status, 403);
    // L'Admin ne modifie pas un dossier.
    const patch = await srv.api('PATCH', '/api/dossiers/' + d.id, { nom: 'Nouveau nom' });
    assert.equal(patch.status, 403);
    // L'Admin ne clôture pas un dossier bloqué.
    await advanceAs(srv, 'secretariat', d.id);
    await advanceAs(srv, 'secretariat', d.id);
    await srv.loginAs('intervention');
    const exc = await srv.api('POST', '/api/dossiers/' + d.id + '/exception', { type: 'absent', motif: 'Patient absent pour le test.' });
    assert.equal(exc.status, 200);
    await srv.loginAs('admin');
    const close = await srv.api('POST', '/api/dossiers/' + d.id + '/close', { reason: 'Test admin.' });
    assert.equal(close.status, 403);
    // Le Secrétariat, lui, peut clôturer.
    await srv.loginAs('secretariat');
    const closeOk = await srv.api('POST', '/api/dossiers/' + d.id + '/close', { reason: 'Test secrétariat.' });
    assert.equal(closeOk.status, 200);
    assert.equal(closeOk.body.dossier.statut, 'termine');
  } finally {
    await srv.close();
  }
});

test('seul le rôle de l\u2019étape en cours peut la valider', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier();
    // L'Équipe ne peut pas valider l'étape 1 (Secrétariat).
    assert.equal((await advanceAs(srv, 'intervention', d.id)).status, 403);
    // Le Secrétariat ne peut pas valider l'étape 3 (Équipe).
    await advanceAs(srv, 'secretariat', d.id);
    await advanceAs(srv, 'secretariat', d.id);
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).status, 403);
  } finally {
    await srv.close();
  }
});

test('validation (étape 5) : seul le Médecin biologiste la fait', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Avec prélèvement' });
    await advanceAs(srv, 'secretariat', d.id);
    await advanceAs(srv, 'secretariat', d.id);
    await advanceAs(srv, 'intervention', d.id);
    await advanceAs(srv, 'technicien', d.id);
    // À l'étape 5 : ni le Technicien, ni le Médecin résident.
    assert.equal((await advanceAs(srv, 'technicien', d.id)).status, 403);
    assert.equal((await advanceAs(srv, 'resident', d.id)).status, 403);
    // Le Médecin biologiste, oui.
    assert.equal((await advanceAs(srv, 'biologiste', d.id)).status, 200);
  } finally {
    await srv.close();
  }
});
