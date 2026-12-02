/* Labcare V2 — frontend (une seule page, sans framework)
   Les appels à l'API passent par api() : cookie de session envoyé
   automatiquement, jeton CSRF renvoyé pour les requêtes qui modifient
   des données. Aucune donnée médicale n'est affichée ici. */
'use strict';

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function getCookie(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}
function fmtDate(d) {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtDateTime(d) {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  return dt.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
// Initiales d'un nom (« Boni Didier » → « BD »), pour les avatars.
function initials(name) {
  if (!name) return '—';
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
function showError(el, msg) {
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}
function showOk(el, msg) {
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

async function api(path, opts) {
  opts = opts || {};
  const headers = { 'Content-Type': 'application/json' };
  if (opts.method && opts.method !== 'GET') {
    const csrf = getCookie('labcare_csrf');
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers,
    credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* réponse sans JSON */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || ('Erreur ' + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const state = {
  me: null,
  meta: null,
  pendingEmail: null,   // e-mail en cours de premier changement de mot de passe
  currentDossier: null, // { dossier, history, permissions }
  boardPage: 1,
  boardQuery: '',
  boardType: '',
  boardView: 'table', // 'table' (par défaut) ou 'board' (kanban par phases)
  boardData: null,    // dernière page de dossiers chargée
  boardKpis: null,    // chiffres clés de l'écran principal
  users: [],
  dashboardStats: null,    // statistiques du tableau de bord
  dashboardDossiers: null, // tous les dossiers, pour le détail (clics)
  dashboardFilter: '',     // '' (tous) ou 'particulier' / 'entreprise' / 'campagne'
  dashboardDrill: null,    // { kind: 'total'|'encours'|'termine'|'bloque'|'step'|'typedossier'|'rdv', ... }
  dashboardDonut: 'particulier', // segment sélectionné dans la légende de l'anneau
};

const JOURNEY_LABELS = { particulier: 'Particulier', entreprise: 'Entreprise', campagne: 'Campagne' };
const TYPE_LABELS = { 'Avec prélèvement': 'Avec prélèvement', 'Sans prélèvement': 'Sans prélèvement', 'Les deux': 'Les deux' };

/* ---------- Navigation ---------- */
const VIEW_TITLES = {
  board: 'Écran principal', dashboard: 'Tableau de bord', dossier: 'Fiche dossier',
  'dossier-form': 'Nouveau dossier', users: 'Utilisateurs', 'user-new': 'Ajout d’un compte',
  profile: 'Mon profil', error: 'Erreur', login: 'Connexion',
};
const VIEWS = ['login', 'first-change', 'forgot', 'reset', 'activate', 'board', 'dashboard', 'dossier', 'dossier-form', 'users', 'user-new', 'profile', 'error'];
function showView(name) {
  VIEWS.forEach((v) => { const el = $('#view-' + v); if (el) el.hidden = v !== name; });
  const isAuth = ['login', 'first-change', 'forgot', 'reset', 'activate'].includes(name);
  document.body.classList.toggle('auth-view', isAuth);
  document.body.classList.toggle('view-board', name === 'board');
  document.body.classList.toggle('view-dashboard', name === 'dashboard');
  const crumb = $('#shell-crumb');
  if (crumb) crumb.textContent = VIEW_TITLES[name] || '';
  // Lien actif dans la barre latérale.
  $$('.sidenav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === name || (name === 'dossier' && a.dataset.nav === 'board') || (name === 'dossier-form' && a.dataset.nav === 'new')));
  window.scrollTo(0, 0);
}
function go(hash) { location.hash = hash; }

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const query = new URLSearchParams(queryPart || '');
  return { parts, query };
}

async function router() {
  const { parts, query } = parseHash();
  const route = parts[0] || '';
  const publicRoutes = ['login', 'forgot', 'reset', 'activate', 'first-change'];
  if (!state.me && !publicRoutes.includes(route)) {
    // Pas encore connecté : on vérifie une session existante, sinon connexion.
    try {
      const me = await api('/api/auth/me');
      setMe(me.user);
    } catch (e) {
      go('#/login');
      return;
    }
  }
  const hasRole = (r) => !!(state.me && state.me.roles && state.me.roles.includes(r));
  try {
    switch (route) {
      case 'login': showView('login'); loadTestAccounts(); break;
      case 'first-change':
        // Sans e-mail en attente (page rechargée), on repasse par la connexion.
        if (!state.pendingEmail) { go('#/login'); break; }
        showView('first-change'); break;
      case 'forgot': showView('forgot'); break;
      case 'reset': showView('reset'); $('#form-reset').dataset.token = query.get('token') || ''; break;
      case 'activate': showView('activate'); $('#form-activate').dataset.token = query.get('token') || ''; break;
      // Les écrans de données s'affichent tout de suite, avec des
      // emplacements grisés (squelettes) pendant le chargement.
      case 'board': case '': showView('board'); await loadBoard(); break;
      case 'dashboard':
        // Tableau de bord : Administrateur et Médecin résident seulement.
        if (!hasRole('admin') && !hasRole('resident')) { go('#/board'); break; }
        // Chiffres toujours frais à l'ouverture de l'écran.
        state.dashboardDossiers = null;
        showView('dashboard'); await loadDashboard(); break;
      case 'dossier':
        $('#dossier-detail').innerHTML = skeletonCards(3, true);
        showView('dossier'); await loadDossier(parts[1]); break;
      case 'new':
        // Seul le Secrétariat / Accueil peut ajouter un dossier : l'Admin
        // consulte tout mais n'interagit pas (notes d'Hervé, 21 nov. 2026).
        if (!hasRole('secretariat')) { go('#/board'); break; }
        await openDossierForm(null); showView('dossier-form'); break;
      case 'edit':
        if (!hasRole('secretariat')) { go('#/dossier/' + (parts[1] || '')); break; }
        await openDossierForm(parts[1]); showView('dossier-form'); break;
      case 'users':
        // Utilisateurs et Ajout d'un compte : Administrateur seulement.
        if (!hasRole('admin')) { go('#/board'); break; }
        // « #/users/new » est le formulaire d'ajout ; « #/users » la liste.
        // Les listes de rôles (avec leurs étapes) viennent des parcours.
        await ensureMeta();
        if (!$('input[name="un-role"]')) renderRoleLists();
        if (parts[1] === 'new') { resetUserNewForm(); showView('user-new'); }
        else {
          showView('users');
          $('#users-tbody').innerHTML = '<tr><td colspan="7">' + skeletonCards(3) + '</td></tr>';
          await loadUsers();
          showOk($('#ok-users'), state.usersFlash || '');
          state.usersFlash = null;
        }
        break;
      case 'profile': await ensureMeta(); openProfile(); showView('profile'); break;
      default: go('#/board');
    }
  } catch (e) {
    if (e.status === 401) {
      // Session expirée (30 min sans activité) : retour à la connexion.
      state.me = null;
      setMe(null);
      toast('Votre session a expiré. Reconnectez-vous.');
      go('#/login');
      return;
    }
    if (e.status === 404) {
      showErrorPage('Ce dossier ou cette page n’existe pas.');
      return;
    }
    showErrorPage(e.status === 403 ? e.message : 'La page n’a pas pu être chargée. Vérifiez votre connexion puis réessayez.');
  }
}

function showErrorPage(message) {
  $('#error-page-message').textContent = message;
  showView('error');
}
$('#error-retry').addEventListener('click', () => router());

// Emplacements grisés affichés pendant le chargement.
function skeletonCards(n, big) {
  let html = '<div class="skeleton-list" aria-busy="true" aria-label="Chargement…">';
  for (let i = 0; i < n; i++) html += '<div class="skeleton' + (big ? ' skeleton-big' : '') + '"></div>';
  return html + '</div>';
}

function setMe(user) {
  state.me = user;
  const chip = $('#user-chip');
  chip.textContent = user ? user.full_name : '';
  if (!user) { state.meta = null; state.dashboardStats = null; state.dashboardDossiers = null; }
  $('#sb-users').hidden = !(user && user.roles && user.roles.includes('admin'));
  // Tableau de bord : Administrateur et Médecin résident seulement.
  $('#sb-dashboard').hidden = !(user && user.roles && (user.roles.includes('admin') || user.roles.includes('resident')));
  // « Nouveau dossier » : seul le Secrétariat / Accueil le voit.
  // L'Admin consulte tout mais ne peut pas ajouter de dossier.
  $('#sb-new').hidden = !(user && user.roles && user.roles.includes('secretariat'));
  $('#board-new-btn').hidden = $('#sb-new').hidden;
  // Bloc utilisateur en bas de la barre latérale.
  const ROLE_LABELS = { admin: 'Administrateur', secretariat: 'Secrétariat / Accueil', intervention: 'Équipe d’intervention', technicien: 'Technicien de biologie médicale', biologiste: 'Médecin Biologiste', resident: 'Médecin résident' };
  $('#sb-avatar').textContent = user ? initials(user.full_name) : '';
  $('#sb-uname').textContent = user ? user.full_name : '';
  $('#sb-urole').textContent = user && user.roles && user.roles[0] ? (ROLE_LABELS[user.roles[0]] || user.roles[0]) : '';
  if (user) loadNotifications();
}

async function ensureMeta() {
  if (!state.meta) state.meta = await api('/api/meta');
  return state.meta;
}

/* ---------- Connexion ---------- */
async function loadTestAccounts() {
  const box = $('#test-accounts');
  try {
    const meta = await api('/api/public-meta');
    if (!meta.showTestAccounts) { box.hidden = true; return; }
    const data = await api('/api/test-accounts');
    const list = $('#test-accounts-list');
    list.innerHTML = '';
    data.accounts.forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      // L'API renvoie { name, email, pass, roles } (roles = chaîne).
      b.innerHTML = '<b>' + esc(a.name || a.full_name || '') + '</b>' + esc(Array.isArray(a.roles) ? a.roles.join(' · ') : (a.roles || '')) + ' — ' + esc(a.email);
      b.addEventListener('click', () => {
        $('#login-email').value = a.email;
        $('#login-password').value = a.pass || a.password || '';
        $('#login-form').requestSubmit();
      });
      list.appendChild(b);
    });
    box.hidden = false;
  } catch (e) { box.hidden = true; }
}

// Bouton « Afficher / Masquer » des champs mot de passe.
document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-pw-toggle]');
  if (!btn) return;
  const input = document.getElementById(btn.dataset.pwToggle);
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.textContent = show ? 'Masquer' : 'Afficher';
  btn.setAttribute('aria-pressed', String(show));
  btn.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
});

// La session de 7 jours n'existe que sur téléphone : la case n'est
// proposée que sur un téléphone ou une tablette.
const IS_MOBILE = /mobile|android|iphone|ipad/i.test(navigator.userAgent || '');
$('#login-mobile-field').hidden = !IS_MOBILE;

// Bouton qui « travaille » : grisé, avec un petit rond qui tourne.
function setBusy(btn, busy) {
  if (!btn) return;
  btn.disabled = busy;
  btn.classList.toggle('is-busy', busy);
  btn.setAttribute('aria-busy', String(busy));
}

$('#login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showError($('#login-error'), '');
  const email = $('#login-email').value.trim();
  const password = $('#login-password').value;
  if (!email || !password) { showError($('#login-error'), 'Ce champ est obligatoire : saisissez votre e-mail et votre mot de passe.'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showError($('#login-error'), "L'adresse e-mail n'est pas valide."); return; }
  const btn = $('#login-submit');
  setBusy(btn, true);
  try {
    const res = await api('/api/auth/login', { method: 'POST', body: {
      email,
      password,
      mobile: IS_MOBILE && $('#login-mobile').checked,
    } });
    if (res.mustChangePassword) {
      state.pendingEmail = res.email;
      showError($('#error-first-change'), '');
      go('#/first-change');
    } else {
      setMe(res.user);
      toast('Bonjour, ' + res.user.full_name);
      go('#/board');
    }
  } catch (e) {
    showError($('#login-error'), e.message);
  } finally { setBusy(btn, false); }
});

$('#form-first-change').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showError($('#error-first-change'), '');
  try {
    const res = await api('/api/auth/first-change', { method: 'POST', body: {
      email: state.pendingEmail,
      currentPassword: $('#fc-current').value,
      newPassword: $('#fc-new').value,
      mobile: IS_MOBILE && $('#login-mobile').checked,
    } });
    setMe(res.user);
    toast('Mot de passe changé. Bonjour, ' + res.user.full_name);
    go('#/board');
  } catch (e) { showError($('#error-first-change'), e.message); }
});

