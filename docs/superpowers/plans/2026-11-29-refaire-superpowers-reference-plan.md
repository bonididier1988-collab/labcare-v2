# Refaire Superpowers sur la référence V2 FINAL — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Réunir les deux lignes de Labcare V2 en une seule — la référence V2 FINAL, alignée sur les décisions d'Hervé (reprogrammation à l'étape 1, fonction obligatoire), avec la correction C1, les tests et le polissage du tableau de bord — puis mettre les documents à jour.

**Architecture:** Travail sur la copie `~/workspace/labcare/code-v2-ref/` (la ligne ISAAC dans `~/workspace/labcare/code-v2/` reste intacte). Tests boîte noire HTTP contre le serveur réel, base de test fraîche à chaque lancement, aucune nouvelle dépendance (Node 24 a déjà `node:test`). La correction C1 et le polissage sont portés depuis la ligne ISAAC, où ils sont déjà vérifiés.

**Tech Stack:** Node 24.22.1, Express 4, SQLite (sql.js), `node:test` + `node:assert/strict`, `fetch` natif.

**Spec:** `docs/superpowers/specs/2026-11-29-refaire-superpowers-reference-design.md` et `~/workspace/labcare/PRD-Labcare-final.md`

## Global Constraints

- Ne jamais changer une décision verrouillée du PRD final (parcours, rôles, délais, pas de 2FA, pas de SMTP).
- Reprogrammation : retour à l'étape 1 (RDV pris), décision d'Hervé du 2026-11-29.
- Fonction / Poste : obligatoire, décision d'Hervé du 2026-11-29.
- Ne jamais exposer de contenu médical, ne jamais ouvrir l'app aux patients.
- Ne jamais utiliser la vraie base de données d'Hervé : base de test vide seulement, jamais dans `data/`.
- Ne jamais envoyer de zip ni pousser sur GitHub sans l'autorisation d'Hervé.
- Chaque tâche : test écrit d'abord, vu échouer, puis code minimum, puis test vu passer.
- Chaque tâche : revue par un réviseur frais avant de passer à la suivante.

## Review Focus

- Un dossier reprogrammé qui repart à l'étape 2 au lieu de l'étape 1 : il doit repartir à l'étape 1, débloqué, avec la nouvelle date.
- Un compte créé sans fonction, ou une modification qui vide la fonction : elle doit être refusée avec 400.
- Une modification qui efface un champ obligatoire (nom, effectif, date) : elle doit être refusée avec 400, dossier inchangé.
- Un Admin qui essaie de faire avancer une étape : il doit être refusé avec 403.
- Une exception signalée hors de son étape : elle doit être refusée.

---

### Task 1: Base de tests sur la référence

**Files:**
- Modify: `package.json`
- Create: `tests/helpers.js`
- Test: `tests/helpers.test.js`

