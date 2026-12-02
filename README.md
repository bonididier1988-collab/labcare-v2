# Labcare V2 — Refonte de l'application interne de suivi des dossiers

Application web interne de Labcare : suivre le parcours d'un dossier, de
l'appel pour un rendez-vous jusqu'à la remise au patient. Aucune
information médicale n'est exposée dans l'application : elle ne suit que
le parcours opérationnel, avec une notification quand le résultat est
disponible.

## Parcours (PRD final)

- **Particulier — 6 étapes** : 1. RDV pris — Secrétariat/Accueil ;
  2. RDV confirmé — Secrétariat/Accueil ; 3. Prélèvement ou Examen
  effectué — Équipe d'intervention ; 4. Au laboratoire pour analyse —
  Technicien de biologie médicale ; 5. Pour validation — Médecin
  biologiste ; 6. Résultats délivrés — Médecin résident.
- **Entreprise — 8 étapes** : les mêmes étapes 1 à 5, puis 6. Compilations
  des résultats — Secrétariat/Accueil ; 7. Rapport — Médecin résident ;
  8. Résultats délivrés — Médecin résident.
- **Campagnes (sensibilisation et dépistage) — 4 étapes** : 1. Prise de RDV ;
  2. RDV confirmé ; 3. Intervention — Équipe d'intervention ;
  4. Rapport — Médecin résident.

Type de dossier (choisi au RDV) : **Avec prélèvement** et **Les deux**
passent par les étapes 4 et 5 ; **Sans prélèvement** saute l'étape 4.
La validation (étape 5) est obligatoire dans tous les parcours
(décision du 25 novembre 2026).

## Rôles

Secrétariat / Accueil · Équipe d'intervention (étape 3) · Technicien de
biologie médicale (étape 4) · Médecin Biologiste · Médecin résident · un
seul Administrateur (Hervé, Boni Didier), qui consulte tout mais ne crée,
ne modifie et ne fait avancer aucun dossier.

**Fonction / poste ≠ rôle dans l'application (27 novembre 2026).** Chaque
compte a une **fonction** (le métier réel : « Secrétaire médicale »,
« Infirmier préleveur »… texte libre, obligatoire, information seulement)
et un ou plusieurs **rôles** (les étapes qu'il peut valider). Le formulaire
« Ajout d'un compte » sépare « 1. Identité et poste » et « 2. Accès à
l'application » ; chaque rôle y affiche les étapes qu'il valide. Exemple :
un infirmier (fonction) qui prend aussi les rendez-vous a les rôles Équipe
d'intervention et Secrétariat / Accueil. Les comptes créés avant cette date
s'affichent « À compléter » jusqu'à ce que l'Admin renseigne leur fonction
(bouton « Modifier »).

Chaque étape n'est validée que par le rôle de cette étape.

### Qui agit, et quand (règles de cohérence, 27 novembre 2026)

Une seule règle, dans `server.js` (`permissionsFor`, `actionRoles`), sert à
la fois aux boutons, aux refus du serveur et à la ligne « À faire par » des
cartes : un bouton visible marche toujours, une action refusée n'a jamais
de bouton.

- **Dossier normal** : le rôle de l'étape valide son étape ou signale une
  exception.
- **Résultat en retard** : seulement aux étapes 4 (analyse) et 5
  (validation). Le rôle de l'étape valide son étape (« Valider l'étape (en
  retard) »), ce qui débloque le dossier. Pas de « Reprendre » ni de
  « Clôturer » sur un retard. Après la validation (compilation, rapport,
  remise), le dossier n'est plus jamais bloqué pour retard.
- **Examen non fait → nouveau RDV** (règle de Labcare, 27 novembre 2026) :
  « Patient absent à domicile », « Patient absent à Labcare », « Prélèvement
  impossible » (étape 3) et « Échantillon à refaire / non conforme »
  (étapes 4-5). L'équipe signale l'exception (elle rentre à la base, ou le
  patient repart de chez Labcare). Seule la Secrétaire peut alors
  « Reprogrammer le RDV » : nouvelle date obligatoire (pas dans le passé),
  lieu modifiable pour un particulier, note facultative. Le dossier repart à
  l'étape 2 « RDV confirmé », le délai de résultat repart de zéro, et
  l'Équipe d'intervention est prévenue de la nouvelle date. Pas de
  « Reprendre » sur place pour ces exceptions.
- **Autres blocages** : « Reprendre » par le rôle de l'étape ou par les
  rôles prévenus ; « Clôturer » (abandon) par le Secrétariat.
- **Exceptions proposées selon l'étape** : RDV annulé (étapes 1 à 3) ;
  Patient absent à domicile / à Labcare, Prélèvement impossible (étape 3,
  selon le lieu et le type) ; Échantillon à refaire / non conforme
  (étapes 4 et 5, avec prélèvement). Aucune exception après la validation. Tous les