$('#form-forgot').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showError($('#error-forgot'), '');
  showOk($('#ok-forgot'), '');
  try {
    const res = await api('/api/auth/forgot', { method: 'POST', body: { email: $('#forgot-email').value.trim() } });
    showOk($('#ok-forgot'), res.message || 'Si cet e-mail existe, un lien de réinitialisation a été envoyé.');
  } catch (e) { showError($('#error-forgot'), e.message); }
});

$('#form-reset').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showError($('#error-reset'), '');
  showOk($('#ok-reset'), '');
  try {
    const res = await api('/api/auth/reset', { method: 'POST', body: { token: ev.target.dataset.token, password: $('#reset-new').value } });
    showOk($('#ok-reset'), res.message + ' Vous pouvez vous connecter.');
    setTimeout(() => go('#/login'), 1500);
  } catch (e) { showError($('#error-reset'), e.message); }
});

$('#form-activate').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showError($('#error-activate'), '');
  showOk($('#ok-activate'), '');
  try {
    const res = await api('/api/auth/activate', { method: 'POST', body: { token: ev.target.dataset.token, password: $('#activate-new').value } });
    showOk($('#ok-activate'), res.message + ' Vous pouvez vous connecter.');
    setTimeout(() => go('#/login'), 1500);
  } catch (e) { showError($('#error-activate'), e.message); }
});

$('#logout-btn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) { /* session déjà expirée */ }
  state.me = null;
  setMe(null);
  go('#/login');
});

/* ---------- Notifications ---------- */
async function loadNotifications() {
  try {
    const data = await api('/api/notifications');
    const count = $('#notif-count');
    count.textContent = data.unread;
    count.hidden = data.unread === 0;
    const panel = $('#notif-panel');
    if (data.notifications.length === 0) {
      panel.innerHTML = '<h3>Notifications</h3><p class="muted small">Aucune notification.</p>';
    } else {
      panel.innerHTML = '<h3>Notifications</h3>' + data.notifications.map((n) => (
        '<div class="notif-item' + (n.lue ? '' : ' unread') + '">' + esc(n.message) +
        '<time>' + fmtDateTime(n.created_at) + '</time></div>'
      )).join('') + '<button class="btn btn-ghost btn-sm" id="notif-read-all" type="button">Tout marquer comme lu</button>';
      const btn = $('#notif-read-all');
      if (btn) btn.addEventListener('click', async () => {
        await api('/api/notifications/read-all', { method: 'POST' });
        loadNotifications();
      });
    }
  } catch (e) { /* notifications non bloquantes */ }
}
$('#notif-btn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  const panel = $('#notif-panel');
  panel.hidden = !panel.hidden;
  if (!panel.hidden) loadNotifications();
});
document.addEventListener('click', (ev) => {
  const panel = $('#notif-panel');
  if (!panel.hidden && !panel.contains(ev.target) && ev.target.id !== 'notif-btn' && !$('#notif-btn').contains(ev.target)) {
    panel.hidden = true;
  }
});

/* ---------- Écran principal ---------- */
/* ---------- Écran principal ---------- */
async function loadBoard() {
  await ensureMeta();
  const params = new URLSearchParams({ page: state.boardPage, limit: 10 });
  if (state.boardQuery) params.set('q', state.boardQuery);
  if (state.boardType) params.set('type_client', state.boardType);
  const groups = $('#board-groups');
  const hello = state.me ? 'Bonjour, ' + state.me.full_name + '. ' : '';
  $('#board-summary').textContent = hello + 'Chargement des dossiers…';
  $('#board-pagination').innerHTML = '';
  $('#board-kpis').innerHTML = '';
  groups.innerHTML = skeletonCards(4);
  const data = await api('/api/dossiers?' + params.toString());
  state.boardData = data;
  // Chiffres clés : même filtre que la liste, jusqu'à 500 dossiers
  // (le tableau de bord utilise la même limite).
  const kpiParams = new URLSearchParams({ page: 1, limit: 500 });
  if (state.boardQuery) kpiParams.set('q', state.boardQuery);
  if (state.boardType) kpiParams.set('type_client', state.boardType);
  try {
    const all = await api('/api/dossiers?' + kpiParams.toString());
    state.boardKpis = computeBoardKpis(all.dossiers || [], data.total);
  } catch (e) { state.boardKpis = null; }
  renderBoard();
}

function computeBoardKpis(list, total) {
  const enCours = list.filter((d) => d.statut === 'en cours');
  const termine = list.filter((d) => d.statut === 'termine');
  const bloque = list.filter((d) => d.bloque);
  return {
    total,
    enCours: enCours.length,
    termine: termine.length,
    bloque: bloque.length,
    late: bloque.filter((d) => d.exception === 'resultat_retard').length,
    step3: enCours.filter((d) => d.etape_en_cours === 3).length,
  };
}

function renderBoardKpis() {
  const k = state.boardKpis;
  const box = $('#board-kpis');
  if (!box) return;
  if (!k) { box.innerHTML = ''; return; }
  const plural = (n, s, p) => n > 1 ? p : s;
  box.innerHTML = '<div class="kpis-dark">' +
    '<div class="kpi"><div class="lbl">Total</div><div class="num">' + k.total + '</div><div class="sub">' + plural(k.total, 'dossier', 'dossiers') + '</div></div>' +
    '<div class="kpi"><div class="lbl">En cours</div><div class="num">' + k.enCours + '</div><div class="sub">dont ' + k.step3 + ' à l’étape 3</div></div>' +
    '<div class="kpi"><div class="lbl">Terminés</div><div class="num">' + k.termine + '</div><div class="sub">résultats délivrés</div></div>' +
    '<div class="kpi"><div class="lbl">Bloqués</div><div class="num' + (k.bloque ? ' red' : '') + '">' + k.bloque + '</div><div class="sub">' + (k.late ? 'dont ' + k.late + ' ' + plural(k.late, 'résultat', 'résultats') + ' en retard' : 'aucun résultat en retard') + '</div></div>' +
    '</div>';
}

// Affichage Table (par défaut) ou Board (kanban par phases).
function setBoardView(v) {
  state.boardView = v;
  $('#view-tab-table').classList.toggle('on', v === 'table');
  $('#view-tab-board').classList.toggle('on', v === 'board');
  $('#view-tab-table').setAttribute('aria-selected', String(v === 'table'));
  $('#view-tab-board').setAttribute('aria-selected', String(v === 'board'));
  renderBoard();
}
$('#view-tab-table').addEventListener('click', () => setBoardView('table'));
$('#view-tab-board').addEventListener('click', () => setBoardView('board'));

function renderBoard() {
  const data = state.boardData;
  const groups = $('#board-groups');
  if (!data) return;
  const hello = state.me ? 'Bonjour, ' + state.me.full_name + '. ' : '';
  $('#board-summary').textContent = hello + data.total + ' dossier(s) — page ' + data.page + ' sur ' + Math.max(data.totalPages, 1) + '.';
  renderBoardKpis();
  const canCreate = !!(state.me && state.me.roles.includes('secretariat'));
  if (data.dossiers.length === 0) {
    const filtered = state.boardQuery || state.boardType;
    groups.innerHTML = filtered
      ? '<div class="empty-state">Aucun dossier ne correspond à votre recherche.</div>'
      : '<div class="empty-state"><p>Aucun dossier pour le moment.</p>' +
        (canCreate ? '<a class="btn btn-new" href="#/new">+ Nouveau dossier</a>' : '') + '</div>';
  } else if (state.boardView === 'board') {
    groups.innerHTML = boardKanbanHtml(data.dossiers);
  } else {
    groups.innerHTML = boardTableHtml(data.dossiers);
  }
  // Pagination
  const pag = $('#board-pagination');
  let pagHtml = '';
  if (data.page > 1) pagHtml += '<button class="btn btn-ghost btn-sm" id="pg-prev" type="button">← Précédent</button>';
  pagHtml += '<span class="page-info">Page ' + data.page + ' sur ' + Math.max(data.totalPages, 1) + ' — ' + data.total + ' dossier(s)</span>';
  if (data.page < data.totalPages) pagHtml += '<button class="btn btn-ghost btn-sm" id="pg-next" type="button">Suivant →</button>';
  pag.innerHTML = pagHtml;
  const reload = () => loadBoard().catch(() => showErrorPage('Les dossiers n’ont pas pu être chargés.'));
  const prev = $('#pg-prev'); if (prev) prev.addEventListener('click', () => { state.boardPage--; reload(); });
  const next = $('#pg-next'); if (next) next.addEventListener('click', () => { state.boardPage++; reload(); });
}

// Pastille de l'étape (couleur selon l'étape du parcours).
function stepPillClass(n) {
  return ['blue', 'grey', 'sage', 'navy', 'blue', 'sage', 'navy', 'sage'][n - 1] || 'grey';
}

// Une ligne du tableau sombre : dossier, type, étape, date, « À faire
// par », statut. Toute la ligne ouvre la fiche du dossier.
function boardRowHtml(d) {
  const title = d.type_client === 'entreprise' ? d.nom_entreprise
    : d.type_client === 'campagne' ? d.nom_campagne : d.nom;
  const stepDef = (state.meta.journeys[d.type_client] || []).find((s) => s.n === d.etape_en_cours);
  const who = actionLine(d);
  const statut = d.statut === 'termine'
    ? '<span class="statut termine">Terminé</span>'
    : d.bloque
      ? '<span class="statut bloque">Bloqué</span>' + (d.motif_blocage ? '<div class="motif">' + esc(d.motif_blocage) + '</div>' : '')
      : '<span class="statut encours">En cours</span>';
  const dateCell = d.type_client === 'campagne' ? esc(d.dates_campagne || '—') : fmtDate(d.date_rdv);
  return '<tr class="brow" data-id="' + d.id + '" tabindex="0" role="link" aria-label="Ouvrir le dossier ' + esc(d.code) + '">' +
    '<td><div class="who"><span class="avatar">' + esc(initials(title)) + '</span><div><div class="nm">' + esc(title || '—') + '</div><div class="cd">' + esc(d.code) + (d.type_dossier ? ' · ' + esc(d.type_dossier) : '') + '</div></div></div></td>' +
    '<td>' + esc(JOURNEY_LABELS[d.type_client]) + '</td>' +
    '<td><span class="pill ' + stepPillClass(d.etape_en_cours) + '">' + esc(stepDef ? stepDef.label : ('Étape ' + d.etape_en_cours)) + '</span></td>' +
    '<td>' + dateCell + '</td>' +
    '<td>' + esc(who || '—') + '</td>' +
    '<td>' + statut + '</td></tr>';
}

function darkTable(list) {
  return '<div class="table-scroll"><table class="table-dark"><thead><tr>' +
    '<th>Dossier</th><th>Type</th><th>Étape</th><th>Date RDV</th><th>À faire par</th><th>Statut</th>' +
    '</tr></thead><tbody>' + list.map(boardRowHtml).join('') + '</tbody></table></div>';
}

// Vue Table : dossiers bloqués d'abord, puis groupés par type de
// client et par étape (ordre du parcours), comme avant.
function boardTableHtml(dossiers) {
  const blocked = dossiers.filter((d) => d.bloque);
  let html = '<h2 class="board-section-title">⚠ Dossiers bloqués <span class="step-count danger">' + blocked.length + '</span></h2>';
  html += blocked.length === 0
    ? '<p class="empty-inline" style="color:#7d93a5">Aucun dossier bloqué.</p>'
    : darkTable(blocked);
  const byType = {};
  dossiers.filter((d) => !d.bloque).forEach((d) => {
    (byType[d.type_client] = byType[d.type_client] || {})[d.etape_en_cours] = (byType[d.type_client][d.etape_en_cours] || []);
    byType[d.type_client][d.etape_en_cours].push(d);
  });
  ['particulier', 'entreprise', 'campagne'].forEach((type) => {
    const steps = byType[type];
    if (!steps) return;
    html += '<h2 class="board-section-title">' + esc(JOURNEY_LABELS[type]) + '</h2>';
    const journey = state.meta.journeys[type];
    Object.keys(steps).map(Number).sort((a, b) => a - b).forEach((stepNum) => {
      const stepDef = journey.find((s) => s.n === stepNum);
      const list = steps[stepNum].slice().sort((a, b) => (a.date_rdv < b.date_rdv ? -1 : 1));
      html += '<h3 class="board-step-title">Étape ' + stepNum + ' — ' + esc(stepDef ? stepDef.label : '') +
        ' <span class="step-count">' + list.length + '</span></h3>' + darkTable(list);
    });
  });
  return html;
}