**Interfaces:**
- Consumes: rien (la base de la ligne ISAAC, `~/workspace/labcare/code-v2/tests/helpers.js`, sert de modèle, mais on l'adapte : la référence a `/reprogram`, pas `/reschedule`)
- Produces: `startTestServer()` qui démarre le serveur de la référence sur un port libre avec une base vide, et `loginAs(role)` qui rend un cookie de session.

- [ ] **Step 1: Write the failing test**
```js
test('le serveur de test démarre et répond sur /api/me', async () => {
  const { base, close } = await startTestServer();
  const res = await fetch(base + '/api/me');
  assert.equal(res.status, 401);
  await close();
});
```
- [ ] **Step 2: Run test to verify it fails**
Run: `npm test`
Expected: FAIL, `startTestServer is not defined`
- [ ] **Step 3: Implement `startTestServer()` dans `tests/helpers.js`, et ajouter `"test": "node --test"` dans `package.json`** (sans `tests/` : Node 24.22.1 refuse `node --test tests/` avec « Cannot find module »)
Le serveur démarre avec une base vide en mémoire / dans un dossier temporaire, jamais dans `data/`.
- [ ] **Step 4: Run test to verify it passes**
Run: `npm test`
Expected: PASS
- [ ] **Step 5: Commit**

### Task 2: Tests des règles verrouillées

**Files:**
- Test: `tests/parcours.test.js`
- Test: `tests/droits.test.js`
- Test: `tests/delais.test.js`
- Test: `tests/exceptions.test.js`

**Interfaces:**
- Consumes: `startTestServer()`, `loginAs()` de la tâche 1
- Produces: preuve que la référence respecte déjà les règles verrouillées : Particulier 1-2-3-4-5-6 avec prélèvement et 1-2-3-5-6 sans ; Entreprise 1-8 et 1-2-3-5-6-7-8 ; Campagne 1-2-3-4 ; validation (étape 5) obligatoire partout ; Admin refusé (403) quand il avance une étape ; délais 48h / 72h Examen long / 1 semaine / 2 semaines ; dossier en retard bloqué tant que l'étape 5 n'est pas validée ; exception hors de son étape refusée.

- [ ] **Step 1: Write the failing tests** (un fichier par thème, noms de tests en français, valeurs exactes du PRD)
- [ ] **Step 2: Run tests to verify they fail**
Run: `npm test`
Expected: FAIL, aides de création de dossier manquantes
- [ ] **Step 3: Implement les aides de création de dossier dans `tests/helpers.js` seulement, aucun changement dans `server.js` si les règles marchent déjà**
- [ ] **Step 4: Run tests to verify they pass**
Run: `npm test`
Expected: PASS
- [ ] **Step 5: Commit**

### Task 3: Revue de code de la référence

**Files:**
- Create: `docs/superpowers/reviews/2026-11-29-refaire-superpowers-reference-revue.md`
- Modify: rien

**Interfaces:**
- Consumes: tâches 1 et 2, le design, le PRD final
- Produces: liste des problèmes par gravité (Critique / Important / Mineur), avec le fichier et la ligne exacts ; les points déjà connus (C1, I1, I2, I3, I4) sont vérifiés sur la référence au lieu d'être redécouverts.

- [ ] **Step 1: Lancer un réviseur frais (subagent) avec le skill `requesting-code-review`, sur `~/workspace/labcare/code-v2-ref/`**
- [ ] **Step 2: Vérifier que le rapport liste chaque problème avec son fichier, sa ligne et sa gravité**
- [ ] **Step 3: Classer : Critique d'abord, puis Important, puis Mineur — et noter la question de l'échantillon à refaire (étapes 4-5) pour Hervé**
- [ ] **Step 4: Commit**

### Task 4: Correction C1 (champs obligatoires effaçables)

**Files:**
- Modify: `server.js` (route PATCH `/api/dossiers/:id`)
- Test: `tests/c1.test.js`

**Interfaces:**
- Consumes: rapport de la tâche 3, correction déjà vérifiée dans la ligne ISAAC (`~/workspace/labcare/code-v2/server.js`, revue `2026-11-29-revue-c1.md`)
- Produces: PATCH refuse un champ obligatoire vide/null/espaces (400, dossier inchangé) — nom, téléphone, adresse, lieu, date RDV, type de dossier, effectif, nom/dates/lieu campagne ; le type vide ne contourne plus le verrou après l'étape 3 ; le formulaire a `required` + `checkValidity` avant l'envoi.

- [ ] **Step 1: Write the failing test**
```js
test('PATCH refuse de vider le nom du dossier', async () => {
  const res = await patchDossier(id, { nom: '   ' });
  assert.equal(res.status, 400);
  assert.equal((await getDossier(id)).nom, 'Awa Coulibaly');
});
test('PATCH refuse de vider l\u2019effectif d\u2019une entreprise de 60 personnes', async () => {
  const res = await patchDossier(id, { effectif_prevu: null });
  assert.equal(res.status, 400);
});
```
- [ ] **Step 2: Run test to verify it fails**
Run: `npm test tests/c1.test.js`
Expected: FAIL, PATCH accepte (200) et efface le champ
- [ ] **Step 3: Implement la vérification du dossier complet après fusion dans `server.js` (porter la correction de la ligne ISAAC, adaptée à la référence)**
- [ ] **Step 4: Run test to verify it passes**
Run: `npm test tests/c1.test.js`
Expected: PASS
- [ ] **Step 5: Commit**

### Task 5: Reprogrammation à l'étape 1

**Files:**
- Modify: `server.js` (route `/reprogram`, permissions, `EXCEPTIONS`)
- Modify: `public/app.js`, `public/index.html` (bouton et fenêtre « Reprogrammer le RDV »)
- Test: `tests/reprogrammation.test.js`

**Interfaces:**
- Consumes: rapport de la tâche 3, décision d'Hervé (étape 1)
- Produces: la route `/reprogram` renvoie le dossier à l'étape 1 (RDV pris), débloqué, exception effacée, nouvelle date enregistrée, historique gardé ; on garde les extras de la référence — date pas dans le passé, lieu modifiable pour un particulier, note facultative, notification au Secrétariat et à l'Équipe ; la reprogrammation reste limitée aux exceptions de l'étape 3 (prélèvement impossible, patient absent à domicile, patient absent à Labcare) ; l'échantillon (étapes 4-5) reste en « Reprendre », sauf si Hervé tranche autrement après la revue.

- [ ] **Step 1: Write the failing test**
```js
test('reprogrammer un dossier bloqué à l\u2019étape 3 le renvoie à l\u2019étape 1', async () => {
  const res = await reprogram(id, { date_rdv: '2026-12-05' });
  assert.equal(res.status, 200);
  assert.equal((await getDossier(id)).etape_en_cours, 1);
  assert.equal((await getDossier(id)).bloque, 0);
});
test('reprogrammer avec une date dans le passé est refusé', async () => {
  assert.equal((await reprogram(id, { date_rdv: '2026-11-01' })).status, 400);
});
test('l\u2019Équipe ne peut pas reprogrammer', async () => {
  assert.equal((await reprogramAs('intervention', id, { date_rdv: '2026-12-05' })).status, 403);
});
```
- [ ] **Step 2: Run test to verify it fails**
Run: `npm test tests/reprogrammation.test.js`
Expected: FAIL, le dossier repart à l'étape 2
- [ ] **Step 3: Implement le retour à l'étape 1 dans `server.js` (changer `backTo = 2` en `1`, garder date/lieu/note/notifications ; limiter aux 3 exceptions de l'étape 3) et mettre à jour le bouton et la fenêtre dans `public/app.js` et `public/index.html`**
- [ ] **Step 4: Run test to verify it passes**
Run: `npm test tests/reprogrammation.test.js`
Expected: PASS
- [ ] **Step 5: Commit**

