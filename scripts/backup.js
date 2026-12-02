#!/usr/bin/env node
// Labcare V2 — sauvegarde de la base SQLite (un seul fichier).
// Copie data/labcare.db vers backups/labcare-YYYY-MM-DD-HHmmss.db
// (permissions 0600 : lisible uniquement par le propriétaire), puis
// garde les 30 dernières sauvegardes. La base active est sauvegardée
// avant la copie (le serveur écrit la base en mémoire sur disque à
// chaque modification, via db.save()).
'use strict';
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
const DB_FILE = path.join(DATA_DIR, 'labcare.db');
const KEEP = 30;

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function main() {
  if (!fs.existsSync(DB_FILE)) {
    console.error(`Base introuvable : ${DB_FILE}`);
    process.exit(1);
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const dest = path.join(BACKUP_DIR, `labcare-${stamp(new Date())}.db`);
  fs.copyFileSync(DB_FILE, dest);
  fs.chmodSync(dest, 0o600);
  // Ménage : on garde les 30 sauvegardes les plus récentes.
  const files = fs.readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith('labcare-') && f.endsWith('.db'))
    .map((f) => ({ f, mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of files.slice(KEEP)) {
    fs.unlinkSync(path.join(BACKUP_DIR, old.f));
  }
  console.log(`Sauvegarde créée : ${dest}`);
}

main();
