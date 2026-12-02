# Refaire Superpowers sur la référence V2 FINAL — Design

Date : 2026-11-29
Auteur : ISAAC, à la demande d'Hervé (« voila le fichier reference mise a jour. nous allons travailler avec lui; refait le superpowers »)
Source : Superpowers v7.0.2, Jesse Vincent, https://github.com/obra/superpowers
Copie locale : `~/workspace/superpowers/`, skill ISAAC : `~/workspace/custom-skills/superpowers/SKILL.md`
Référence : `~/workspace/user/files/V2_FINAL_0_nfo6.rar` (15 083 443 o), copie de travail : `~/workspace/labcare/code-v2-ref/`
Documents de référence : `~/workspace/labcare/reference-v2-final/`

## Ce qu'Hervé veut, et pourquoi

Hervé a envoyé son dossier V2 FINAL, la version de Labcare qui tourne sur son PC, et veut qu'on travaille avec lui, en refaisant Superpowers dessus.

Pourquoi : depuis le 27 novembre, le code a avancé sur deux lignes en parallèle — la ligne ISAAC et la ligne Claude Code sur son PC — et les deux ne font plus la même chose. Il faut réunir les deux lignes en une seule, qui respecte ses décisions, et la protéger par des tests.

## État actuel, vérifié le 2026-11-29

- La référence est le dossier V2 FINAL de son PC : code labcare-v2 + 6 documents (27 nov 06:53) + sa vraie base de données (27 nov 20:21).
- Sa vraie base n'a pas été extraite, pas été copiée, pas été touchée. Les tests utilisent toujours une base vide temporaire.
- La référence contient du travail de Claude Code que la ligne ISAAC n'a pas :
  - Reprogrammation refaite (`/reprogram`, repart à l'étape 2 « RDV confirmé », échantillon aussi reprogrammable, date pas dans le passé, lieu modifiable, note facultative, prévient le Secrétariat et l'Équipe).
  - Fonction / Poste obligatoire (400 si vide, « À compléter » pour les anciens comptes, fonctions détaillées : Direction, Secrétaire médicale…).
  - Rôles en cases à cocher visibles (vérifié par la revue du 29 nov. : le CSS du menu déroulant est mort, sans effet ; le formulaire utilise `fieldset.roles-choice`).
- La ligne ISAAC contient du travail que la référence n'a pas :
  - Correction C1 (un champ obligatoire ne peut plus être effacé par une modification).
  - Base de tests, 10 tests, 10/10 verts.
  - Polissage du tableau de bord (/unslop, 10 retouches).
- Les 6 documents de la référence datent du 27 nov 06:53, avant la reprogrammation : ils sont plus anciens que ceux d'ISAAC.
- Le premier Superpowers (ce matin, sur la ligne ISAAC) a produit : design, plan, revue (1 Critique C1, 5 Importants, 11 Mineurs), correction C1, base de tests. Ces documents sont dans `~/workspace/labcare/code-v2/docs/superpowers/`.

## Décisions d'Hervé, 2026-11-29 13:25

- **Reprogrammation : étape 1 (RDV pris).** La version étape 2 de Claude Code est ramenée à l'étape 1. C'est sa décision du 27 novembre, confirmée aujourd'hui.
- **Fonction / Poste : obligatoire.** La version de la référence est gardée, la version facultative d'ISAAC est abandonnée.

## Buts

1. Une seule ligne de code : la référence, alignée sur les deux décisions ci-dessus, avec le meilleur des deux lignes (C1, tests, polissage d'ISAAC ; fonction obligatoire et extras de reprogrammation de la référence).
2. Les règles verrouillées du PRD final sont protégées par des tests : parcours, validation, délais 48h / 72h, Admin, exceptions par étape, reprogrammation à l'étape 1.
3. Les 6 documents sont remis à jour sur la référence, puis les PDF régénérés.
4. Aucun zip n'est envoyé sans vérification fraîche et sans l'autorisation d'Hervé (règle du 22 novembre, inchangée).

## Non-buts

- Ne pas toucher à la vraie base de données d'Hervé.
- Ne pas changer les décisions verrouillées (parcours, rôles, délais, pas de 2FA, pas de SMTP pour l'instant).
- Ne pas ajouter de contenu médical, ni d'accès patient.
- Ne pas envoyer de zip, ne pas pousser sur GitHub, sans l'autorisation d'Hervé.
- Ne pas décider seul du cas de l'échantillon à refaire (étapes 4-5) : la revue le signale, Hervé tranche.

## Ce qui ferait échouer ce travail

- Changer le code qui marche sans test qui prouve le changement.
- Dire « c'est vérifié » sans avoir lancé la vérification.
- Envoyer un zip sans le feu vert d'Hervé.
- Écraser le travail de Claude Code sans le comparer d'abord.

## Approche

La même que ce matin (approche C) : tests d'abord pour protéger les règles verrouillées, puis corrections une par une, revue avant chaque suite.

Concrètement :
1. Brainstorming : fait — les deux décisions sont tranchées par Hervé.
2. Plan écrit : ce document et le plan qui l'accompagne, petites tâches de 2 à 5 minutes, avec le fichier exact et le test exact pour chaque tâche.
3. Test d'abord (TDD) : on écrit le test, on le voit échouer, puis on écrit le code minimum.
4. Vérification avant de dire « c'est fini » : on lance les tests et le serveur, on lit le résultat.
5. Revue : un réviseur frais relit la référence avant les corrections, puis relit chaque correction.
6. Fin : on montre à Hervé ce qui a changé, et on attend son feu vert avant d'envoyer le zip.

## Ce qui est décidé, ce qui reste à Hervé

Décidé par Hervé : travailler avec la référence V2 FINAL ; refaire Superpowers dessus ; reprogrammation à l'étape 1 ; fonction obligatoire.
À Hervé : valider ce design et le plan, trancher le cas de l'échantillon si la revue le recommande, puis valider chaque correction avant l'envoi du zip.

## Fichiers

- Ce design : `docs/superpowers/specs/2026-11-29-refaire-superpowers-reference-design.md`
- Le plan : `docs/superpowers/plans/2026-11-29-refaire-superpowers-reference-plan.md`
- La revue : `docs/superpowers/reviews/2026-11-29-refaire-superpowers-reference-revue.md`
- La copie de travail : `~/workspace/labcare/code-v2-ref/` (la ligne ISAAC reste intacte dans `~/workspace/labcare/code-v2/`)
- Les skills : `~/workspace/superpowers/skills/` (15 skills, originaux non modifiés)