### Task 6: Fonction / Poste obligatoire, vérifiée par des tests

**Files:**
- Test: `tests/fonction.test.js`
- Modify: `public/app.js`, `public/index.html` seulement si un test prouve un manque

**Interfaces:**
- Consumes: implémentation déjà présente dans la référence (POST et PATCH `/api/users`, 400 si fonction vide ; « À compléter » pour les anciens comptes)
- Produces: preuve qu'un compte sans fonction est refusé (400), qu'une modification qui vide la fonction est refusée (400), et que la fonction s'affiche dans la liste des utilisateurs.

- [ ] **Step 1: Write the failing test**
```js
test('créer un compte sans fonction est refusé', async () => {
  assert.equal((await createUser({ fonction: '' })).status, 400);
});
test('vider la fonction d\u2019un compte existant est refusé', async () => {
  assert.equal((await patchUser(id, { fonction: '  ' })).status, 400);
});
```
- [ ] **Step 2: Run test to verify it fails**
Run: `npm test tests/fonction.test.js`
Expected: FAIL si la route accepte, PASS si la référence l'interdit déjà (alors le test protège la règle, on passe à l'étape 4)
- [ ] **Step 3: Implement seulement si un test échoue — sinon, rien à changer dans `server.js`**
- [ ] **Step 4: Run test to verify it passes**
Run: `npm test tests/fonction.test.js`
Expected: PASS
- [ ] **Step 5: Commit**