intervenants voient tous les dossiers, groupés par étape ; seules les
actions sont limitées par rôle.

## Délais de résultats

Particulier : 48 h (3 jours si la case « Examen long » est cochée).
Entreprise : 48 h (1 ou 2 personnes), 1 semaine (3 à 49 personnes),
2 semaines (50 personnes et plus). Le délai compte à partir de la
validation de l'étape 3. Après le délai, notification de retard
automatique au Médecin Biologiste et au Médecin résident (dans l'app
seulement), et le dossier passe en « Bloqué — Résultat en retard ».

## Démarrage

```bash
node --version   # Node.js 22 ou plus requis
npm install
npm start        # port 3200 par défaut (variable PORT)
```

Variables d'environnement :

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3200` | Port d'écoute |
| `NODE_ENV` | `development` | `production` active HTTPS forcé et cache le bouton des comptes de test |
| `DATA_DIR` | `data/` | Dossier de la base SQLite |
| `JWT_SECRET` | (aléatoire à chaque démarrage) | **À définir en production** — secret de signature des sessions |
| `BACKUP_DIR` | `backups/` | Dossier des sauvegardes |

Premier démarrage en production : aucun compte n'existe. Créez le premier
Administrateur avec `POST /api/setup` (nom d'utilisateur, nom complet,
e-mail, mot de passe) — utilisable une seule fois, tant qu'aucun compte
n'existe. Ensuite, c'est l'Admin qui crée les autres comptes (écran
« Ajout d'un compte »).

En développement, 8 comptes de test et 16 dossiers fictifs sont créés
automatiquement — voir `TEST-ACCOUNTS.md` (données fictives, à ne jamais
partager hors de l'équipe). Un compte de test qui manque dans une base
existante (par exemple le Technicien, ajouté le 25 novembre 2026) est
ajouté au démarrage suivant, sans toucher aux autres comptes ni aux
dossiers.

## Écrans

1. Connexion (avec « Mot de passe oublié », activation, premier changement
   de mot de passe) · 2. Écran principal (bloqués en premier, puis groupés
   par étape, recherche, 10 par page) · 3. Fiche dossier · 4. Changement de
   statut et exceptions · 5. Utilisateurs (Admin : modifier, désactiver,
   renvoyer une invitation, réinitialiser, déverrouiller, journal des
   connexions) · 6. Ajout d'un compte (Admin) · 7. Tableau de bord (Admin et
   Médecin résident). En plus : « Mon profil » (clic sur « Bonjour, … » en
   haut à droite) pour changer son mot de passe.

## Sécurité

- Mot de passe : 10 à 72 caractères, lettres et chiffres, hashé (bcrypt).
- Verrouillage après 5 échecs de connexion (15 minutes), déverrouillage par l'Admin.
- Pas de double authentification (décision d'Hervé, 21 novembre 2026) : la connexion se fait seulement avec l'adresse e-mail et le mot de passe.
- Protection CSRF (double envoi de jeton), HTTPS imposé en production,
  limitation de débit (20 connexions ratées / 15 min par adresse IP ; les
  connexions réussies ne comptent pas), en-têtes de sécurité (Helmet),
  sessions JWT en cookie httpOnly (30 min glissantes ; 7 jours seulement
  sur téléphone, si l'utilisateur coche « Mon téléphone est protégé par un
  code de verrouillage »).
- L'écran de connexion répond toujours « E-mail ou mot de passe
  incorrect », même pour un compte verrouillé ou désactivé : on ne révèle
  jamais si un compte existe. Le verrouillage reste visible par l'Admin.
- Base SQLite en un seul fichier (`data/labcare.db`, permissions 0600),
  sauvegardes en 0600 (`scripts/backup.js`).
- Historique complet et immuable de chaque dossier (qui, quand, quoi).
  Journal des connexions consultable par l'Admin.
- Changement de mot de passe obligatoire à la première connexion quand
  la case est cochée à la création du compte.

## Sauvegarde

```bash
node scripts/backup.js
```

## Structure

```
labcare-v2/
  server.js            Serveur Express (routes API + pages)
  db.js                Base SQLite (sql.js) : schéma + données de test
  lib/
    config.js          Configuration (ports, délais, secrets)
    jwt.js             Sessions JWT (signature HS256)
    logger.js          Journal JSON (logs/app.log)
  public/
    index.html         Les 7 écrans (une seule page)
    styles.css         Design labcare.ci (bleu marine, bleu vif, vert sauge)
    app.js             Logique du navigateur
  scripts/
    backup.js          Sauvegarde de la base
  data/                Base de données (créée au premier démarrage)
  logs/                Journaux
  backups/             Sauvegardes
```

## Règles

- Aucun prix nulle part, aucun contenu ni prix de formule, aucune liste
  d'examens affichée, aucun résultat médical dans l'application.
- Application interne uniquement : aucun accès patient.