// Vue Board : 4 colonnes qui regroupent les étapes en phases.
// 1–2 RDV, 3 Intervention, 4–5 Analyse & validation, 6 et + Résultats
// (la dernière étape d'un parcours — le rapport d'une campagne, par
// exemple — va aussi dans « Résultats »).
const BOARD_PHASES = [
  { label: '1–2 · RDV', color: '#18afe0' },
  { label: '3 · Intervention', color: '#4f9c96' },
  { label: '4–5 · Analyse & validation', color: '#5b8db8' },
  { label: '6 · Résultats', color: '#8b9aa8' },
];
function boardPhaseOf(d) {
  const journey = state.meta.journeys[d.type_client] || [];
  const last = journey.length ? journey[journey.length - 1].n : 6;
  const n = d.etape_en_cours;
  if (n <= 2) return 0;
  if (n === 3) return 1;
  if (n >= 6 || n === last) return 3;
  return 2;
}
function boardKanbanHtml(dossiers) {
  const cols = [[], [], [], []];
  dossiers.forEach((d) => cols[boardPhaseOf(d)].push(d));
  return '<div class="board">' + BOARD_PHASES.map((ph, i) => {
    const list = cols[i];
    let cards = list.map((d) => {
      const title = d.type_client === 'entreprise' ? d.nom_entreprise
        : d.type_client === 'campagne' ? d.nom_campagne : d.nom;
      const dateCell = d.type_client === 'campagne' ? (d.dates_campagne || '') : fmtDate(d.date_rdv);
      return '<div class="bcard' + (d.bloque ? ' blocked' : '') + '" data-id="' + d.id + '" tabindex="0" role="link" aria-label="Ouvrir le dossier ' + esc(d.code) + '">' +
        '<div class="nm">' + esc(title || '—') + '</div>' +
        '<div class="meta">' + esc(JOURNEY_LABELS[d.type_client]) + ' · ' + esc(dateCell) +
        (d.bloque ? ' · <span class="blocked-tag">Bloqué</span>' : '') + '</div>' +
        '<div class="foot"><span class="code">' + esc(d.code) + '</span><span class="avatar">' + esc(initials(title)) + '</span></div></div>';
    }).join('');
    if (!list.length) cards = '<div class="bcard empty">Aucun dossier à cette étape</div>';
    return '<div class="bcol"><h3><span class="dot" style="background:' + ph.color + '"></span>' + esc(ph.label) + ' <span class="n">' + list.length + '</span></h3>' + cards + '</div>';
  }).join('') + '</div>';
}
// Cartes de dossier : cliquables à la souris et au clavier (Entrée,
// Espace). Un seul écouteur pour toutes les cartes de la page.
function openCardFromEvent(ev) {
  const card = ev.target.closest('.dossier-card[data-id], .brow[data-id], .bcard[data-id]');
  if (!card) return false;
  if (ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ') return false;
  ev.preventDefault();
  go('#/dossier/' + card.dataset.id);
  return true;
}
$('#board-groups').addEventListener('click', openCardFromEvent);
$('#board-groups').addEventListener('keydown', openCardFromEvent);

// Qui doit agir maintenant — calculé par le serveur avec la même règle
// que les boutons de la fiche, pour que l'affichage et les actions
// disent toujours la même chose.
function actionLine(d) {
  if (d.statut === 'termine' || !d.action_role_label) return '';
  if (d.bloque && d.exception === 'resultat_retard') return 'En retard — à valider par : ' + d.action_role_label;
  if (d.bloque && d.exception_reprogram) return 'Examen non fait — nouveau RDV à fixer par : ' + d.action_role_label;
  if (d.bloque) return 'À reprendre par : ' + d.action_role_label;
  return 'À faire par : ' + d.action_role_label;
}

function dossierCardHtml(d) {
  const title = d.type_client === 'entreprise' ? d.nom_entreprise
    : d.type_client === 'campagne' ? d.nom_campagne : d.nom;
  const typeBadge = '<span class="badge badge-type">' + esc(JOURNEY_LABELS[d.type_client]) + '</span>';
  const blockedBadge = d.bloque ? '<span class="badge badge-blocked">⚠ Bloqué — ' + esc(d.exception_label || 'exception') + '</span>' : '';
  const finishedBadge = d.statut === 'termine' ? '<span class="badge badge-finished">Terminé</span>' : '';
  // Ligne d'infos : campagne → « Dates : ... » au lieu de « RDV : ... » ;
  // particulier → lieu (« À domicile » ou « Chez Labcare ») et, pour un
  // dossier famille, « Famille · X participants » ; entreprise →
  // « Effectif prévu : X » (pas de nombre de participants).
  const meta = [];
  if (d.type_client === 'campagne') meta.push('Dates : ' + esc(d.dates_campagne || '—'));
  else meta.push('RDV : ' + fmtDate(d.date_rdv));
  // La formule n'est plus affichée (décision d'Hervé, 22 nov. 2026) :
  // avec le nouveau cahier des charges, elle ne correspond plus à une
  // exigence. Les valeurs restent en base pour les anciens dossiers.
  if (d.type_dossier) meta.push(esc(d.type_dossier));
  if (d.type_client === 'particulier') {
    meta.push(esc(d.lieu || 'À domicile'));
    const nb = d.nombre_participants || 1;
    meta.push(nb > 1 ? 'Famille · ' + nb + ' participants' : '1 participant');
  } else if (d.type_client === 'entreprise') {
    meta.push('Effectif prévu : ' + (d.effectif_prevu == null ? '—' : d.effectif_prevu));
  } else {
    meta.push((d.nombre_participants || 1) + ' participant(s)');
  }
  // Le processus est automatique et fondé sur les rôles, pas sur une
  // personne : on montre le rôle responsable de l'étape en cours
  // (« À faire par »), jamais le nom d'une personne assignée.
  const who = actionLine(d);
  if (who) meta.push(esc(who));
  return '<article class="dossier-card' + (d.bloque ? ' blocked' : '') + (d.statut === 'termine' ? ' finished' : '') + '" data-id="' + d.id + '" tabindex="0" role="link" aria-label="Ouvrir le dossier ' + esc(d.code) + '">' +
    '<div class="dossier-main">' +
    '<div><span class="dossier-code">' + esc(d.code) + '</span>' + typeBadge + blockedBadge + finishedBadge + '</div>' +
    '<div class="dossier-title">' + esc(title || '—') + '</div>' +
    '<div class="dossier-meta">' + meta.join(' · ') + '</div>' +
    (d.motif_blocage ? '<div class="dossier-meta">Motif : ' + esc(d.motif_blocage) + '</div>' : '') +
    '</div>' +
    '<span class="badge badge-step">Étape ' + d.etape_en_cours + ' — ' + esc(d.etape_label || '') + '</span>' +
    '</article>';
}

$('#board-search-btn').addEventListener('click', () => {
  state.boardQuery = $('#board-search').value.trim();
  state.boardPage = 1;
  loadBoard().catch(() => showErrorPage('Les dossiers n’ont pas pu être chargés.'));
});
$('#board-search').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') { ev.preventDefault(); $('#board-search-btn').click(); }
});
// Pilules de type (Tous / Particuliers / Entreprises / Campagnes).
$$('#board-type-pills .filter-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    state.boardType = pill.dataset.boardType;
    $$('#board-type-pills .filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
    state.boardPage = 1;
    loadBoard().catch(() => showErrorPage('Les dossiers n’ont pas pu être chargés.'));
  });
});

/* ---------- Tableau de bord (interactif) ---------- */
// Charge les statistiques, puis affiche le tableau de bord.
async function loadDashboard() {
  const box = $('#dashboard-content');
  const errEl = $('#error-dashboard');
  showError(errEl, '');
  if (!state.dashboardStats) box.innerHTML = skeletonCards(4, true);
  try {
    state.dashboardStats = await api('/api/dashboard');
    await ensureDashboardDossiers();
    renderDashboard();
  } catch (e) {
    if (e.status === 401) throw e;
    showError(errEl, 'Les chiffres n’ont pas pu être chargés.');
    box.innerHTML = '<button class="btn btn-primary" type="button" data-dash-refresh>Réessayer</button>';
  }
}
// Clavier : Entrée ou Espace sur un élément cliquable du tableau de bord.
$('#dashboard-content').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  const el = ev.target.closest('[role="button"], .dossier-card[data-id]');
  if (!el || el.tagName === 'BUTTON') return;
  ev.preventDefault();
  el.click();
});

// Tous les dossiers, pour le détail quand on clique (mis en cache).
async function ensureDashboardDossiers() {
  if (state.dashboardDossiers) return state.dashboardDossiers;
  const all = [];
  let page = 1;
  let totalPages = 1;
  while (page <= totalPages && all.length < 500) {
    const res = await api('/api/dossiers?limit=50&page=' + page);
    totalPages = res.totalPages || 1;
    all.push(...res.dossiers);
    page++;
  }
  state.dashboardDossiers = all;
  return all;
}

function renderDashboard() {
  const s = state.dashboardStats;
  const box = $('#dashboard-content');
  if (!s) return;
  const f = state.dashboardFilter; // '' = tous
  const pct = (n, total) => total ? Math.round((n / total) * 100) : 0;
  const plural = (n, singulier, pluriel) => n > 1 ? pluriel : singulier;
  const typeColors = { particulier: '#18afe0', entreprise: '#0b3550', campagne: '#4f9c96' };
  const typeNames = { particulier: 'Particuliers', entreprise: 'Entreprises', campagne: 'Campagnes' };
  const t = f ? s.byType[f] : s.totals;
  const drill = state.dashboardDrill;
  // Anneau : par défaut, le premier type qui a des dossiers.
  if (!state.dashboardDonut || !s.byType[state.dashboardDonut] || s.byType[state.dashboardDonut].total === 0) {
    state.dashboardDonut = ['particulier', 'entreprise', 'campagne'].find((tt) => s.byType[tt].total > 0) || 'particulier';
  }
  $('#dashboard-subtitle').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + ' — toutes les interventions, en un coup d’œil.';
  // Filtres par type + bouton Actualiser.
  const pills = [['', 'Tous'], ['particulier', 'Particuliers'], ['entreprise', 'Entreprises'], ['campagne', 'Campagnes']].map(([v, l]) =>
    '<button class="filter-pill' + (f === v ? ' active' : '') + '" type="button" data-dash-filter="' + v + '">' + l + '</button>').join('');
  let html = '<div class="dash-toolbar">' + pills +
    '<button class="btn btn-ghost btn-sm" type="button" data-dash-refresh>Actualiser</button></div>' +
    '<p class="dash-hint">Cliquer sur un chiffre, une ligne ou une étape pour voir les dossiers.</p>';
  // Onglets de chiffres clés (cliquables : voir les dossiers).
  const lateForType = s.blocked.filter((d) => (!f || d.type_client === f) && d.exception_label === 'Résultat en retard').length;
  const delta = (n, label) => n > 0
    ? '<span class="delta up">▲ ' + n + ' ' + esc(label) + '</span>'
    : n < 0 ? '<span class="delta down">▼ ' + Math.abs(n) + ' ' + esc(label) + '</span>'
      : '<span class="delta flat">—</span>';
  const kt = (label, value, deltaHtml, drillKind) =>
    '<div class="kt clickable' + (drill && drill.kind === drillKind ? ' active' : '') + '" data-drill="' + drillKind + '" role="button" tabindex="0">' +
    '<div class="lbl">' + esc(label) + '</div><div class="row"><span class="num">' + value + '</span>' + deltaHtml + '</div></div>';
  html += '<div class="kpi-tabs">' +
    kt(f ? typeNames[f] : 'Total', t.total, delta(s.createdThisWeek, 'cette semaine'), 'total') +
    kt('En cours', t.enCours, delta(s.createdThisWeek - s.finishedThisWeek, 'cette semaine'), 'encours') +
    kt('Terminés', t.termine, delta(s.finishedThisWeek, 'cette semaine'), 'termine') +
    kt('Bloqués', t.bloque, lateForType ? '<span class="delta down">▼ ' + lateForType + ' en retard</span>' : '<span class="delta flat">aucun retard</span>', 'bloque') +
    '</div>';
  // Détail des dossiers (quand on a cliqué sur un chiffre, une ligne ou une barre).
  if (drill) {
    const list = drillDossiers();
    html += '<div class="card dash-card drilldown" id="dashboard-drilldown"><div class="page-head"><div><h2>' + esc(drill.title) + '</h2>' +
      '<p class="dash-sub">' + list.length + ' ' + plural(list.length, 'dossier', 'dossiers') + '.</p></div>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-dash-close>✕ Fermer</button></div>' +
      (list.length === 0 ? '<p class="muted">Aucun dossier dans cette sélection.</p>' :
        '<div class="dossier-list">' + list.map((d) => dossierCardHtml(d)).join('') + '</div>') +
      '</div>';
  }
  // Courbe des créations + jauge « dossiers à l'heure ».
  html += '<div class="dash-section"><div class="dash-grid">' + chartHtml(s) + gaugeHtml(s) + '</div></div>';
  // Répartition par type de client (anneau + détail) et types de dossier.
  html += '<div class="dash-section"><div class="dash-grid">' + typeSectionHtml(s, f) + typeDossierSectionHtml(s, f) + '</div></div>';
  // Parcours : dossiers en cours par étape.
  html += '<div class="dash-section">' + parcoursHtml(s, f) + '</div>';
  // Dossiers bloqués + prochains rendez-vous.
  html += '<div class="dash-section"><div class="dash-grid2">' + blockedListHtml(s, f) + upcomingListHtml(s, f) + '</div></div>';
  // Activité récente.
  html += '<div class="dash-section">' + recentListHtml(s, f) + '</div>';
  box.innerHTML = html;
  drawGauge(typeof s.onTimePct === 'number' ? s.onTimePct : 100);
  updateDonutCenter();
}

