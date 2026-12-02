// Exceptions par étape, reprise et clôture (Tâche 2 du plan Superpowers).
// PRD final : chaque exception ne s'applique qu'à son type de client et
// à son étape. Dans la référence, toutes les exceptions non clôturantes
// demandent un nouveau RDV : on ne peut pas les « reprendre » sur place.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

async function advanceAs(srv, role, id) {
  await srv.loginAs(role);
  const res = await srv.api('POST', '/api/dossiers/' + id + '/advance', {});
  assert.equal(res.status, 200, `avancer en ${role} -> ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.dossier;
}

async function signalAs(srv, role, id, type) {
  await srv.loginAs(role);
  return srv.api('POST', '/api/dossiers/' + id + '/exception', { type, motif: 'Motif de test.' });
}

async function getDossier(srv, id) {
  const res = await srv.api('GET', '/api/dossiers/' + id);
  assert.equal(res.status, 200);
  return res.body.dossier;
}

test('une exception hors de son étape est refusée', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier();
    // « Patient absent » ne s'applique qu'à l'étape 3, pas à l'étape 1.
    assert.equal((await signalAs(srv, 'secretariat', d.id, 'absent')).status, 400);
    // « Échantillon à refaire » ne s'applique qu'aux étapes 4-5.
    await advanceAs(srv, 'secretariat', d.id);
    await advanceAs(srv, 'secretariat', d.id);
    assert.equal((await signalAs(srv, 'intervention', d.id, 'echantillon')).status, 400);
  } finally {
    await srv.close();
  }
});

test('annulation à l\u2019étape 1 : le dossier est terminé', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier();
    const res = await signalAs(srv, 'secretariat', d.id, 'annule');
    assert.equal(res.status, 200);
    assert.equal(res.body.dossier.statut, 'termine');
  } finally {
    await srv.close();
  }
});

test('patient absent à l\u2019étape 3 : bloqué, pas de reprise sur place, pas d\u2019avancement', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier();
    await advanceAs(srv, 'secretariat', d.id);
    await advanceAs(srv, 'secretariat', d.id);
    const exc = await signalAs(srv, 'intervention', d.id, 'absent');
    assert.equal(exc.status, 200);
    assert.equal(exc.body.dossier.bloque, 1);
    // On ne peut pas avancer un dossier bloqué.
    await srv.loginAs('intervention');
    assert.equal((await srv.api('POST', '/api/dossiers/' + d.id + '/advance', {})).status, 400);
    // On ne peut pas le reprendre sur place : il faut reprogrammer le RDV.
    assert.equal((await srv.api('POST', '/api/dossiers/' + d.id + '/resume', {})).status, 400);
    const after = await getDossier(srv, d.id);
    assert.equal(after.bloque, 1);
    assert.equal(after.exception, 'absent');
  } finally {
    await srv.close();
  }
});

test('clôture d\u2019un dossier bloqué : Secrétariat oui, Admin non', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier();
    await advanceAs(srv, 'secretariat', d.id);
    await advanceAs(srv, 'secretariat', d.id);
    const exc = await signalAs(srv, 'intervention', d.id, 'prelevement_impossible');
    assert.equal(exc.status, 200);
    await srv.loginAs('admin');
    assert.equal((await srv.api('POST', '/api/dossiers/' + d.id + '/close', { reason: 'Test admin.' })).status, 403);
    await srv.loginAs('secretariat');
    const close = await srv.api('POST', '/api/dossiers/' + d.id + '/close', { reason: 'Patient injoignable.' });
    assert.equal(close.status, 200);
    assert.equal(close.body.dossier.statut, 'termine');
  } finally {
    await srv.close();
  }
});
