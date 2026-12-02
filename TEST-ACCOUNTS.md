# Labcare V2 — Comptes de test (données fictives)

> **Données fictives, à ne jamais partager hors de l'équipe.**
> Ces comptes n'existent qu'en développement (base de test). En
> production, la page de connexion ne les affiche pas et la route
> `/api/test-accounts` répond 404.

Les mots de passe sont simples et lisibles, pour le test uniquement.

La **fonction** est le poste réel (information) ; les **rôles** sont ce que
la personne peut faire dans l'application. Exemple : Paul est infirmier,
avec deux rôles.

| Nom complet | Fonction / poste | Rôle(s) dans l'application | E-mail | Mot de passe |
|---|---|---|---|---|
| Boni Didier | Direction | Administrateur | boni.didier1988@gmail.com | Labcare2026Admin |
| Awa Coulibaly | Secrétaire médicale | Secrétariat / Accueil | secretariat@labcare-test.ci | Labcare2026Accueil |
| Fatou Traoré | Agent d'accueil | Secrétariat / Accueil | fatou@labcare-test.ci | Labcare2026Fatou |
| Koffi Yao | Infirmier préleveur | Équipe d'intervention | intervention@labcare-test.ci | Labcare2026Equipe |
| Serge Kouassi | Technicien de laboratoire | Technicien de biologie médicale | technicien@labcare-test.ci | Labcare2026Labo |
| Dr Marie Koné | Médecin biologiste | Médecin Biologiste | biologiste@labcare-test.ci | Labcare2026Biologiste |
| Dr Jean Bamba | Médecin généraliste | Médecin résident | resident@labcare-test.ci | Labcare2026Resident |
| Paul N'Guessan | Infirmier polyvalent | Équipe d'intervention + Secrétariat / Accueil | paul@labcare-test.ci | Labcare2026Cumul |

## Dossiers de test

16 dossiers fictifs (codes LC-2026-0001 à LC-2026-0016) couvrant les
3 parcours (Particulier, Entreprise, Campagnes) et les 3 types
(Avec prélèvement, Sans prélèvement, Les deux), dont 2 bloqués visibles
en premier :

- **LC-2026-0007** — Particulier, Avec prélèvement, étape 4, en retard
  (délai de 48 h dépassé → « Bloqué — Résultat en retard »).
- **LC-2026-0013** — Entreprise, étape 5, exception « Échantillon à
  refaire / non conforme ».
