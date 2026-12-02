// Champs du tableau de bord ajoutés pour le nouveau style
// (Dashboard 15) : createdByDay (courbe des créations sur 7 jours)
// et onTimePct (part des dossiers dans leur délai, jauge).
'use strict';

const assert = require('node:assert');
const { test } = require('node:test');
const { startTestServer } = require('./helpers');

test('dashboard : createdByDay (7 jours) et onTimePct', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  await srv.loginAs('admin');
  const res = await srv.api('GET', '/api/dashboard');
  assert.equal(res.status, 200);
  const d = res.body;
  // Les anciens champs sont toujours là.
  assert.ok(d.totals && typeof d.totals.total === 'number');
  assert.equal(typeof d.late, 'number');
  // createdByDay : 7 entrées, du plus ancien au plus récent.
  assert.equal(d.createdByDay.length, 7);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(d.createdByDay[6].date, today);
  for (let i = 1; i < 7; i++) {
    assert.ok(d.createdByDay[i].date > d.createdByDay[i - 1].date, 'dates dans l’ordre');
    assert.equal(typeof d.createdByDay[i].count, 'number');
  }
  // Tous les dossiers de test ont été créés dans les 7 derniers jours :
  // la somme des 7 jours vaut le total.
  const sum = d.createdByDay.reduce((a, x) => a + x.count, 0);
  assert.equal(sum, d.totals.total);
  // onTimePct = dossiers pas en retard / total (arrondi).
  const expected = d.totals.total ? Math.round(((d.totals.total - d.late) / d.totals.total) * 100) : 100;
  assert.equal(d.onTimePct, expected);
  assert.ok(d.onTimePct >= 0 && d.onTimePct <= 100);
});

test('dashboard : un dossier créé aujourd’hui compte dans le jour du jour', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  await srv.loginAs('secretariat');
  const before = await srv.api('GET', '/api/dashboard');
  // Le Secrétariat ne voit pas le tableau de bord : on repasse Admin.
  assert.equal(before.status, 403);
  await srv.createParticulier({ nom: 'Test Aujourd’hui' });
  await srv.loginAs('admin');
  const res = await srv.api('GET', '/api/dashboard');
  assert.equal(res.status, 200);
  const today = res.body.createdByDay[6];
  assert.ok(today.count >= 1, 'au moins le dossier créé à l’instant');
  const sum = res.body.createdByDay.reduce((a, x) => a + x.count, 0);
  assert.equal(sum, res.body.totals.total);
});