// Jour court en français (« 29 nov »).
function fmtDay(v) {
  if (v == null || v === '') return '—';
  const dt = new Date(typeof v === 'number' ? v : String(v));
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }).replace('.', '');
}

// Petites barres pâles décoratives (style Dashboard 15), hauteurs
// fixes à partir de l'identifiant (même rendu à chaque affichage).
function miniBars(seed) {
  let h = '';
  for (let i = 0; i < 5; i++) h += '<i style="height:' + (6 + ((seed * (i + 3) * 7) % 13)) + 'px"></i>';
  return '<span class="bars">' + h + '</span>';
}

// Courbe des dossiers créés par jour (7 derniers jours, SVG).
function chartHtml(s) {
  const days = s.createdByDay || [];
  if (!days.length) return '<div class="chart-card"><h2>Dossiers créés par jour</h2><p class="cap">Aucune donnée.</p></div>';
  const max = Math.max(1, ...days.map((d) => d.count));
  const W = 640, H = 220, LEFT = 40, RIGHT = 620, TOP = 20, BOTTOM = 200;
  const n = days.length;
  const x = (i) => n === 1 ? (LEFT + RIGHT) / 2 : LEFT + (i * (RIGHT - LEFT)) / (n - 1);
  const y = (c) => BOTTOM - (c / max) * (BOTTOM - TOP);
  const pts = days.map((d, i) => [x(i), y(d.count)]);
  const line = pts.map(([px, py], i) => (i ? 'L' : 'M') + px.toFixed(1) + ',' + py.toFixed(1)).join(' ');
  const area = line + ' L' + x(n - 1).toFixed(1) + ',' + BOTTOM + ' L' + x(0).toFixed(1) + ',' + BOTTOM + ' Z';
  const grid = [0.25, 0.5, 0.75, 1].map((fr) => {
    const gy = BOTTOM - fr * (BOTTOM - TOP);
    return '<line x1="' + LEFT + '" y1="' + gy + '" x2="' + RIGHT + '" y2="' + gy + '"/>';
  }).join('');
  const total = days.reduce((a, d) => a + d.count, 0);
  return '<div class="chart-card"><h2>Dossiers créés par jour</h2><p class="cap">7 derniers jours — ' + total + ' ' + (total > 1 ? 'dossiers' : 'dossier') + ' au total</p>' +
    '<svg width="100%" height="220" viewBox="0 0 640 220" preserveAspectRatio="none" style="display:block" role="img" aria-label="Dossiers créés par jour">' +
    '<defs><linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b3550" stop-opacity="0.14"/><stop offset="1" stop-color="#0b3550" stop-opacity="0.01"/></linearGradient></defs>' +
    '<g stroke="#E5E5E5" stroke-width="1" stroke-dasharray="3 4">' + grid + '</g>' +
    '<path d="' + area + '" fill="url(#areaFill)"/>' +
    '<path d="' + line + '" fill="none" stroke="#0b3550" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
    '<g fill="#0b3550">' + pts.map(([px, py]) => '<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="3.5"/>').join('') + '</g>' +
    '<g font-size="11" fill="#999" text-anchor="middle" font-family="inherit">' + days.map((d, i) => '<text x="' + x(i).toFixed(1) + '" y="216">' + esc(d.label) + '</text>').join('') + '</g>' +
    '</svg></div>';
}

// Jauge semi-circulaire « dossiers à l'heure » (graduations radiales).
function gaugeHtml(s) {
  const pct = typeof s.onTimePct === 'number' ? s.onTimePct : 100;
  const onTime = s.totals.total - s.late;
  return '<div class="gauge-card"><h2>Dossiers à l’heure</h2><p class="cap">Part des dossiers dans leur délai</p>' +
    '<svg width="220" height="140" viewBox="0 0 220 140" role="img" aria-label="' + pct + ' % des dossiers à l’heure">' +
    '<g id="gaugeTicks"></g>' +
    '<text x="110" y="98" text-anchor="middle" font-size="32" font-weight="800" fill="#111" font-family="inherit">' + pct + ' %</text>' +
    '<text x="110" y="118" text-anchor="middle" font-size="12" fill="#777" font-family="inherit">dossiers à l’heure</text></svg>' +
    '<div class="biglbl">' + onTime + ' ' + (onTime > 1 ? 'dossiers' : 'dossier') + ' sur ' + s.totals.total + ' dans les délais</div></div>';
}
function drawGauge(pct) {
  const g = document.getElementById('gaugeTicks');
  if (!g) return;
  const cx = 110, cy = 132, r1 = 104, r2 = 92, svgNS = 'http://www.w3.org/2000/svg';
  for (let i = 0; i <= 20; i++) {
    const a = Math.PI * (1 - i / 20);
    const line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', (cx + r1 * Math.cos(a)).toFixed(1));
    line.setAttribute('y1', (cy - r1 * Math.sin(a)).toFixed(1));
    line.setAttribute('x2', (cx + r2 * Math.cos(a)).toFixed(1));
    line.setAttribute('y2', (cy - r2 * Math.sin(a)).toFixed(1));
    line.setAttribute('stroke', (i / 20) <= (pct / 100) ? '#0b3550' : '#E5E5E5');
    line.setAttribute('stroke-width', i % 5 === 0 ? 2.5 : 1.5);
    g.appendChild(line);
  }
}

// Pourcentages affichés (entiers) qui font 100 au total : on arrondit,
// puis on ajuste le plus gros segment de l'écart.
function donutPcts(s) {
  const total = s.totals.total || 0;
  const rows = ['particulier', 'entreprise', 'campagne'].map((tt) => ({
    tt, n: s.byType[tt].total,
    pct: total ? Math.round((s.byType[tt].total / total) * 100) : 0,
  }));
  const sum = rows.reduce((a, x) => a + x.pct, 0);
  if (total && sum !== 100) {
    let big = rows[0];
    rows.forEach((x) => { if (x.n > big.n) big = x; });
    big.pct += 100 - sum;
  }
  return rows;
}

// Anneau par type de client (segments exacts, pas arrondis).
function donutSvg(s) {
  const typeColors = { particulier: '#18afe0', entreprise: '#0b3550', campagne: '#4f9c96' };
  const total = s.totals.total || 0;
  const R = 70, C = 2 * Math.PI * R;
  let acc = 0;
  const circles = ['particulier', 'entreprise', 'campagne'].map((tt) => {
    const frac = total ? s.byType[tt].total / total : 0;
    const len = frac * C;
    const off = acc;
    acc += len;
    if (len < 0.01) return '';
    return '<circle cx="90" cy="90" r="70" fill="none" stroke="' + typeColors[tt] + '" stroke-width="26" stroke-dasharray="' + len.toFixed(1) + ' ' + (C - len).toFixed(1) + '" stroke-dashoffset="' + (-off).toFixed(1) + '" transform="rotate(-90 90 90)"/>';
  }).join('');
  return '<svg width="180" height="180" viewBox="0 0 180 180" role="img" aria-label="Répartition par type de client">' +
    '<circle cx="90" cy="90" r="70" fill="none" stroke="#F0F0F0" stroke-width="26"/>' + circles + '</svg>';
}

// Le centre de l'anneau montre le segment choisi dans la légende.
function updateDonutCenter() {
  const s = state.dashboardStats;
  if (!s) return;
  const typeNames = { particulier: 'Particuliers', entreprise: 'Entreprises', campagne: 'Campagnes' };
  const sel = state.dashboardDonut || 'particulier';
  const row = donutPcts(s).find((x) => x.tt === sel) || donutPcts(s)[0];
  const pctEl = document.getElementById('donut-pct');
  const lblEl = document.getElementById('donut-lbl');
  if (pctEl) pctEl.textContent = row.pct + ' %';
  if (lblEl) lblEl.textContent = typeNames[row.tt];
  $$('#dashboard-content .legend .li').forEach((li) => li.classList.toggle('on', li.dataset.dashDonut === row.tt));
}

// Répartition par type de client : anneau, légende cliquable, lignes
// (cliquer sur une ligne filtre tout le tableau de bord par ce type).
function typeSectionHtml(s, f) {
  const typeColors = { particulier: '#18afe0', entreprise: '#0b3550', campagne: '#4f9c96' };
  const typeNames = { particulier: 'Particuliers', entreprise: 'Entreprises', campagne: 'Campagnes' };
  const pct = (n, total) => total ? Math.round((n / total) * 100) : 0;
  const plural = (n, a, b) => n > 1 ? b : a;
  const legend = donutPcts(s).map((x) =>
    '<div class="li' + (state.dashboardDonut === x.tt ? ' on' : '') + '" data-dash-donut="' + x.tt + '" role="button" tabindex="0"><span class="dot" style="background:' + typeColors[x.tt] + '"></span>' + typeNames[x.tt] + '<span class="pct">' + x.n + ' · ' + x.pct + ' %</span></div>').join('');
  const rows = ['particulier', 'entreprise', 'campagne'].map((tt) => {
    const b = s.byType[tt];
    return '<div class="type-row clickable' + (f === tt ? ' active' : '') + '" data-dash-type="' + tt + '" role="button" tabindex="0">' +
      '<span class="type-name"><span class="dot" style="background:' + typeColors[tt] + '"></span>' + typeNames[tt] + '</span>' +
      '<span class="type-total">' + b.total + '</span>' +
      '<span class="type-detail">' + b.enCours + ' en cours · ' + b.termine + ' ' + plural(b.termine, 'terminé', 'terminés') + ' · ' + b.bloque + ' ' + plural(b.bloque, 'bloqué', 'bloqués') + ' · ' + s.participants[tt] + ' ' + plural(s.participants[tt], 'personne concernée', 'personnes concernées') + '</span>' +
      '<span class="bar-track"><span class="bar-fill" style="display:block;width:' + pct(b.total, s.totals.total) + '%"></span></span></div>';
  }).join('');
  return '<div class="list-card"><h2>Par type de client</h2><p class="dash-sub">Répartition de tous les dossiers.</p>' +
    '<div class="donut-wrap">' + donutSvg(s) + '<div class="donut-center"><div class="pct" id="donut-pct"></div><div class="lbl" id="donut-lbl"></div></div></div>' +
    '<div class="legend">' + legend + '</div>' + rows + '</div>';
}

