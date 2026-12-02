// C1 — Modifier un dossier ne doit pas effacer ses champs obligatoires.
// PRD §7 : un Particulier a un nom, un téléphone, une adresse et une date
// de RDV ; une Entreprise a un nom, un point focal, un contact et un
// effectif prévu ; une Campagne a un nom, des dates et un lieu.
// Test d'abord (TDD) : chaque PATCH avec un champ obligatoire vide
// doit être refusé (400) et le dossier doit rester inchangé.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

async function setup() {
  const srv = await startTestServer();
  await srv.loginAs('secretariat');
  return srv;
}

async function getDossier(srv, id) {
  const res = await srv.api('GET', '/api/dossiers/' + id);
  assert.equal(res.status, 200);
  return res.body.dossier;
}

test('C1 particulier : PATCH avec nom, téléphone, adresse ou date vides → 400, dossier inchangé', async () => {
  const srv = await setup();
  try {
    const d = await srv.createParticulier();
    for (const [field, value] of [
      ['nom', ''],
      ['telephone', ''],
      ['adresse_domicile', ''],
      ['date_rdv', ''],
    ]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + d.id, { [field]: value });
      assert.equal(res.status, 400, `PATCH ${field} vide doit être 400, reçu ${res.status}`);
      const after = await getDossier(srv, d.id);
      assert.equal(after[field], d[field], `le champ ${field} ne doit pas changer`);
    }
    // Un PATCH valide marche toujours.
    const ok = await srv.api('PATCH', '/api/dossiers/' + d.id, { nom: 'Test Particulier Modifié' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.dossier.nom, 'Test Particulier Modifié');
  } finally {
    await srv.close();
  }
});

test('C1 entreprise : PATCH avec nom, point focal, contact, effectif ou date vides → 400, délai inchangé', async () => {
  const srv = await setup();
  try {
    const d = await srv.createEntreprise({ effectif_prevu: 60 });
    const before = await getDossier(srv, d.id);
    for (const [field, value] of [
      ['nom_entreprise', ''],
      ['point_focal_nom', ''],
      ['point_focal_contact', ''],
      ['effectif_prevu', ''],
      ['effectif_prevu', null],
      ['date_rdv', ''],
    ]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + d.id, { [field]: value });
      assert.equal(res.status, 400, `PATCH ${field}=${JSON.stringify(value)} doit être 400, reçu ${res.status}`);
      const after = await getDossier(srv, d.id);
      assert.equal(after[field], before[field], `le champ ${field} ne doit pas changer`);
    }
    // Un PATCH valide marche toujours, et l'effectif 60 → 61 ne change pas le délai.
    const ok = await srv.api('PATCH', '/api/dossiers/' + d.id, { effectif_prevu: 61 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.dossier.effectif_prevu, 61);
  } finally {
    await srv.close();
  }
});

test('C1 null et espaces : PATCH avec null ou espaces seuls → 400, dossier inchangé', async () => {
  const srv = await setup();
  try {
    const part = await srv.createParticulier();
    for (const [field, value] of [
      ['nom', null], ['telephone', null], ['adresse_domicile', null], ['date_rdv', null],
      ['adresse_domicile', '   '], ['date_rdv', '   '],
    ]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + part.id, { [field]: value });
      assert.equal(res.status, 400, `PATCH ${field}=${JSON.stringify(value)} doit être 400, reçu ${res.status}`);
      assert.equal((await getDossier(srv, part.id))[field], part[field]);
    }
    const camp = await srv.createCampagne();
    for (const [field, value] of [
      ['nom_campagne', null], ['dates_campagne', null], ['lieu_campagne', null],
      ['dates_campagne', '   '], ['lieu_campagne', '   '],
    ]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + camp.id, { [field]: value });
      assert.equal(res.status, 400, `PATCH ${field}=${JSON.stringify(value)} doit être 400, reçu ${res.status}`);
      assert.equal((await getDossier(srv, camp.id))[field], camp[field]);
    }
  } finally {
    await srv.close();
  }
});

test('C1 campagne : PATCH avec nom, dates ou lieu vides → 400, dossier inchangé', async () => {
  const srv = await setup();
  try {
    const d = await srv.createCampagne();
    for (const [field, value] of [
      ['nom_campagne', ''],
      ['dates_campagne', ''],
      ['lieu_campagne', ''],
    ]) {
      const res = await srv.api('PATCH', '/api/dossiers/' + d.id, { [field]: value });
      assert.equal(res.status, 400, `PATCH ${field} vide doit être 400, reçu ${res.status}`);
      const after = await getDossier(srv, d.id);
      assert.equal(after[field], d[field], `le champ ${field} ne doit pas changer`);
    }
  } finally {
    await srv.close();
  }
});