### Task 7: Polissage du tableau de bord (/unslop, porté depuis la ligne ISAAC)

**Files:**
- Modify: `public/app.js`, `public/index.html`, `public/styles.css`
- Test: vérification visuelle par captures d'écran (Playwright), pas de test automatisé

**Interfaces:**
- Consumes: les 10 retouches déjà vérifiées dans la ligne ISAAC (`~/workspace/labcare/code-v2/`, 2026-11-29)
- Produces: les mêmes 10 retouches sur la référence — pluriels corrects, sous-titres des chiffres homogènes, « Cliquer pour… » dit une seule fois, anneau avec le total au centre sans légende, une seule échelle de barres, lignes d'étape à hauteur égale, pilules à 14px, pas de soulèvement au survol, pas d'effet brillant, icône cloche en ligne.

- [ ] **Step 1: Porter les 10 retouches depuis la ligne ISAAC dans `public/app.js`, `public/index.html`, `public/styles.css`**
- [ ] **Step 2: Vérifier par captures d'écran en Admin (tableau de bord complet, puis détail)**
Run: serveur temporaire + Playwright, comme le 2026-11-29
Expected: les captures montrent les 10 retouches, sans régression
- [ ] **Step 3: Run the full suite**
Run: `npm test`
Expected: PASS, 0 échec
- [ ] **Step 4: Commit**

### Task 8: Documents remis à jour

**Files:**
- Modify: `~/workspace/labcare/PRD-Labcare-final.md` (référence), `~/workspace/labcare/documents/02-TRD-Labcare.md`, `03-AppFlow-Labcare.md`, `04-UI-UX-Design-Labcare.md`, `05-Backend-Schema-Labcare.md`, `06-Implementation-Plan-Labcare.md`
- Create: les PDF régénérés

**Interfaces:**
- Consumes: tâches 4, 5, 6, 7
- Produces: PRD et documents alignés sur la référence réunie — reprogrammation à l'étape 1, fonction obligatoire, correction C1, tests, polissage du tableau de bord — avec une ligne d'historique datée du 2026-11-29.

- [ ] **Step 1: Mettre à jour le PRD (§8.1 fonction obligatoire, §10 reprogrammation étape 1, §16 point 5, historique) et les 5 documents**
- [ ] **Step 2: Régénérer les PDF et vérifier le nombre de pages et les mentions du 29 novembre 2026**
- [ ] **Step 3: Commit**

### Task 9: Vérification finale et feu vert d'Hervé

**Files:**
- Modify: rien, sauf les corrections Critique / Important restantes de la revue.

**Interfaces:**
- Consumes: toutes les tâches 1 à 8
- Produces: suite verte complète, rapport de revue appliqué, zip prêt mais non envoyé.

- [ ] **Step 1: Run the full suite**
Run: `npm test`
Expected: tous les tests passent, sortie propre, 0 échec.
- [ ] **Step 2: Corriger les problèmes Critique, puis Important, restants de la revue — un par un, test d'abord**
- [ ] **Step 3: Run the full suite again**
Run: `npm test`
Expected: PASS, 0 échec.
- [ ] **Step 4: Montrer le rapport à Hervé, attendre son feu vert avant tout zip**
- [ ] **Step 5: Commit**

## Après ce plan

Chaque correction de l'équipe du 27 novembre passera par le même parcours : brainstorming, plan, test d'abord, code, vérification, revue, puis feu vert d'Hervé avant le zip.