// Types de dossier (Avec / Sans / Les deux), pour le type filtré.
function typeDossierSectionHtml(s, f) {
  const enCoursList = (state.dashboardDossiers || []).filter((d) => d.statut === 'en cours' && (!f || d.type_client === f));
  const tdCounts = {};
  for (const label of ['Avec prélèvement', 'Sans prélèvement', 'Les deux']) tdCounts[label] = enCoursList.filter((d) => d.type_dossier === label).length;
  const tdMax = Math.max(1, ...Object.values(tdCounts));
  const allFiltered = (state.dashboardDossiers || []).filter((d) => !f || d.type_client === f);
  const partFiltered = {
    particulier: allFiltered.filter((d) => d.type_client === 'particulier').reduce((a, d) => a + (d.nombre_participants || 1), 0),
    entreprise: allFiltered.filter((d) => d.type_client === 'entreprise').reduce((a, d) => a + (d.effectif_prevu || 0), 0),
    campagne: allFiltered.filter((d) => d.type_client === 'campagne').reduce((a, d) => a + (d.nombre_participants || 0), 0),
  };
  const partTotal = f ? partFiltered[f] : s.participants.total;
  return '<div class="list-card"><h2>Types de dossier</h2><p class="dash-sub">Dossiers en cours, selon le type choisi au rendez-vous.</p>' +
    Object.entries(tdCounts).map(([label, n]) =>
      '<div class="type-row clickable" data-dash-typedossier="' + esc(label) + '" role="button" tabindex="0"><span class="type-name">' + esc(label) + '</span><span class="type-total">' + n + '</span>' +
      '<span class="bar-track"><span class="bar-fill" style="display:block;width:' + Math.round((n / tdMax) * 100) + '%"></span></span></div>').join('') +
    '<p class="dash-sub" style="margin-top:16px">Personnes concernées au total : <strong>' + partTotal + '</strong>' +
    (f ? '' : ' (particuliers : ' + s.participants.particulier + ' · entreprises : ' + s.participants.entreprise + ' · campagnes : ' + s.participants.campagne + ')') + '.</p></div>';
}

// Parcours : dossiers en cours par étape (cliquer sur une étape = voir
// les dossiers). Une seule échelle pour toutes les barres du parcours.
function parcoursHtml(s, f) {
  const typeNames = { particulier: 'Particuliers', entreprise: 'Entreprises', campagne: 'Campagnes' };
  const shownTypes = f ? [f] : ['particulier', 'entreprise', 'campagne'];
  const stepMax = Math.max(1, ...shownTypes.flatMap((tt) => s.byStep[tt].map((x) => x.count)));
  let body = '';
  for (const tt of shownTypes) {
    const steps = s.byStep[tt];
    body += '<h3>' + typeNames[tt] + '</h3>' + steps.map((x) =>
      '<div class="step-row clickable" data-dash-step="' + x.n + '" data-dash-type="' + tt + '" data-dash-label="' + esc(x.label) + '" role="button" tabindex="0">' +
      '<span class="step-label" title="' + esc(x.label) + '">Étape ' + x.n + ' — ' + esc(x.label) + '</span>' +
      '<span class="bar-track"><span class="bar-fill' + (x.count ? '' : ' sage') + '" style="display:block;width:' + Math.round((x.count / stepMax) * 100) + '%"></span></span>' +
      '<span class="step-nb">' + x.count + '</span></div>').join('');
  }
  return '<h2>Parcours — dossiers en cours par étape</h2><p class="dash-sub">Où en sont les dossiers, étape par étape.</p>' + body;
}

// Dossiers bloqués (style minimal : nom, motif, valeur à droite).
function blockedListHtml(s, f) {
  const blocked = s.blocked.filter((d) => !f || d.type_client === f);
  const all = state.dashboardDossiers || [];
  const rows = blocked.map((d) => {
    const full = all.find((x) => x.id === d.id);
    let val = 'À refaire';
    let valCls = 'muted-val';
    if (d.exception_label === 'Résultat en retard' && full && full.date_limite_resultat) {
      const over = Date.now() - new Date(full.date_limite_resultat).getTime();
      const hours = Math.max(0, Math.round(over / 3600000));
      val = hours >= 48 ? '−' + Math.round(hours / 24) + ' j' : '−' + hours + ' h';
      valCls = 'red';
    }
    return '<div class="lrow"><div><div class="nm"><a href="#/dossier/' + d.id + '">' + esc(d.code) + ' — ' + esc(d.nom) + '</a></div>' +
      '<div class="sub">' + esc(d.type_label) + ' · Étape : ' + esc(d.etape_label) + ' · ' + esc(d.exception_label) + (d.motif ? ' — ' + esc(d.motif) : '') + '</div></div>' +
      miniBars(d.id) + '<span class="val ' + valCls + '">' + esc(val) + '</span></div>';
  }).join('');
  return '<div class="list-card"><h2>Dossiers bloqués</h2>' +
    (blocked.length === 0 ? '<p class="muted">Aucun dossier bloqué.</p>' : rows) +
    (blocked.length ? '<button class="viewbtn" type="button" data-drill="bloque">Voir</button>' : '') + '</div>';
}

// Prochains rendez-vous (7 jours, style minimal).
function upcomingListHtml(s, f) {
  const upcoming = s.upcoming.filter((d) => !f || d.type_client === f);
  const today = new Date().toISOString().slice(0, 10);
  const rows = upcoming.map((d) => {
    const val = d.date_rdv === today ? 'Aujourd’hui' : fmtDay(d.date_rdv + 'T00:00:00');
    return '<div class="lrow"><div><div class="nm"><a href="#/dossier/' + d.id + '">' + esc(d.code) + ' — ' + esc(d.nom) + '</a></div>' +
      '<div class="sub">' + esc(d.type_label) + ' · RDV le ' + esc(fmtDate(d.date_rdv)) + '</div></div>' +
      miniBars(d.id) + '<span class="val">' + esc(val) + '</span></div>';
  }).join('');
  return '<div class="list-card"><h2>Prochains rendez-vous</h2>' +
    (upcoming.length === 0 ? '<p class="muted">Aucun rendez-vous dans les 7 prochains jours.</p>' : rows) +
    (upcoming.length ? '<button class="viewbtn" type="button" data-drill="rdv">Voir</button>' : '') + '</div>';
}

// Activité récente (style minimal).
function recentListHtml(s, f) {
  const recent = s.recent.filter((h) => !f || h.type_client === f);
  const rows = recent.map((h, i) =>
    '<div class="lrow"><div><div class="nm">' + esc(h.code || '') + ' — ' + esc(h.auteur) + '</div>' +
    '<div class="sub">' + esc(h.note || '') + (h.exception_label && !(h.note || '').includes(h.exception_label) ? ' · ' + esc(h.exception_label) : '') + '</div></div>' +
    miniBars(i + 11) + '<span class="val muted-val">' + esc(fmtDay(h.created_at)) + '</span></div>').join('');
  return '<h2>Activité récente</h2><p class="dash-sub">Les 10 derniers événements sur les dossiers.</p>' +
    (recent.length === 0 ? '<p class="muted">Aucune activité pour le moment.</p>' : rows);
}

// Dossiers du détail affiché (selon le clic et le filtre par type).
function drillDossiers() {
  const d = state.dashboardDrill;
  if (!d) return [];
  const f = state.dashboardFilter;
  let list = (state.dashboardDossiers || []).filter((x) => !f || x.type_client === f);
  if (d.kind === 'encours') list = list.filter((x) => x.statut === 'en cours');
  else if (d.kind === 'termine') list = list.filter((x) => x.statut === 'termine');
  else if (d.kind === 'bloque') list = list.filter((x) => x.bloque);
  else if (d.kind === 'step') list = list.filter((x) => x.type_client === d.type && x.statut === 'en cours' && x.etape_en_cours === d.step);
  else if (d.kind === 'typedossier') list = list.filter((x) => x.type_dossier === d.label && x.statut === 'en cours');
  else if (d.kind === 'rdv') {
    const today = new Date().toISOString().slice(0, 10);
    const in7 = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    list = list.filter((x) => x.type_client !== 'campagne' && x.statut === 'en cours' && !x.bloque && x.date_rdv >= today && x.date_rdv <= in7);
  }
  return list;
}

// Un seul écouteur pour tous les clics du tableau de bord (les cartes
// sont re-créées à chaque affichage, donc on ne peut pas attacher
// un écouteur par élément).
$('#dashboard-content').addEventListener('click', async (ev) => {
  const pill = ev.target.closest('[data-dash-filter]');
  if (pill) { state.dashboardFilter = pill.dataset.dashFilter; state.dashboardDrill = null; renderDashboard(); return; }
  if (ev.target.closest('[data-dash-refresh]')) { state.dashboardDossiers = null; state.dashboardDrill = null; await loadDashboard(); return; }
  if (ev.target.closest('[data-dash-close]')) { state.dashboardDrill = null; renderDashboard(); return; }
  const kpi = ev.target.closest('[data-drill]');
  if (kpi) {
    const kind = kpi.dataset.drill;
    const titles = { total: 'Tous les dossiers', encours: 'Dossiers en cours', termine: 'Dossiers terminés', bloque: 'Dossiers bloqués', rdv: 'Prochains rendez-vous' };
    state.dashboardDrill = { kind, title: titles[kind] || 'Dossiers' };
    await ensureDashboardDossiers();
    renderDashboard();
    scrollToDrill();
    return;
  }
  const step = ev.target.closest('[data-dash-step]');
  if (step) {
    state.dashboardDrill = { kind: 'step', type: step.dataset.dashType, step: parseInt(step.dataset.dashStep, 10), title: 'Étape ' + step.dataset.dashStep + ' — ' + step.dataset.dashLabel };
    await ensureDashboardDossiers();
    renderDashboard();
    scrollToDrill();
    return;
  }
  const td = ev.target.closest('[data-dash-typedossier]');
  if (td) {
    state.dashboardDrill = { kind: 'typedossier', label: td.dataset.dashTypedossier, title: 'Dossiers « ' + td.dataset.dashTypedossier + ' »' };
    await ensureDashboardDossiers();
    renderDashboard();
    scrollToDrill();
    return;
  }
  const typeRow = ev.target.closest('[data-dash-type]');
  if (typeRow) { state.dashboardFilter = typeRow.dataset.dashType; state.dashboardDrill = null; renderDashboard(); return; }
  const donut = ev.target.closest('[data-dash-donut]');
  if (donut) { state.dashboardDonut = donut.dataset.dashDonut; renderDashboard(); return; }
  const card = ev.target.closest('.dossier-card[data-id]');
  if (card) { go('#/dossier/' + card.dataset.id); return; }
});

