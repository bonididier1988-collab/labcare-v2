// Délais de résultats et dossier en retard (Tâche 2 du plan Superpowers).
// PRD final §10 : Particulier 48 h, Examen long 72 h, Entreprise 3-49
// personnes 1 semaine, 50 et plus 2 semaines, 1-2 personnes 48 h.
// Le délai part de la fin de l'étape 3. Un dossier en retard reste bloqué
// tant que la validation (étape 5) n'est pas faite.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

const HOUR = 60 * 60 * 1000;

async function advanceAs(srv, role, id) {
  await srv.loginAs(role);
  const res = await srv.api('POST', '/api/dossiers/' + id + '/advance', {});
  assert.equal(res.status, 200, `avancer en ${role} -> ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body.dossier;
}

async function getDossier(srv, id) {
  const res = await srv.api('GET', '/api/dossiers/' + id);
  assert.equal(res.status, 200);
  return res.body.dossier;
}

async function toStep3(srv, d) {
  await advanceAs(srv, 'secretariat', d.id);
  await advanceAs(srv, 'secretariat', d.id);
  return advanceAs(srv, 'intervention', d.id);
}

function assertDelai(d, heures, message) {
  const diff = d.date_limite_resultat - d.fin_interventions;
  assert.ok(
    Math.abs(diff - heures * HOUR) < 90 * 1000,
    `${message} : délai attendu ${heures} h, reçu ${Math.round(diff / HOUR * 100) / 100} h`
  );
}

test('délai particulier : 48 h, et 72 h avec Examen long', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const d = await srv.createParticulier({ type_dossier: 'Avec prélèvement' });
    assertDelai(await toStep3(srv, d), 48, 'particulier');
    await srv.loginAs('secretariat');
    const long = await srv.createParticulier({ type_dossier: 'Avec prélèvement', examen_long: true });
    assertDelai(await toStep3(srv, long), 72, 'particulier examen long');
  } finally {
    await srv.close();
  }
});

test('délai entreprise : 48 h (1-2 pers.), 1 semaine (3-49), 2 semaines (50+)', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    const petite = await srv.createEntreprise({ effectif_prevu: 2 });
    assertDelai(await toStep3(srv, petite), 48, 'entreprise 2 personnes');
    await srv.loginAs('secretariat');
    const moyenne = await srv.createEntreprise({ effectif_prevu: 25 });
    assertDelai(await toStep3(srv, moyenne), 7 * 24, 'entreprise 25 personnes');
    await srv.loginAs('secretariat');
    const grande = await srv.createEntreprise({ effectif_prevu: 60 });
    assertDelai(await toStep3(srv, grande), 14 * 24, 'entreprise 60 personnes');
  } finally {
    await srv.close();
  }
});

test('dossier en retard : bloqué à l\u2019étape 4, rebloqué à l\u2019étape 5, débloqué par la validation', async () => {
  const srv = await startTestServer();
  try {
    await srv.loginAs('secretariat');
    // Dossier de test « Aya Koffi » (LC-2026-0007) : délai dépassé depuis 24 h.
    const list = await srv.api('GET', '/api/dossiers?limit=50');
    assert.equal(list.status, 200);
    const late = list.body.dossiers.find((x) => x.code === 'LC-2026-0007');
    assert.ok(late, 'le dossier LC-2026-0007 doit exister dans les données de test');
    assert.equal(late.etape_en_cours, 4);
    assert.equal(late.bloque, 1);
    assert.equal(late.exception, 'resultat_retard');
    // Le Technicien valide l'étape 4 : le dossier passe à l'étape 5…
    const step5 = await advanceAs(srv, 'technicien', late.id);
    assert.equal(step5.etape_en_cours, 5);
    // …mais comme le délai est toujours dépassé, il se rebloque à l'étape 5.
    const relist = await srv.api('GET', '/api/dossiers?limit=50');
    const reblocked = relist.body.dossiers.find((x) => x.code === 'LC-2026-0007');
    assert.equal(reblocked.bloque, 1);
    assert.equal(reblocked.exception, 'resultat_retard');
    assert.equal(reblocked.etape_en_cours, 5);
    // Le Médecin biologiste valide l'étape 5 : le dossier se débloque.
    const step6 = await advanceAs(srv, 'biologiste', late.id);
    assert.equal(step6.etape_en_cours, 6);
    assert.equal(step6.bloque, 0);
    assert.equal(step6.exception, null);
  } finally {
    await srv.close();
  }
});
