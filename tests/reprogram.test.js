// Reprogrammation d'un rendez-vous (Tâche 5 du plan Superpowers).
// Décision d'Hervé du 27 novembre 2026, confirmée le 29 novembre 2026 :
// quand l'équipe ne peut pas faire l'examen (étape 3) ou quand
// l'échantillon est à refaire (étapes 4-5), le Secrétariat reprogramme
// un autre RDV et le dossier repart à l'ÉTAPE 1 (RDV pris), débloqué.
// Échantillon (décision du 29 novembre 2026) : reprogrammer dans les
// deux cas — le patient revient à Labcare, ou l'équipe retourne à
// domicile — le lieu peut être changé à la reprogrammation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

function dansNJours(n) {
  return new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function advanceAs(srv, role, id) {
  await srv.loginAs(role);
  const res = await srv.api('POST', '/api/dossiers/' + id + '/advance', {});
  assert.equal(res.status, 200, `avancer en ${role} -> ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.dossier;
}

async function signalAs(srv, role, id, type) {
  await srv.loginAs(role);
  const res = await srv.api('POST', '/api/dossiers/' + id + '/exception', { type, motif: 'Motif de test.' });
  assert.equal(res.status, 200, `signaler ${type} en ${role} -> ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.dossier;
}

async function getDossier(srv, id) {
  const res = await srv.api('GET', '/api/dossiers/' + id);
  assert.equal(res.status, 200);
  return res.body.dossier;
}

async function toStep(srv, d, step) {
  // Amène un dossier Particulier Avec prélèvement à l'étape demandée.
  await advanceAs(srv, 'secretariat', d.id); // 1 -> 2
  if (step === 2) return;
  await advanceAs(srv, 'secretariat', d.id); // 2 -> 3
  if (step === 3) return;
  await advanceAs(srv, 'intervention', d.id); // 3 -> 4
  if (step === 4) return;
  await advanceAs(srv, 'technicien', d.id); // 4 -> 5
}

test('reprogrammer un dossier bloqué à l\u2019étape 3 le renvoie à l\u2019étape 1, débloqué, avec la nouvelle date', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Avec prélèvement' });
    await toStep(srv, d, 3);
    await signalAs(srv, 'intervention', d.id, 'prelevement_impossible');
    const date = dansNJours(2);
    await srv.loginAs('secretariat');
    const res = await srv.api('POST', '/api/dossiers/' + d.id + '/reprogram', { date_rdv: date, note: 'Nouveau RDV proposé.' });
    assert.equal(res.status, 200, `reprogrammer -> ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.dossier.etape_en_cours, 1);
    assert.equal(res.body.dossier.bloque, 0);
    assert.equal(res.body.dossier.exception, null);
    assert.equal(res.body.dossier.date_rdv, date);
    assert.equal(res.body.dossier.date_limite_resultat, null);
    // Le parcours repart de zéro : 1 -> 2 -> 3.
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 2);
    assert.equal((await advanceAs(srv, 'secretariat', d.id)).etape_en_cours, 3);
  } finally {
    await srv.close();
  }
});

test('échantillon à refaire à l\u2019étape 4 : le patient revient à Labcare (lieu changé)', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Avec prélèvement', lieu: 'À domicile' });
    await toStep(srv, d, 4);
    await signalAs(srv, 'technicien', d.id, 'echantillon');
    await srv.loginAs('secretariat');
    const res = await srv.api('POST', '/api/dossiers/' + d.id + '/reprogram', { date_rdv: dansNJours(3), lieu: 'Chez Labcare', note: 'Le patient revient à Labcare pour un nouveau prélèvement.' });
    assert.equal(res.status, 200, `reprogrammer -> ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.dossier.etape_en_cours, 1);
    assert.equal(res.body.dossier.bloque, 0);
    assert.equal(res.body.dossier.lieu, 'Chez Labcare');
  } finally {
    await srv.close();
  }
});

test('échantillon à refaire à l\u2019étape 5 : l\u2019équipe retourne à domicile (lieu inchangé)', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Avec prélèvement', lieu: 'À domicile' });
    await toStep(srv, d, 5);
    await signalAs(srv, 'biologiste', d.id, 'echantillon');
    await srv.loginAs('secretariat');
    const res = await srv.api('POST', '/api/dossiers/' + d.id + '/reprogram', { date_rdv: dansNJours(3) });
    assert.equal(res.status, 200, `reprogrammer -> ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.dossier.etape_en_cours, 1);
    assert.equal(res.body.dossier.bloque, 0);
    assert.equal(res.body.dossier.lieu, 'À domicile');
  } finally {
    await srv.close();
  }
});

test('reprogrammer refuse : date passée, autre rôle, dossier non bloqué', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Avec prélèvement' });
    await toStep(srv, d, 3);
    await signalAs(srv, 'intervention', d.id, 'absent');
    // Date dans le passé.
    await srv.loginAs('secretariat');
    assert.equal((await srv.api('POST', '/api/dossiers/' + d.id + '/reprogram', { date_rdv: '2020-01-01' })).status, 400);
    // Seul le Secrétariat peut reprogrammer.
    await srv.loginAs('intervention');
    assert.equal((await srv.api('POST', '/api/dossiers/' + d.id + '/reprogram', { date_rdv: dansNJours(2) })).status, 403);
    // Un dossier non bloqué ne peut pas être reprogrammé.
    await srv.loginAs('secretariat');
    const frais = await srv.createParticulier();
    assert.equal((await srv.api('POST', '/api/dossiers/' + frais.id + '/reprogram', { date_rdv: dansNJours(2) })).status, 400);
    // Le dossier bloqué n'a pas changé.
    const after = await getDossier(srv, d.id);
    assert.equal(after.bloque, 1);
    assert.equal(after.etape_en_cours, 3);
  } finally {
    await srv.close();
  }
});