function scrollToDrill() {
  const el = document.getElementById('dashboard-drilldown');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- Fiche dossier ---------- */
async function loadDossier(id) {
  if (!id) { go('#/board'); return; }
  // Ouverture directe d'une fiche (lien, rechargement) : les parcours
  // doivent être chargés avant l'affichage.
  await ensureMeta();
  const data = await api('/api/dossiers/' + encodeURIComponent(id));
  state.currentDossier = data;
  const d = data.dossier;
  const p = data.permissions;
  const journey = state.meta.journeys[d.type_client];
  const title = d.type_client === 'entreprise' ? d.nom_entreprise
    : d.type_client === 'campagne' ? d.nom_campagne : d.nom;
  // Frise des étapes : faites, en cours, à venir, sautées (branchement).
  const active = journey.filter((s) => {
    if (d.type_dossier === 'Sans prélèvement' && s.n === 4) return false;
    return true;
  }).map((s) => s.n);
  let timeline = '<div class="steps-timeline">';
  journey.forEach((s) => {
    let cls = '';
    if (!active.includes(s.n)) cls = 'skipped';
    else if (d.bloque && s.n === d.etape_en_cours) cls = 'blocked-step';
    else if (s.n < d.etape_en_cours) cls = 'done';
    else if (s.n === d.etape_en_cours) cls = 'current';
    timeline += '<span class="step-pill ' + cls + '">' + s.n + '. ' + esc(s.label) + '</span>';
  });
  timeline += '</div>';
  let fields = '';
  const row = (k, v) => '<div><dt>' + esc(k) + '</dt><dd>' + esc(v == null || v === '' ? '—' : v) + '</dd></div>';
  if (d.type_client === 'particulier') {
    fields = row('Nom du client', d.nom) + row('Téléphone', d.telephone) +
      row('Adresse du domicile', d.adresse_domicile) + row("Lieu d'intervention", d.lieu || 'À domicile') +
      row('Type de dossier', d.type_dossier) +
      (d.examen_long ? row('Examen long', 'Oui — délai de 3 jours') : '');
  } else if (d.type_client === 'entreprise') {
    fields = row("Nom de l'entreprise", d.nom_entreprise) + row('Nom du point focal', d.point_focal_nom) +
      row('Contact du point focal', d.point_focal_contact) + row('Fonction du point focal', d.fonction_point_focal) +
      row('Effectif prévu', d.effectif_prevu) +
      row('Type de dossier', d.type_dossier);
  } else {
    fields = row('Nom de la campagne', d.nom_campagne) + row('Dates de la campagne', d.dates_campagne) +
      row('Lieu de la campagne', d.lieu_campagne) +
      (d.nom_organisation ? row("Nom de l'organisation", d.nom_organisation) : '') +
      (d.type_organisation ? row("Type d'organisation", d.type_organisation) : '');
  }
  // Lignes communes : pas de date de RDV pour une campagne (seules les
  // dates de la campagne), pas de nombre de participants pour une
  // entreprise (seul l'effectif prévu compte).
  if (d.type_client !== 'campagne') fields += row('Date du RDV', fmtDate(d.date_rdv));
  if (d.type_client === 'particulier') {
    const nb = d.nombre_participants || 1;
    fields += row('Nombre de participants', nb > 1 ? 'Famille · ' + nb + ' participants' : '1 participant');
  } else if (d.type_client === 'campagne') {
    fields += row('Nombre de participants', d.nombre_participants);
  }
  // Le processus est automatique et fondé sur les rôles, pas sur une
  // personne : on montre le rôle responsable de l'étape en cours
  // (« À faire par »), jamais un intervenant assigné.
  fields += (actionLine(d) ? row('Qui doit agir', actionLine(d)) : '') +
    row('Statut', d.statut === 'termine' ? 'Terminé' : 'En cours') +
    (d.date_limite_resultat ? row('Date limite de résultat', fmtDateTime(d.date_limite_resultat)) : '');
  const historyHtml = data.history.length === 0 ? '<p class="muted">Aucun événement pour le moment.</p>' :
    '<ul class="history-list">' + data.history.map((h) => (
      '<li><time>' + fmtDateTime(h.created_at) + ' — ' + esc(h.auteur_nom || 'Système') + '</time>' +
      esc(h.note || '') +
      (h.exception_label ? ' <span class="badge badge-blocked">' + esc(h.exception_label) + '</span>' : '') + '</li>'
    )).join('') + '</ul>';
  let actions = '';
  const lateNow = d.bloque && d.exception === 'resultat_retard';
  if (p.canAdvance) actions += '<button class="btn btn-primary" id="btn-advance-open" type="button">' +
    (lateNow ? 'Valider l’étape (en retard)' : 'Valider l’étape et passer à la suivante') + '</button>';
  if (p.canSignalException) actions += '<button class="btn btn-danger" id="btn-exception-open" type="button">Signaler une exception</button>';
  if (p.canReprogram) actions += '<button class="btn btn-primary" id="btn-reprogram" type="button">Reprogrammer le RDV</button>';
  if (p.canResume) actions += '<button class="btn btn-secondary" id="btn-resume" type="button">Reprendre le parcours</button>';
  if (p.canClose) actions += '<button class="btn btn-ghost" id="btn-close" type="button">Clôturer le dossier bloqué</button>';
  if (p.canEdit) actions += '<a class="btn btn-ghost" href="#/edit/' + d.id + '">Modifier les informations</a>';
  const doneBox = d.statut === 'termine' && !d.exception
    ? '<div class="done-banner">✓ ' + esc(d.type_client === 'campagne' ? 'Rapport rendu — campagne terminée' : 'Résultats délivrés — dossier terminé') + '</div>'
    : (d.statut === 'termine' && d.exception ? '<div class="done-banner muted-banner">Dossier terminé — ' + esc(d.exception_label || '') + (d.motif_blocage ? ' : ' + esc(d.motif_blocage) : '') + '</div>' : '');
  const blockedBox = !d.bloque ? '' : (lateNow
    ? '<div class="blocked-banner">⚠ Bloqué — Résultat en retard : le délai est dépassé. ' + esc(d.action_role_label || '') + ' doit valider l’étape « ' + esc(d.etape_label || '') + ' » en priorité.</div>'
    : '<div class="blocked-banner">⚠ Dossier bloqué — ' + esc(d.exception_label || '') +
      (d.motif_blocage ? ' : ' + esc(d.motif_blocage) : '') +
      '<span class="banner-sub">' + (d.exception_reprogram ? 'L’examen n’a pas pu se faire. ' + esc(d.action_role_label || '') + ' doit fixer un nouveau rendez-vous : le parcours repartira à « RDV pris ».' : 'À reprendre par : ' + esc(d.action_role_label || '')) + '</span></div>');
  $('#dossier-detail').innerHTML =
    '<div class="page-head"><div><h1>' + esc(d.code) + '</h1>' +
    '<p class="muted">' + esc(JOURNEY_LABELS[d.type_client]) + ' — ' + esc(title || '—') + '</p></div>' +
    '<a class="btn btn-ghost" href="#/board">← Retour aux dossiers</a></div>' +
    blockedBox + doneBox +
    '<div class="card"><h2>Parcours</h2>' + timeline +
    '<p class="muted">Étape en cours : <strong>' + d.etape_en_cours + ' — ' + esc(d.etape_label || '') + '</strong>' +
    (d.etape_role_label ? ' · Rôle de l’étape : ' + esc(d.etape_role_label) : '') + '</p>' +
    '<div class="dossier-actions">' + (actions || (d.statut === 'termine'
      ? '<p class="muted">Dossier terminé : plus aucune action.</p>'
      : '<p class="muted">Vous voyez ce dossier, mais l’action revient à : ' + esc(d.action_role_label || '—') + '.</p>')) + '</div></div>' +
    '<div class="card"><h2>Informations du dossier</h2><dl class="kv">' + fields + '</dl></div>' +
    '<div class="card"><h2>Historique (immuable)</h2>' + historyHtml + '</div>';
  const openBtn = $('#btn-advance-open');
  if (openBtn) openBtn.addEventListener('click', () => openStatusModal('advance'));
  const excBtn = $('#btn-exception-open');
  if (excBtn) excBtn.addEventListener('click', () => openStatusModal('exception'));
  const reprogramBtn = $('#btn-reprogram');
  if (reprogramBtn) reprogramBtn.addEventListener('click', () => openReprogram(d));
  const resumeBtn = $('#btn-resume');
  if (resumeBtn) resumeBtn.addEventListener('click', async () => {
    try { await api('/api/dossiers/' + d.id + '/resume', { method: 'POST' }); toast('Parcours repris.'); loadDossier(d.id); }
    catch (e) { toast(e.message); }
  });
  const closeBtn = $('#btn-close');
  if (closeBtn) closeBtn.addEventListener('click', async () => {
    const reason = await askDialog({
      title: 'Clôturer le dossier bloqué',
      message: d.code + ' sera terminé sans aller au bout de son parcours. Cette action est définitive.',
      inputLabel: 'Motif de clôture',
      inputValue: 'Clôturé depuis un dossier bloqué.',
      confirmLabel: 'Clôturer le dossier',
      danger: true,
    });
    if (reason === null) return;
    try { await api('/api/dossiers/' + d.id + '/close', { method: 'POST', body: { reason } }); toast('Dossier clôturé.'); loadDossier(d.id); }
    catch (e) { toast(e.message); }
  });
}

/* ---------- Reprogrammer le RDV (Secrétariat) ---------- */
// Examen non fait (patient absent, prélèvement impossible) ou échantillon
// à refaire : la Secrétaire fixe un nouveau RDV, le parcours repart à
// l'étape 1 « RDV pris ».
function localToday() {
  const t = new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
}
function openReprogram(d) {
  const title = d.type_client === 'entreprise' ? d.nom_entreprise : d.nom;
  $('#reprogram-context').textContent = d.code + ' — ' + (title || '') + ' · ' + (d.exception_label || '') +
    (d.motif_blocage ? ' : ' + d.motif_blocage : '') + ' · RDV précédent : ' + fmtDate(d.date_rdv);
  const today = localToday();
  $('#rp-date').min = today;
  $('#rp-date').value = '';
  $('#rp-note').value = '';
  $('#rp-lieu-field').hidden = d.type_client !== 'particulier';
  $('#rp-lieu').value = d.lieu || 'À domicile';
  showError($('#error-reprogram'), '');
  openModal('#reprogram-modal', '#rp-date');
}
$('#form-reprogram').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const d = state.currentDossier && state.currentDossier.dossier;
  if (!d) return;
  const err = $('#error-reprogram');
  showError(err, '');
  const date = $('#rp-date').value;
  if (!date) { showError(err, 'La nouvelle date du rendez-vous est obligatoire.'); $('#rp-date').focus(); return; }
  if (date < localToday()) { showError(err, 'La nouvelle date ne peut pas être dans le passé.'); $('#rp-date').focus(); return; }
  const body = { date_rdv: date, note: $('#rp-note').value };
  if (d.type_client === 'particulier') body.lieu = $('#rp-lieu').value;
  const btn = ev.target.querySelector('button[type=submit]');
  setBusy(btn, true);
  try {
    await api('/api/dossiers/' + d.id + '/reprogram', { method: 'POST', body });
    closeModals();
    toast('RDV reprogrammé au ' + fmtDate(date) + ' — le dossier repart à « RDV pris ».');
    await loadDossier(d.id);
  } catch (e) { showError(err, e.message); }
  finally { setBusy(btn, false); }
});

/* ---------- Écran 4 : Changement de statut et exceptions ---------- */
async function openStatusModal(which) {
  const d = state.currentDossier && state.currentDossier.dossier;
  if (!d) return;
  const title = d.type_client === 'entreprise' ? d.nom_entreprise : d.type_client === 'campagne' ? d.nom_campagne : d.nom;
  $('#status-modal-title').textContent = which === 'advance' ? 'Changer le statut' : 'Signaler une exception';
  $('#status-modal-context').textContent = d.code + ' — ' + (title || '') + ' · étape actuelle ' + d.etape_en_cours + ' : ' + (d.etape_label || '');
  $('#form-advance').hidden = which !== 'advance';
  $('#form-exception').hidden = which !== 'exception';
  $('#advance-note').value = '';
  $('#exception-motif').value = '';
  if (which === 'advance') {
    // Une seule étape suivante, dans l'ordre du parcours et selon le type
    // du dossier (l'étape 4 est sautée pour « Sans prélèvement »).
    const next = state.currentDossier.next;
    $('#advance-next').innerHTML = next
      ? '<span class="muted small">Étape suivante</span><strong>' + next.n + '. ' + esc(next.label) + '</strong><span class="small">Notification à : ' + esc(next.role_label) + '</span>'
      : '<span class="muted small">Dernière étape</span><strong>Le parcours sera terminé</strong><span class="small">' + esc(d.etape_label || '') + ' — le dossier sera clos.</span>';
  }
  if (which === 'exception') {
    // Les exceptions dépendent du type de client du dossier
    // (décision d'Hervé, 22 nov. 2026).
    // Le serveur ne propose que les exceptions valables pour ce type de
    // client ET cette étape (ex. : « Patient absent à domicile » à
    // l'intervention d'un dossier à domicile seulement).
    const sel = $('#exception-type');
    sel.innerHTML = (state.currentDossier.exceptions || [])
      .map((e) => '<option value="' + esc(e.key) + '">' + esc(e.label) + (e.closes ? ' (termine le dossier)' : e.reprogram ? ' (la secrétaire reprogramme un RDV)' : ' (bloque le dossier)') + '</option>').join('');
  }
  showError($('#error-advance'), '');
  showError($('#error-exception'), '');
  openModal('#status-modal', which === 'advance' ? '#btn-advance' : '#exception-type');
}

/* Fenêtres : ouverture avec focus, fermeture par Annuler, ✕, Échap ou
   clic sur le fond ; le focus revient sur le bouton qui a ouvert. */
let modalReturnFocus = null;
function openModal(sel, focusSel) {
  modalReturnFocus = document.activeElement;
  $(sel).hidden = false;
  const f = focusSel && $(focusSel);
  if (f) setTimeout(() => f.focus(), 0);
}
// Fenêtre de confirmation de l'application (les fenêtres prompt/confirm
// du navigateur sont bloquées dans certains navigateurs intégrés).
// Renvoie le texte saisi (avec inputLabel), true (sans champ), ou null
// si l'utilisateur annule.
let askResolve = null;
function askDialog(opts) {
  return new Promise((resolve) => {
    if (askResolve) askResolve(null);
    askResolve = resolve;
    $('#ask-title').textContent = opts.title || 'Confirmer';
    $('#ask-message').textContent = opts.message || '';
    const hasInput = !!opts.inputLabel;
    $('#ask-input-field').hidden = !hasInput;
    $('#ask-input-label').textContent = opts.inputLabel || '';
    $('#ask-input').value = opts.inputValue || '';
    const btn = $('#ask-confirm');
    btn.textContent = opts.confirmLabel || 'Confirmer';
    btn.className = 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary');
    openModal('#ask-modal', hasInput ? '#ask-input' : '#ask-confirm');
  });
}
$('#form-ask').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const r = askResolve; askResolve = null;
  const value = $('#ask-input-field').hidden ? true : $('#ask-input').value.trim();
  closeModals();
  if (r) r(value);
});
function closeModals() {
  if (askResolve) { const r = askResolve; askResolve = null; r(null); }
  $$('.modal-overlay').forEach((m) => { m.hidden = true; });
  if (modalReturnFocus && document.contains(modalReturnFocus)) modalReturnFocus.focus();
  modalReturnFocus = null;
}
function closeStatusModal() { closeModals(); }
$$('.modal-overlay').forEach((m) => m.addEventListener('click', (ev) => {
  if (ev.target === m || ev.target.closest('[data-modal-cancel]')) closeModals();
}));
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && $$('.modal-overlay').some((m) => !m.hidden)) closeModals();
});
$('#form-advance').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const d = state.currentDossier.dossier;
  showError($('#error-advance'), '');
  const btn = $('#btn-advance');
  setBusy(btn, true);
  try {
    const res = await api('/api/dossiers/' + d.id + '/advance', { method: 'POST', body: { note: $('#advance-note').value } });
    closeStatusModal();
    toast(res.dossier.statut === 'termine' ? 'Statut mis à jour : parcours terminé.' : 'Statut mis à jour — étape ' + res.dossier.etape_en_cours + ' : ' + (res.dossier.etape_label || '') + '.');
    await loadDossier(d.id);
    loadNotifications();
  } catch (e) { showError($('#error-advance'), e.message); }
  finally { setBusy(btn, false); }
});
$('#form-exception').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const d = state.currentDossier.dossier;
  showError($('#error-exception'), '');
  const motif = $('#exception-motif').value.trim();
  if (!motif) { showError($('#error-exception'), 'Le motif est obligatoire.'); $('#exception-motif').focus(); return; }
  const btn = ev.target.querySelector('button[type=submit]');
  setBusy(btn, true);
  try {
    const res = await api('/api/dossiers/' + d.id + '/exception', { method: 'POST', body: { type: $('#exception-type').value, motif } });
    closeStatusModal();
    toast(res.dossier.statut === 'termine' ? 'Exception enregistrée : dossier terminé.' : 'Dossier bloqué — il apparaît en premier sur l’écran principal.');
    await loadDossier(d.id);
  } catch (e) { showError($('#error-exception'), e.message); }
  finally { setBusy(btn, false); }
});

/* ---------- Création / modification de dossier ---------- */
let dossierFormMode = 'create';
let dossierFormId = null;
function dossierFormTypeChanged() {
  const t = $('#df-type_client').value;
  $('#fs-particulier').hidden = t !== 'particulier';
  $('#fs-entreprise').hidden = t !== 'entreprise';
  $('#fs-campagne').hidden = t !== 'campagne';
  // Une campagne n'a qu'une seule date (les dates de la campagne) :
  // pas de date de RDV.
  $('#df-date_rdv-field').hidden = t === 'campagne';
  $('#df-date_rdv').required = t !== 'campagne';
  // Nombre de participants : toujours pour une campagne, pour un
  // particulier seulement quand c'est un dossier famille, jamais pour
  // une entreprise (seul l'effectif prévu compte).
  const famille = t === 'particulier' && $('#df-famille').checked;
  const showNb = t === 'campagne' || famille;
  $('#df-nombre_participants-field').hidden = !showNb;
  $('#df-nombre_participants').required = showNb;
  const nbInput = $('#df-nombre_participants');
  nbInput.min = famille ? 2 : 1;
  if (famille && Number(nbInput.value) < 2) nbInput.value = 2;
}
$('#df-type_client').addEventListener('change', dossierFormTypeChanged);
$('#df-famille').addEventListener('change', dossierFormTypeChanged);
async function openDossierForm(id) {
  await ensureMeta();
  dossierFormMode = id ? 'edit' : 'create';
  dossierFormId = id || null;
  $('#dossier-form-title').textContent = id ? 'Modifier le dossier' : 'Nouveau dossier';
  $('#btn-dossier-submit').textContent = id ? 'Enregistrer les modifications' : 'Créer le dossier';
  showError($('#error-dossier-form'), '');
  showOk($('#ok-dossier-form'), '');
  const form = $('#form-dossier');
  form.reset();
  $('#df-date_rdv').value = new Date().toISOString().slice(0, 10);
  if (id) {
    const data = await api('/api/dossiers/' + encodeURIComponent(id));
    const d = data.dossier;
    $('#df-type_client').value = d.type_client;
    $('#df-type_client').disabled = true;
    $('#df-date_rdv').value = d.date_rdv || '';
    $('#df-nombre_participants').value = d.nombre_participants || 1;
    $('#df-nom').value = d.nom || '';
    $('#df-telephone').value = d.telephone || '';
    $('#df-adresse_domicile').value = d.adresse_domicile || '';
    $('#df-lieu').value = d.lieu || 'À domicile';
    $('#df-famille').checked = d.type_client === 'particulier' && (d.nombre_participants || 1) > 1;
    $('#df-type_dossier').value = d.type_dossier || 'Avec prélèvement';
    $('#df-examen_long').checked = !!d.examen_long;
    $('#df-nom_entreprise').value = d.nom_entreprise || '';
    $('#df-point_focal_nom').value = d.point_focal_nom || '';
    $('#df-point_focal_contact').value = d.point_focal_contact || '';
    $('#df-fonction_point_focal').value = d.fonction_point_focal || '';
    $('#df-effectif_prevu').value = d.effectif_prevu == null ? '' : d.effectif_prevu;
    $('#df-type_dossier_ent').value = d.type_dossier || 'Avec prélèvement';
    $('#df-nom_campagne').value = d.nom_campagne || '';
    $('#df-dates_campagne').value = d.dates_campagne || '';
    $('#df-lieu_campagne').value = d.lieu_campagne || '';
    $('#df-nom_organisation').value = d.nom_organisation || '';
    $('#df-type_organisation').value = d.type_organisation || '';
    // Le type de dossier choisit le parcours (étape 4 ou 5) : on ne peut
    // plus le changer une fois le dossier passé à l'étape 4 ou 5.
    const typeLocked = d.etape_en_cours > 3;
    $('#df-type_dossier').disabled = typeLocked;
    $('#df-type_dossier_ent').disabled = typeLocked;
  } else {
    $('#df-type_client').disabled = false;
    $('#df-type_dossier').disabled = false;
    $('#df-type_dossier_ent').disabled = false;
  }
  dossierFormTypeChanged();
}
$('#form-dossier').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showError($('#error-dossier-form'), '');
  showOk($('#ok-dossier-form'), '');
  // C1 (revue, point 3) : le formulaire a novalidate, donc les required
  // ne bloquaient rien tout seuls. On vérifie ici, avant d'envoyer :
  // le navigateur montre le champ vide, le serveur reste le garde-fou.
  const form = $('#form-dossier');
  if (typeof form.checkValidity === 'function' && !form.checkValidity()) {
    if (typeof form.reportValidity === 'function') form.reportValidity();
    return;
  }
  const t = $('#df-type_client').value;
  const famille = t === 'particulier' && $('#df-famille').checked;
  const body = {
    type_client: t,
    // Campagne : pas de date de RDV (seules les dates de la campagne).
    date_rdv: t === 'campagne' ? null : $('#df-date_rdv').value,
    // Entreprise : pas de nombre de participants (seul l'effectif prévu).
    // Particulier sans famille : 1 participant.
    // Ni formule, ni intervenant assigné : le processus est automatique
    // et fondé sur les rôles (notes d'Hervé, 21 nov. 2026).
    nombre_participants: t === 'entreprise' ? null : (t === 'particulier' && !famille ? 1 : Number($('#df-nombre_participants').value)),
  };
  if (t === 'particulier') {
    body.nom = $('#df-nom').value.trim();
    body.telephone = $('#df-telephone').value.trim();
    body.adresse_domicile = $('#df-adresse_domicile').value.trim();
    body.lieu = $('#df-lieu').value;
    body.type_dossier = $('#df-type_dossier').value;
    body.examen_long = $('#df-examen_long').checked;
  } else if (t === 'entreprise') {
    body.nom_entreprise = $('#df-nom_entreprise').value.trim();
    body.point_focal_nom = $('#df-point_focal_nom').value.trim();
    body.point_focal_contact = $('#df-point_focal_contact').value.trim();
    body.fonction_point_focal = $('#df-fonction_point_focal').value.trim();
    body.effectif_prevu = $('#df-effectif_prevu').value === '' ? null : Number($('#df-effectif_prevu').value);
    body.type_dossier = $('#df-type_dossier_ent').value;
  } else {
    body.nom_campagne = $('#df-nom_campagne').value.trim();
    body.dates_campagne = $('#df-dates_campagne').value.trim();
    body.lieu_campagne = $('#df-lieu_campagne').value.trim();
    body.nom_organisation = $('#df-nom_organisation').value.trim();
    body.type_organisation = $('#df-type_organisation').value;
  }
  try {
    if (dossierFormMode === 'create') {
      const res = await api('/api/dossiers', { method: 'POST', body });
      toast('Dossier ' + res.dossier.code + ' créé.');
      go('#/dossier/' + res.dossier.id);
    } else {
      await api('/api/dossiers/' + dossierFormId, { method: 'PATCH', body });
      toast('Dossier modifié.');
      go('#/dossier/' + dossierFormId);
    }
  } catch (e) { showError($('#error-dossier-form'), e.message); }
});

/* ---------- Utilisateurs (Admin) ---------- */
async function loadUsers() {
  await ensureMeta();
  const data = await api('/api/users');
  state.users = data.users;
  const tb = $('#users-tbody');
  tb.innerHTML = data.users.map((u) => {
    const locked = u.locked ? ' <span class="badge badge-blocked">Verrouillé</span>' : '';
    const status = u.is_active ? '<span class="badge badge-active">Actif</span>' : '<span class="badge badge-inactive">Désactivé</span>';
    let actions = '<button class="btn btn-ghost btn-sm" data-act="edit" data-id="' + u.id + '" type="button">Modifier</button>';
    if (u.locked) actions += '<button class="btn btn-ghost btn-sm" data-act="unlock" data-id="' + u.id + '" type="button">Déverrouiller</button>';
    if (!u.hasPassword) actions += '<button class="btn btn-ghost btn-sm" data-act="resend" data-id="' + u.id + '" type="button">Renvoyer l’invitation</button>';
    else actions += '<button class="btn btn-ghost btn-sm" data-act="reset" data-id="' + u.id + '" type="button">Réinitialiser le mot de passe</button>';
    if (!u.is_admin) {
      actions += u.is_active
        ? '<button class="btn btn-ghost btn-sm" data-act="deactivate" data-id="' + u.id + '" type="button">Désactiver</button>'
        : '<button class="btn btn-ghost btn-sm" data-act="activate-user" data-id="' + u.id + '" type="button">Réactiver</button>';
    }
    // Fonction (le poste) et rôles (les droits) dans deux colonnes
    // séparées, pour ne jamais les confondre.
    const fonction = u.fonction ? esc(u.fonction) : '<span class="muted">À compléter</span>';
    const roleChips = u.roles.map((r) => '<span class="role-chip' + (r === 'admin' ? ' role-admin' : '') + '">' + esc(state.meta.roles[r] || r) + '</span>').join('');
    return '<tr><td><strong>' + esc(u.full_name) + '</strong>' + locked + '</td><td>' + fonction + '</td>' +
      '<td>' + roleChips + '</td><td><span class="small">' + esc(u.username) + '</span><br><span class="small muted">' + esc(u.email) + '</span></td><td>' + status + '</td>' +
      '<td>' + (u.last_login_at ? fmtDateTime(u.last_login_at) : '<span class="muted">Jamais</span>') + '</td><td class="actions-cell">' + actions +
      '<div class="reassign-box" id="reassign-' + u.id + '" hidden></div></td></tr>';
  }).join('');
  try {
    const logs = await api('/api/admin/auth-logs');
    $('#auth-logs-tbody').innerHTML = logs.logs.map((l) => (
      '<tr><td>' + fmtDateTime(l.created_at) + '</td><td>' + esc(l.email || '—') + '</td><td>' + esc(l.evenement) + '</td><td>' + esc(l.ip || '—') + '</td></tr>'
    )).join('') || '<tr><td colspan="4" class="muted">Aucune ligne.</td></tr>';
  } catch (e) {
    $('#auth-logs-tbody').innerHTML = '<tr><td colspan="4" class="muted">Journal indisponible.</td></tr>';
  }
}
async function onUserAction(ev) {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.dataset.id;
  const act = btn.dataset.act;
  const user = state.users.find((u) => String(u.id) === String(id));
  showOk($('#ok-users'), '');
  try {
    if (act === 'edit') { openUserEdit(user); return; }
    if (act === 'unlock') {
      await api('/api/users/' + id + '/unlock', { method: 'POST' });
      toast('Compte déverrouillé.');
    } else if (act === 'resend') {
      const res = await api('/api/users/' + id + '/resend-invitation', { method: 'POST' });
      await loadUsers();
      showOk($('#ok-users'), 'Nouvelle invitation pour ' + (user ? user.full_name : '') + ' (valable 48 h). Version de test, sans e-mail : ' + res.activationUrl);
      return;
    } else if (act === 'reset') {
      if (!(await askDialog({ title: 'Réinitialiser le mot de passe', message: 'Un lien de réinitialisation (1 h, usage unique) sera créé pour ' + (user ? user.full_name : 'ce compte') + '. Ses sessions en cours seront fermées.', confirmLabel: 'Réinitialiser' }))) return;
      const res = await api('/api/users/' + id + '/reset-password', { method: 'POST' });
      await loadUsers();
      showOk($('#ok-users'), 'Lien de réinitialisation pour ' + (user ? user.full_name : '') + ' (valable 1 h, usage unique). Version de test, sans e-mail : ' + res.resetUrl);
      return;
    } else if (act === 'activate-user') {
      await api('/api/users/' + id, { method: 'PATCH', body: { is_active: 1 } });
      toast('Compte réactivé.');
    } else if (act === 'deactivate') {
      await deactivateUser(id, user);
      return;
    }
    loadUsers();
  } catch (e) {
    if (e.data && e.data.openCount) {
      showReassignBox(id, user, e.data.openCount);
    } else {
      toast(e.message);
    }
  }
}
$('#users-tbody').addEventListener('click', onUserAction);

// Modifier un compte : nom d'utilisateur, nom complet, e-mail, rôles.
let userEditId = null;
function openUserEdit(user) {
  if (!user) return;
  userEditId = user.id;
  $('#ue-username').value = user.username || '';
  $('#ue-full_name').value = user.full_name || '';
  $('#ue-email').value = user.email || '';
  $('#ue-fonction').value = user.fonction || '';
  const isAdmin = !!user.is_admin;
  $('#ue-roles-field').hidden = isAdmin;
  $('#ue-admin-note').hidden = !isAdmin;
  $$('input[name="ue-role"]').forEach((c) => { c.checked = user.roles.includes(c.value); });
  showError($('#error-user-edit'), '');
  $('#user-edit-title').textContent = 'Modifier le compte — ' + user.full_name;
  openModal('#user-edit-modal', '#ue-full_name');
}
$('#form-user-edit').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showError($('#error-user-edit'), '');
  const user = state.users.find((u) => u.id === userEditId);
  const body = {
    username: $('#ue-username').value.trim(),
    full_name: $('#ue-full_name').value.trim(),
    email: $('#ue-email').value.trim(),
    fonction: $('#ue-fonction').value.trim(),
  };
  if (!body.username || !body.full_name || !body.email) { showError($('#error-user-edit'), 'Ce champ est obligatoire : nom d’utilisateur, nom complet et adresse e-mail.'); return; }
  if (!body.fonction) { showError($('#error-user-edit'), 'Ce champ est obligatoire : fonction / poste.'); $('#ue-fonction').focus(); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) { showError($('#error-user-edit'), "L'adresse e-mail n'est pas valide."); return; }
  if (user && !user.is_admin) {
    body.roles = $$('input[name="ue-role"]:checked').map((c) => c.value);
    if (body.roles.length === 0) { showError($('#error-user-edit'), 'Choisissez au moins un rôle.'); return; }
  }
  const btn = ev.target.querySelector('button[type=submit]');
  setBusy(btn, true);
  try {
    const res = await api('/api/users/' + userEditId, { method: 'PATCH', body });
    closeModals();
    await loadUsers();
    showOk($('#ok-users'), 'Compte modifié : ' + res.user.full_name + '.');
    // Si l'Admin s'est modifié lui-même, le « Bonjour, … » suit.
    if (state.me && res.user.id === state.me.id) setMe({ ...state.me, ...res.user });
  } catch (e) { showError($('#error-user-edit'), e.message); }
  finally { setBusy(btn, false); }
});

async function deactivateUser(id, user) {
  if (!(await askDialog({ title: 'Désactiver le compte', message: (user ? user.full_name : 'Cet utilisateur') + ' ne pourra plus se connecter. Le compte n’est pas supprimé : son nom reste dans l’historique.', confirmLabel: 'Désactiver', danger: true }))) return;
  await api('/api/users/' + id, { method: 'PATCH', body: { is_active: 0 } });
  toast('Compte désactivé.');
  loadUsers();
}
function showReassignBox(id, user, openCount) {
  const box = $('#reassign-' + id);
  if (!box) return;
  const others = state.users.filter((u) => u.is_active && String(u.id) !== String(id));
  box.innerHTML = '<p class="small" style="margin:8px 0">Ce compte a ' + openCount + ' dossier(s) en cours. Réassigner à :</p>' +
    '<select id="reassign-select-' + id + '">' + others.map((u) => '<option value="' + u.id + '">' + esc(u.full_name) + '</option>').join('') + '</select> ' +
    '<button class="btn btn-secondary btn-sm" id="reassign-confirm-' + id + '" type="button">Désactiver et réassigner</button>';
  box.hidden = false;
  $('#reassign-confirm-' + id).addEventListener('click', async () => {
    try {
      await api('/api/users/' + id, { method: 'PATCH', body: { is_active: 0, reassign_to: Number($('#reassign-select-' + id).value) } });
      toast('Compte désactivé, dossiers réassignés.');
      loadUsers();
    } catch (e) { toast(e.message); }
  });
}

/* ---------- Ajout d'un compte (Admin) ---------- */
/* Rôles dans l'application ≠ fonction / poste.
   - La fonction est le métier réel (texte libre, information seulement).
   - Un rôle dit quelles étapes des dossiers la personne peut valider.
   La liste des rôles est construite à partir des parcours envoyés par le
   serveur : chaque rôle affiche exactement les étapes qu'il valide. */
const ROLE_ORDER = ['secretariat', 'intervention', 'technicien', 'biologiste', 'resident'];
const PARCOURS_NAMES = { particulier: 'Particulier', entreprise: 'Entreprise', campagne: 'Campagne' };
// « Particulier : 1. RDV pris, 2. RDV confirmé » … pour un rôle donné.
function roleStepsLines(role) {
  const j = (state.meta && state.meta.journeys) || {};
  return Object.keys(PARCOURS_NAMES)
    .map((t) => {
      const steps = (j[t] || []).filter((s) => s.role === role);
      return steps.length ? PARCOURS_NAMES[t] + ' : ' + steps.map((s) => s.n + '. ' + s.label).join(', ') : '';
    })
    .filter(Boolean);
}
function renderRoleLists() {
  $$('.roles-list').forEach((box) => {
    const name = box.dataset.roleName;
    box.innerHTML = ROLE_ORDER.map((r) => {
      const lines = roleStepsLines(r);
      return '<label class="role-option"><input type="checkbox" name="' + name + '" value="' + r + '">' +
        '<span class="role-text"><strong>' + esc(state.meta.roles[r] || r) + '</strong>' +
        '<small>Valide : ' + (lines.length ? lines.map(esc).join(' · ') : '—') + '</small></span></label>';
    }).join('');
  });
}
// Aperçu à droite du formulaire : nom, fonction, rôles et étapes.
function updateUserNewPreview() {
  const name = $('#un-full_name').value.trim();
  $('#preview-greeting').textContent = 'Bonjour, ' + (name || '…');
  $('#preview-fonction').textContent = $('#un-fonction').value.trim() || '—';
  const roles = $$('input[name="un-role"]:checked').map((c) => c.value);
  $('#preview-roles').textContent = roles.length ? roles.map((r) => state.meta.roles[r] || r).join(', ') : 'Aucun rôle choisi';
  // Une ligne par parcours, avec toutes les étapes des rôles cochés.
  const j = state.meta.journeys || {};
  const lines = Object.keys(PARCOURS_NAMES).map((t) => {
    const steps = (j[t] || []).filter((s) => roles.includes(s.role));
    return steps.length ? PARCOURS_NAMES[t] + ' : étapes ' + steps.map((s) => s.n).join(', ') : '';
  }).filter(Boolean);
  $('#preview-steps').innerHTML = lines.length ? lines.map((l) => '<span class="preview-line">' + esc(l) + '</span>').join('') : '—';
}
$('#form-user-new').addEventListener('input', updateUserNewPreview);
$('#form-user-new').addEventListener('change', updateUserNewPreview);
function resetUserNewForm() {
  $('#form-user-new').reset();
  $('#un-must_change').checked = true;
  showError($('#error-user-new'), '');
  if (state.meta) updateUserNewPreview();
}
$('#form-user-new').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = $('#error-user-new');
  showError(err, '');
  const roles = $$('input[name="un-role"]:checked').map((c) => c.value);
  const body = {
    username: $('#un-username').value.trim(),
    full_name: $('#un-full_name').value.trim(),
    fonction: $('#un-fonction').value.trim(),
    email: $('#un-email').value.trim(),
    password: $('#un-password').value,
    roles,
    is_active: Number($('#un-active').value),
    must_change_password: $('#un-must_change').checked,
  };
  // Mêmes règles que le serveur, pour un message immédiat sous le formulaire.
  if (!body.full_name) { showError(err, 'Ce champ est obligatoire : nom complet.'); $('#un-full_name').focus(); return; }
  if (!body.fonction) { showError(err, 'Ce champ est obligatoire : fonction / poste (ex. : Secrétaire médicale).'); $('#un-fonction').focus(); return; }
  if (!body.username) { showError(err, "Ce champ est obligatoire : nom d'utilisateur."); $('#un-username').focus(); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) { showError(err, "L'adresse e-mail n'est pas valide."); $('#un-email').focus(); return; }
  if (body.password.length < 10 || !/[A-Za-z]/.test(body.password) || !/[0-9]/.test(body.password)) {
    showError(err, 'Mot de passe : minimum 10 caractères, avec des lettres et des chiffres.'); $('#un-password').focus(); return;
  }
  if (roles.length === 0) { showError(err, 'Choisissez au moins un rôle dans l’application.'); $('input[name="un-role"]').focus(); return; }
  const btn = ev.target.querySelector('button[type=submit]');
  setBusy(btn, true);
  try {
    const res = await api('/api/users', { method: 'POST', body });
    // Retour à l'écran « Utilisateurs » avec le message de confirmation.
    // Version de test : pas d'e-mail branché, le lien s'affiche ici.
    state.usersFlash = 'Compte créé : ' + res.user.full_name + '. Un lien d’activation a été envoyé par e-mail.' +
      (res.activationUrl ? ' (Version de test, sans e-mail — lien valable 48 h : ' + res.activationUrl + ')' : '');
    resetUserNewForm();
    go('#/users');
  } catch (e) { showError(err, e.message); }
  finally { setBusy(btn, false); }
});

/* ---------- Profil : changement de mot de passe ---------- */
function openProfile() {
  const u = state.me;
  $('#profile-summary').textContent = u ? (u.full_name + (u.fonction ? ' — ' + u.fonction : '') + ' — ' + u.email +
    ' — Rôles dans l’application : ' + u.roles.map((r) => (state.meta && state.meta.roles[r]) || r).join(', ')) : '';
  $('#form-profile').reset();
  showError($('#error-profile'), '');
}
$('#form-profile').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = $('#error-profile');
  showError(err, '');
  const currentPassword = $('#pf-current').value;
  const newPassword = $('#pf-new').value;
  if (!currentPassword || !newPassword) { showError(err, 'Ce champ est obligatoire : mot de passe actuel et nouveau mot de passe.'); return; }
  const btn = ev.target.querySelector('button[type=submit]');
  setBusy(btn, true);
  try {
    await api('/api/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
    // Le serveur ferme toutes les sessions : on se reconnecte.
    state.me = null;
    setMe(null);
    toast('Mot de passe changé. Reconnectez-vous avec le nouveau mot de passe.');
    go('#/login');
  } catch (e) { showError(err, e.message); }
  finally { setBusy(btn, false); }
});

/* ---------- Démarrage ---------- */
window.addEventListener('hashchange', router);
document.addEventListener('DOMContentLoaded', () => {
  // Premier rendu : vérifie une session existante avant d'afficher la connexion.
  api('/api/auth/me').then((me) => { setMe(me.user); router(); }).catch(() => { router(); });
});
