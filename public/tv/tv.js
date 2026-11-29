/* UNIP2 — aplicativo de compartilhamento de transmissão via P2P
   (cliente de Smart TV em ES5 estrito, compatível com engines antigas).
   Sem arrow functions, template literals, let/const, for-of, class, fetch.
   Telas: splash → login → guia (EPG) ↔ player (+ overlay de transmissões). */
'use strict';

/* ============================== util ============================== */
function $id(id) { return document.getElementById(id); }
function mk(tag, cls, text) {
  var d = document.createElement(tag);
  if (cls) d.className = cls;
  if (text != null) d.textContent = text;
  return d;
}
function pad2(n) { n = Math.floor(n); return (n < 10 ? '0' : '') + n; }
function hhmm(ts) { var d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function setTransform(el, x, y) {
  var t = 'translate(' + x + 'px,' + y + 'px)';
  try { el.style.webkitTransform = t; } catch (e) {}
  el.style.transform = t;
}
function xhrJSON(method, url, body) {
  return new Promise(function (resolve, reject) {
    var x;
    try { x = new XMLHttpRequest(); } catch (e) { reject(e); return; }
    x.open(method, url, true);
    if (body) x.setRequestHeader('Content-Type', 'application/json');
    x.timeout = 30000;
    x.onload = function () {
      var data = null;
      try { data = JSON.parse(x.responseText); } catch (e) {}
      if (x.status >= 200 && x.status < 300) resolve(data);
      else reject({ status: x.status, data: data });
    };
    x.onerror = function () { reject({ status: 0 }); };
    x.ontimeout = function () { reject({ status: 0 }); };
    x.send(body ? JSON.stringify(body) : null);
  });
}

/* ============================ constantes =========================== */
var ROW_H = 56;
var PXM = 5;                       /* px por minuto */
var WINDOW_MIN = 48 * 60;          /* janela da grade: hoje + amanhã */
var TICK_PX = 30 * PXM;
var ZAP_DEBOUNCE_MS = 240;
var DIGIT_COMMIT_MS = 1200;
var BACK_CODES = { 461: 1, 10009: 1, 27: 1, 8: 1 };

/* ============================== estado ============================= */
var S = {
  screen: 'splash',
  user: null,
  catalog: null,
  epg: {},
  cats: [],
  catIdx: 1,
  catFilter: 'all',
  list: [],
  chanIdx: 0,
  gridRow: 0,
  gridCol: 0,
  zone: 'chans',            /* cats | chans | grid | events */
  evIdx: 0,
  evRows: [],
  overlay: false,
  ovZone: 'ovChans',
  ovCatIdx: 1,
  ovFilter: 'all',
  ovList: [],
  ovChanIdx: 0,
  playing: null,
  hls: null,
  pendingGesture: false,
  dayStart: 0,
  rowDivs: [],
  rowProg: [],
  rowFilled: [],
  chanEls: [],
  chanImgs: [],
  catEls: [],
  evCatEls: [],
  zapSteps: 0,
  zapTimer: null,
  digitBuf: '',
  digitTimer: null,
  bannerTimer: null,
  scrollPending: false,
  liIdx: 0,
};

/* ============================ elementos ============================ */
var gridEl, gridInnerEl, tlInnerEl, chanInnerEl, nowEl, evEl;
var ovChanInnerEl;

/* ============================== API ================================ */
function apiMe() { return xhrJSON('GET', '/api/auth/me'); }
function apiLogin(login, password) { return xhrJSON('POST', '/api/auth/login', { login: login, password: password }); }
function apiChannels() { return xhrJSON('GET', '/api/channels'); }
function apiEpg() { return xhrJSON('GET', '/api/epg'); }
function apiStreamUrl(channelId) { return xhrJSON('GET', '/api/stream-url?channel=' + encodeURIComponent(channelId)); }

/* ============================= telas =============================== */
function showScreen(name) {
  var ids = ['scr-splash', 'scr-login', 'scr-guide', 'scr-player'];
  for (var i = 0; i < ids.length; i++) $id(ids[i]).className = 'screen' + (ids[i] === 'scr-' + name ? '' : ' hidden');
  if (name !== 'player') hideOverlay();
}

function toast(msg, warn, ms) {
  var t = $id('toast');
  t.textContent = msg;
  t.className = warn ? 'warn' : '';
  if (toast.timer) clearTimeout(toast.timer);
  toast.timer = setTimeout(function () { t.className = 'hidden'; }, ms || 3500);
}

/* ============================== boot =============================== */
function boot() {
  $id('sp-status').textContent = 'Conectando…';
  apiMe().then(function (r) {
    if (r && r.user) {
      S.user = r.user;
      loadData();
    } else {
      showLogin(null);
    }
  }).catch(function () {
    $id('sp-status').textContent = 'Servidor indisponível — pressione OK para tentar de novo';
  });
}

function loadData() {
  $id('sp-status').textContent = 'Carregando transmissões…';
  Promise.all([apiChannels(), apiEpg()]).then(function (rs) {
    S.catalog = rs[0] || { categories: [], channels: [], events: [] };
    S.catalogAt = Date.now();
    S.epg = (rs[1] && rs[1].epg) || {};
    initGuide();
  }).catch(function (e) {
    if (e && e.status === 401) { showLogin('Sessão expirada. Entre novamente.'); return; }
    $id('sp-status').textContent = 'Falha ao carregar transmissões — pressione OK para tentar de novo';
  });
}

/* Agenda sempre atualizada: revalida catálogo+EPG em silêncio quando os dados
 * têm ≥5min — chamado ao voltar do player e por um timer no guia (nunca
 * durante o playback). Preserva zona/seleção do guia. */
function refreshGuideData() {
  if (S.screen !== 'guide' || !S.catalog) return;
  if (Date.now() - (S.catalogAt || 0) < 5 * 60 * 1000) return;
  apiChannels().then(function (c) {
    if (!c || S.screen !== 'guide') return;
    S.catalog = c;
    S.catalogAt = Date.now();
    apiEpg().then(function (r) {
      if (S.screen !== 'guide') return;
      S.epg = (r && r.epg) || {};
      renderGuide();
      S.catIdx = clamp(S.catIdx, 0, Math.max(0, S.cats.length - 1));
      if (S.zone === 'cats') focusCats();
      else if (S.zone === 'grid') focusGrid();
      else focusChans();
    }).catch(function () {});
  }).catch(function () {});
}

/* ============================== login ============================== */
function showLogin(errMsg) {
  showScreen('login');
  S.screen = 'login';
  S.liIdx = 0;
  $id('li-err').textContent = errMsg || '';
  var saved = '';
  try { saved = localStorage.getItem('p2ptv.email') || ''; } catch (e) {}
  if (saved && !$id('li-email').value) $id('li-email').value = saved;
  try { $id('li-email').focus(); } catch (e) {}
}

function loginKey(e, k) {
  var tgt = e.target || {};
  var isInput = tgt.tagName === 'INPUT';
  if (k === 13) {
    e.preventDefault();
    if (isInput) {
      if (tgt.id === 'li-email') { try { $id('li-pass').focus(); } catch (err) {} S.liIdx = 1; }
      else doLogin();
    } else doLogin();
    return;
  }
  if (isInput) return;               /* digitação livre (backspace etc.) */
  if (k === 38 || k === 40) {
    e.preventDefault();
    var order = ['li-email', 'li-pass', 'li-btn'];
    S.liIdx = (S.liIdx + (k === 40 ? 1 : order.length - 1)) % order.length;
    try { $id(order[S.liIdx]).focus(); } catch (err) {}
  }
}

function doLogin() {
  var email = $id('li-email').value.replace(/^\s+|\s+$/g, '');
  var pass = $id('li-pass').value;
  if (!email || !pass) { $id('li-err').textContent = 'Informe e-mail (ou número) e a senha.'; return; }
  var btn = $id('li-btn');
  btn.textContent = 'Entrando…';
  $id('li-err').textContent = '';
  apiLogin(email, pass).then(function (r) {
    btn.textContent = 'Entrar';
    if (r && r.user) {
      S.user = r.user;
      try { localStorage.setItem('p2ptv.email', email); } catch (e) {}
      loadData();
    } else {
      $id('li-err').textContent = 'Credenciais inválidas.';
    }
  }).catch(function (e) {
    btn.textContent = 'Entrar';
    $id('li-err').textContent = (e && e.data && e.data.error) || 'Falha ao entrar. Tente novamente.';
  });
}

/* ========================= dados derivados ========================= */
function hasEpg(ch) {
  var ps = S.epg[ch.id];
  return !!(ps && ps.length > 0);
}

/* Regra permanente: canais COM EPG sempre acima dos SEM EPG (estável). */
function buildList(filter) {
  var all = S.catalog ? S.catalog.channels : [];
  var arr = [];
  if (!filter || filter === 'all') {
    arr = all.slice(0);
  } else {
    for (var i = 0; i < all.length; i++) {
      if (all[i].categoryIds.indexOf(filter) >= 0) arr.push(all[i]);
    }
  }
  var withE = [], noE = [];
  for (var j = 0; j < arr.length; j++) {
    if (hasEpg(arr[j])) withE.push(arr[j]); else noE.push(arr[j]);
  }
  return withE.concat(noE);
}

function buildCats() {
  var chs = S.catalog ? S.catalog.channels : [];
  /* Rail "Eventos" removida: a agenda esportiva chega do servidor como a
   * categoria "ao-vivo" (renomeada "Agenda esportiva"). */
  var list = [{ id: 'all', name: 'Todas as transmissões', cnt: chs.length }];
  var cats = S.catalog ? S.catalog.categories : [];
  for (var i = 0; i < cats.length; i++) {
    var c = 0;
    for (var j = 0; j < chs.length; j++) {
      if (chs[j].categoryIds.indexOf(cats[i].id) >= 0) c++;
    }
    list.push({ id: cats[i].id, name: cats[i].name, cnt: c });
  }
  S.cats = list;
}

var catById = {};
function catNamesOf(ch) {
  var out = [];
  for (var i = 0; i < ch.categoryIds.length && out.length < 2; i++) {
    var c = catById[ch.categoryIds[i]];
    if (c) out.push(c.name);
  }
  return out.join(' · ');
}

function findProgNow(ch) {
  var ps = S.epg[ch.id];
  if (!ps) return null;
  var now = Date.now();
  for (var i = 0; i < ps.length; i++) {
    var s = Date.parse(ps[i].start), e = Date.parse(ps[i].end);
    if (!isNaN(s) && !isNaN(e) && s <= now && now < e) return ps[i];
  }
  return null;
}

function programsFor(ch) {
  var ps = S.epg[ch.id];
  if (!ps || !ps.length) return null;
  var winEnd = S.dayStart + WINDOW_MIN * 60000;
  var out = [];
  for (var i = 0; i < ps.length; i++) {
    var s = Date.parse(ps[i].start), e = Date.parse(ps[i].end);
    if (isNaN(s) || isNaN(e)) continue;
    if (e <= S.dayStart || s >= winEnd) continue;
    out.push({ t: ps[i].title, s: s, e: e });
  }
  return out;
}

/* ========================= guia: construção ======================== */
function initGuide() {
  catById = {};
  var cats = S.catalog ? S.catalog.categories : [];
  for (var i = 0; i < cats.length; i++) catById[cats[i].id] = cats[i];

  gridEl = $id('g-grid');
  gridInnerEl = $id('g-grid-inner');
  tlInnerEl = $id('g-tl-inner');
  chanInnerEl = $id('g-chans-inner');
  nowEl = $id('g-now');
  if (!evEl) {
    evEl = mk('div');
    evEl.style.cssText = 'position:absolute;left:0;top:0;right:0;bottom:0;overflow-y:auto;background:#0e0e11;display:none;';
    $id('g-canvas').appendChild(evEl);
  }

  $id('gh-user').textContent = S.user ? (S.user.name || S.user.email || '') : '';
  var outage = S.catalog && S.catalog.source && S.catalog.source.outageSince;
  $id('gh-outage').className = outage ? '' : 'hidden';

  gridEl.addEventListener('scroll', onGridScroll);
  window.addEventListener('resize', onGridScroll);

  S.catFilter = 'all';
  S.catIdx = 0; /* 'all' é a primeira categoria (sem rail Eventos) */
  S.zone = 'chans';
  S.chanIdx = 0;
  S.gridRow = 0;
  S.gridCol = 0;
  renderGuide();
  showScreen('guide');
  S.screen = 'guide';
  /* A grade estava display:none durante renderGuide → o scrollLeft para o
     "agora" foi ignorado. Reposiciona agora que a tela está visível. */
  if (S.catFilter !== 'events' && gridEl) {
    gridEl.scrollLeft = Math.max(0, minutesNow() * PXM - 80);
  }
  startTimers();
  var src = S.catalog && S.catalog.source;
  if (src && src.ok === false) toast(src.error || 'Catálogo indisponível no momento.', true, 6000);
  else if (src && src.outageSince) toast('Fonte das transmissões fora do ar — reconexão automática.', true, 6000);
  else toast('Bem-vindo' + (S.user && S.user.name ? ', ' + S.user.name : '') + '!');
  if (S.catFilter === 'events') focusEvents();
  else focusChans();
}

function startTimers() {
  if (startTimers.done) return;
  startTimers.done = true;
  function tickClock() {
    var d = new Date();
    $id('gh-clock').textContent = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  tickClock();
  setInterval(tickClock, 30000);
  setInterval(function () { positionNowLine(); paintGrid(); }, 60000);
  setInterval(refreshGuideData, 5 * 60 * 1000); /* agenda sempre atualizada */
}

function renderGuide() {
  buildCats();
  S.list = buildList(S.catFilter);
  S.dayStart = new Date(new Date().setHours(0, 0, 0, 0)).getTime();

  renderCatsCol($id('g-cats'), false);
  renderEventsMode();

  if (S.catFilter !== 'events') {
    renderChanColumn(chanInnerEl, S.list, S.chanImgs = [], function (ch) { playChannel(ch); });
    renderTimeline();
    renderRows();
    paintGrid();
    positionNowLine();
    var nowX = minutesNow() * PXM;
    gridEl.scrollLeft = Math.max(0, nowX - 80);
    gridEl.scrollTop = clamp(S.chanIdx * ROW_H - gridEl.clientHeight / 2 + ROW_H / 2, 0, Math.max(0, S.list.length * ROW_H - gridEl.clientHeight));
    syncFromScroll();
    ensureLogos();
  }
}

function renderEventsMode() {
  if (S.catFilter === 'events') {
    $id('g-tl').style.display = 'none';
    $id('g-chans').style.display = 'none';
    gridEl.style.display = 'none';
    evEl.style.display = 'block';
    evEl.style.left = '0px';
    buildEvents();
  } else {
    $id('g-tl').style.display = 'block';
    $id('g-chans').style.display = 'block';
    gridEl.style.display = 'block';
    evEl.style.display = 'none';
  }
}

function minutesNow() {
  var d = new Date();
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

function renderCatsCol(container, isOverlay) {
  container.innerHTML = '';
  var els = [];
  for (var i = 0; i < S.cats.length; i++) {
    (function (idx) {
      var c = S.cats[idx];
      var d = mk('div', 'cat' + ((isOverlay ? S.ovFilter : S.catFilter) === c.id ? ' on' : ''));
      var nm = mk('span', '', c.name);
      var ct = mk('span', 'cnt', String(c.cnt));
      d.appendChild(nm); d.appendChild(ct);
      d.onclick = function () {
        if (isOverlay) overlayApplyCat(idx); else applyCat(idx);
      };
      container.appendChild(d);
      els.push(d);
    })(i);
  }
  if (isOverlay) S.evCatEls = els; else S.catEls = els;
}

function renderChanColumn(inner, list, imgs, onPlay) {
  inner.innerHTML = '';
  inner.style.height = (list.length * ROW_H) + 'px';
  imgs.length = 0;
  var playingId = S.playing ? S.playing.id : null;
  for (var i = 0; i < list.length; i++) {
    (function (idx) {
      var ch = list[idx];
      var d = mk('div', 'chan' + (playingId === ch.id ? ' playing' : ''));
      d.style.top = (idx * ROW_H) + 'px';
      var num = mk('div', 'cnum', ch.num ? String(ch.num) : '·');
      var lg = mk('div', 'clogo');
      if (ch.logo) {
        var im = document.createElement('img');
        im.setAttribute('data-src', ch.logo);
        im.onerror = (function (box) {
          return function () { box.innerHTML = (ch.name || '?').charAt(0).toUpperCase(); };
        })(lg);
        lg.appendChild(im);
        imgs.push(im);
      } else {
        lg.textContent = (ch.name || '?').charAt(0).toUpperCase();
      }
      var info = mk('div', 'cinfo');
      info.appendChild(mk('div', 'cname', ch.name));
      info.appendChild(mk('div', 'csub', catNamesOf(ch)));
      d.appendChild(num); d.appendChild(lg); d.appendChild(info);
      d.onclick = function () { onPlay(ch); };
      inner.appendChild(d);
    })(i);
  }
  /* células capturadas para o foco D-pad (coluna do guia) */
  if (inner === chanInnerEl) {
    S.chanEls = [];
    var kids = inner.getElementsByClassName('chan');
    for (var j = 0; j < kids.length; j++) S.chanEls.push(kids[j]);
  }
}

function renderTimeline() {
  tlInnerEl.innerHTML = '';
  tlInnerEl.style.width = (WINDOW_MIN * PXM) + 'px';
  for (var m = 0; m < WINDOW_MIN; m += 30) {
    var t = mk('div', 'tick');
    t.style.left = (m * PXM) + 'px';
    var hh = Math.floor(m / 60) % 24;
    t.textContent = pad2(hh) + ':' + pad2(m % 60);
    tlInnerEl.appendChild(t);
  }
}

function renderRows() {
  gridInnerEl.innerHTML = '';
  gridInnerEl.style.height = (S.list.length * ROW_H) + 'px';
  S.rowDivs = [];
  S.rowProg = [];
  S.rowFilled = [];
  for (var i = 0; i < S.list.length; i++) {
    var r = mk('div', 'grow' + (i % 2 ? ' alt' : ''));
    r.style.top = (i * ROW_H) + 'px';
    gridInnerEl.appendChild(r);
    S.rowDivs.push(r);
    S.rowProg.push(null);
    S.rowFilled.push(false);
  }
  nowEl = mk('div');
  nowEl.id = 'g-now';
  gridInnerEl.appendChild(nowEl);
  positionNowLine();
}

function positionNowLine() {
  if (!nowEl || !S.list) return;
  nowEl.style.left = (minutesNow() * PXM) + 'px';
  nowEl.style.height = (S.list.length * ROW_H) + 'px';
}

function fillRow(i) {
  if (S.rowFilled[i]) return;
  var ch = S.list[i];
  var row = S.rowDivs[i];
  row.innerHTML = '';
  var progs = programsFor(ch);
  S.rowProg[i] = progs;
  S.rowFilled[i] = true;
  if (!progs || !progs.length) return;
  var now = Date.now();
  for (var j = 0; j < progs.length; j++) {
    (function (p, idx) {
      var x = (p.s - S.dayStart) / 60000 * PXM;
      var w = Math.max(26, (p.e - p.s) / 60000 * PXM - 3);
      var d = mk('div', 'prog');
      if (p.e <= now) d.className += ' past';
      else if (p.s <= now) d.className += ' now';
      d.style.left = x + 'px';
      d.style.width = w + 'px';
      var t = mk('div', 'pt', p.t || 'Programa');
      var h = mk('div', 'ph', hhmm(p.s) + ' - ' + hhmm(p.e));
      d.appendChild(t); d.appendChild(h);
      d.onclick = function () { playChannel(ch); };
      row.appendChild(d);
    })(progs[j], j);
  }
}

function clearRow(i) {
  if (!S.rowFilled[i]) return;
  S.rowDivs[i].innerHTML = '';
  S.rowProg[i] = null;
  S.rowFilled[i] = false;
}

function paintGrid() {
  if (S.screen !== 'guide' || S.catFilter === 'events') return;
  var st = gridEl.scrollTop, vh = gridEl.clientHeight || 600;
  var from = Math.max(0, Math.floor(st / ROW_H) - 3);
  var to = Math.min(S.list.length - 1, Math.ceil((st + vh) / ROW_H) + 3);
  for (var i = 0; i < S.list.length; i++) {
    if (i >= from && i <= to) fillRow(i);
    else if (S.rowFilled[i]) clearRow(i);
  }
}

function ensureLogos() {
  if (S.screen !== 'guide' || S.catFilter === 'events') return;
  var st = gridEl.scrollTop, vh = gridEl.clientHeight || 600;
  var from = Math.max(0, Math.floor(st / ROW_H) - 8);
  var to = Math.min(S.list.length - 1, Math.ceil((st + vh) / ROW_H) + 8);
  for (var i = from; i <= to; i++) {
    var im = S.chanImgs[i];
    if (im && !im.getAttribute('src')) {
      var src = im.getAttribute('data-src');
      if (src) im.setAttribute('src', src);
    }
  }
}

function syncFromScroll() {
  setTransform(tlInnerEl, -gridEl.scrollLeft, 0);
  setTransform(chanInnerEl, 0, -gridEl.scrollTop);
}

function onGridScroll() {
  if (S.scrollPending) return;
  S.scrollPending = true;
  setTimeout(function () {
    S.scrollPending = false;
    if (S.screen !== 'guide') return;
    syncFromScroll();
    paintGrid();
    ensureLogos();
  }, 80);
}

/* ===================== guia: eventos (rail Eventos) ================= */
function buildEvents() {
  evEl.innerHTML = '';
  S.evRows = [];
  var evs = (S.catalog && S.catalog.events ? S.catalog.events : []).slice(0);
  evs.sort(function (a, b) {
    var sa = a.startsAt ? Date.parse(a.startsAt) : Infinity;
    var sb = b.startsAt ? Date.parse(b.startsAt) : Infinity;
    return sa - sb;
  });
  for (var i = 0; i < evs.length; i++) {
    (function (idx) {
      var ev = evs[idx];
      var row = mk('div');
      row.style.cssText = 'height:64px;border-bottom:1px solid #1f1f23;display:flex;align-items:center;padding:0 14px;cursor:pointer;';
      var badge = mk('span', '', ev.whenText || '');
      badge.style.cssText = 'padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700;margin-right:12px;white-space:nowrap;' +
        (/agora/i.test(ev.whenText || '') ? 'background:#7f1d1d;color:#fca5a5;' : 'background:#27272a;color:#a1a1aa;');
      row.appendChild(badge);
      if (ev.home && ev.home.logo) {
        var ih = document.createElement('img');
        ih.src = ev.home.logo;
        ih.style.cssText = 'width:28px;height:28px;border-radius:6px;margin-right:10px;background:#1c1c21;';
        row.appendChild(ih);
      }
      var box = mk('div');
      box.style.cssText = 'flex:1;min-width:0;';
      var l1 = mk('div', '', (ev.league ? ev.league + ' — ' : '') + (ev.home ? ev.home.name : '') + ' x ' + (ev.away ? ev.away.name : ''));
      l1.style.cssText = 'font-size:14px;font-weight:600;color:#e4e4e7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      var l2 = mk('div', '', 'Transmissão: ' + (ev.channelName || '') + (ev.away && ev.away.logo ? '' : ''));
      l2.style.cssText = 'font-size:11px;color:#71717a;margin-top:2px;';
      box.appendChild(l1); box.appendChild(l2);
      row.appendChild(box);
      if (ev.away && ev.away.logo) {
        var ia = document.createElement('img');
        ia.src = ev.away.logo;
        ia.style.cssText = 'width:28px;height:28px;border-radius:6px;margin-left:10px;background:#1c1c21;';
        row.appendChild(ia);
      }
      row.onclick = function () { playEvent(ev); };
      evEl.appendChild(row);
      S.evRows.push(row);
    })(i);
  }
  S.evIdx = clamp(S.evIdx, 0, Math.max(0, S.evRows.length - 1));
}

function playEvent(ev) {
  var ch = null;
  var list = S.catalog ? S.catalog.channels : [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === ev.channelId) { ch = list[i]; break; }
  }
  if (!ch) ch = { id: ev.channelId, num: 0, name: ev.channelName || 'Evento', categoryIds: [], logo: null };
  playChannel(ch);
}

/* ========================= guia: foco/D-pad ======================== */
function clearFc(container) {
  var els = container.getElementsByClassName('fc');
  while (els.length) els[0].className = els[0].className.replace(/\s*fc\b/, '');
}

function focusCats() {
  S.zone = 'cats';
  clearFc($id('g-cats'));
  var el = S.catEls[S.catIdx];
  if (!el) return;
  el.className += ' fc';
  var c = $id('g-cats');
  if (el.offsetTop < c.scrollTop + 8) c.scrollTop = el.offsetTop - 8;
  if (el.offsetTop + 46 > c.scrollTop + c.clientHeight) c.scrollTop = el.offsetTop + 46 - c.clientHeight;
}

function focusChans() {
  S.zone = 'chans';
  S.gridRow = S.chanIdx;
  clearFc($id('g-chans'));
  clearFc(gridEl);
  var el = S.chanEls[S.chanIdx];
  if (!el && S.list.length) { S.chanIdx = clamp(S.chanIdx, 0, S.list.length - 1); el = S.chanEls[S.chanIdx]; }
  if (!el) return;
  el.className += ' fc';
  var target = clamp(S.chanIdx * ROW_H - gridEl.clientHeight / 2 + ROW_H / 2, 0, Math.max(0, S.list.length * ROW_H - gridEl.clientHeight));
  gridEl.scrollTop = target;
  syncFromScroll();
  paintGrid();
  ensureLogos();
}

function currentProgIdx(row) {
  fillRow(row);
  var progs = S.rowProg[row];
  if (!progs || !progs.length) return 0;
  var now = Date.now();
  for (var i = 0; i < progs.length; i++) {
    if (progs[i].s <= now && now < progs[i].e) return i;
  }
  for (var j = 0; j < progs.length; j++) {
    if (progs[j].e > now) return j;
  }
  return progs.length - 1;
}

function focusGrid() {
  S.zone = 'grid';
  if (!S.list.length) return;
  S.gridRow = clamp(S.gridRow, 0, S.list.length - 1);
  fillRow(S.gridRow);
  var progs = S.rowProg[S.gridRow];
  if (progs && progs.length) S.gridCol = clamp(S.gridCol, 0, progs.length - 1);
  clearFc($id('g-chans'));
  clearFc(gridEl);
  var rowEl = S.rowDivs[S.gridRow];
  var progEl = null;
  if (progs && progs.length) {
    var kids = rowEl.getElementsByClassName('prog');
    progEl = kids[S.gridCol];
  }
  if (progEl) progEl.className += ' fc';
  else rowEl.className += ' fc';
  /* vertical */
  var target = clamp(S.gridRow * ROW_H - gridEl.clientHeight / 2 + ROW_H / 2, 0, Math.max(0, S.list.length * ROW_H - gridEl.clientHeight));
  gridEl.scrollTop = target;
  /* horizontal */
  if (progs && progs.length && progs[S.gridCol]) {
    var p = progs[S.gridCol];
    var x = (p.s - S.dayStart) / 60000 * PXM;
    var w = Math.max(26, (p.e - p.s) / 60000 * PXM - 3);
    var sl = gridEl.scrollLeft, vw = gridEl.clientWidth;
    if (x < sl + 6) gridEl.scrollLeft = Math.max(0, x - 6);
    else if (x + w > sl + vw - 6) gridEl.scrollLeft = x + w - vw + 6;
  }
  syncFromScroll();
  paintGrid();
  ensureLogos();
}

function focusEvents() {
  S.zone = 'events';
  clearFc(evEl);
  var el = S.evRows[S.evIdx];
  if (!el) return;
  el.className += ' fc';
  if (el.offsetTop < evEl.scrollTop + 8) evEl.scrollTop = el.offsetTop - 8;
  if (el.offsetTop + 70 > evEl.scrollTop + evEl.clientHeight) evEl.scrollTop = el.offsetTop + 70 - evEl.clientHeight;
}

function applyCat(idx) {
  S.catIdx = clamp(idx, 0, S.cats.length - 1);
  var c = S.cats[S.catIdx];
  S.catFilter = c ? c.id : 'all';
  S.chanIdx = 0; S.gridRow = 0; S.gridCol = 0; S.evIdx = 0;
  renderGuide();
  if (S.catFilter === 'events') focusEvents();
  else focusChans();
}

function guideKey(e, k) {
  var handled = true;
  if (k >= 48 && k <= 57) { digitsStart(String(k - 48)); }
  else if (k >= 96 && k <= 105) { digitsStart(String(k - 96)); }
  else if (k === 13) { /* OK */
    if (S.zone === 'cats') applyCat(S.catIdx);
    else if (S.zone === 'chans') playChannel(S.list[S.chanIdx]);
    else if (S.zone === 'grid') playChannel(S.list[S.gridRow]);
    else if (S.zone === 'events') {
      var evs = S.catalog && S.catalog.events;
      if (evs && evs[S.evIdx]) playEvent(evs[S.evIdx]);
    }
  } else if (BACK_CODES[k]) {
    if (S.zone === 'grid') focusChans();
    else if (S.zone === 'chans') focusCats();
    else if (S.zone === 'events') focusCats();
    else toast('Pressione SAIR no controle para fechar o app');
  } else {
    handled = false;
  }
  if (handled) { e.preventDefault(); return; }

  if (S.zone === 'cats') {
    if (k === 38) { S.catIdx = (S.catIdx + S.cats.length - 1) % S.cats.length; focusCats(); e.preventDefault(); }
    else if (k === 40) { S.catIdx = (S.catIdx + 1) % S.cats.length; focusCats(); e.preventDefault(); }
    else if (k === 39) { applyCat(S.catIdx); e.preventDefault(); }
  } else if (S.zone === 'chans') {
    if (k === 38) { S.chanIdx = (S.chanIdx + S.list.length - 1) % S.list.length; focusChans(); e.preventDefault(); }
    else if (k === 40) { S.chanIdx = (S.chanIdx + 1) % S.list.length; focusChans(); e.preventDefault(); }
    else if (k === 37) { focusCats(); e.preventDefault(); }
    else if (k === 39) { if (S.catFilter === 'events') { focusEvents(); } else { S.gridRow = S.chanIdx; S.gridCol = currentProgIdx(S.gridRow); focusGrid(); } e.preventDefault(); }
  } else if (S.zone === 'grid') {
    if (k === 38) { S.gridRow = (S.gridRow + S.list.length - 1) % S.list.length; S.gridCol = Math.min(S.gridCol, (S.rowProg[S.gridRow] || []).length - 1); if (S.gridCol < 0) S.gridCol = 0; focusGrid(); e.preventDefault(); }
    else if (k === 40) { S.gridRow = (S.gridRow + 1) % S.list.length; S.gridCol = Math.min(S.gridCol, (S.rowProg[S.gridRow] || []).length - 1); if (S.gridCol < 0) S.gridCol = 0; focusGrid(); e.preventDefault(); }
    else if (k === 37) {
      if (S.gridCol > 0) { S.gridCol--; focusGrid(); }
      else focusChans();
      e.preventDefault();
    }
    else if (k === 39) {
      var progs = S.rowProg[S.gridRow];
      if (progs && S.gridCol < progs.length - 1) { S.gridCol++; focusGrid(); }
      e.preventDefault();
    }
  } else if (S.zone === 'events') {
    if (k === 38) { S.evIdx = Math.max(0, S.evIdx - 1); focusEvents(); e.preventDefault(); }
    else if (k === 40) { S.evIdx = Math.min(S.evRows.length - 1, S.evIdx + 1); focusEvents(); e.preventDefault(); }
    else if (k === 37) { focusCats(); e.preventDefault(); }
  }
}

/* ============================= player ============================== */
function playChannel(ch) {
  if (!ch) return;
  S.playing = ch;
  S.refreshTried = false;
  S.overlay = false;
  hideOverlay();
  showScreen('player');
  S.screen = 'player';
  spinner(true);
  playErr(null);
  bannerRender();
  bannerShow(5000);
  apiStreamUrl(ch.id).then(function (r) {
    if (S.playing !== ch) return;               /* zapeou enquanto resolvia */
    if (!r || !r.live || !r.url) {
      spinner(false);
      playErr((r && r.error) || 'Transmissão fora do ar agora. Tente outra transmissão.');
      return;
    }
    startStream(r.url);
  }).catch(function (err) {
    if (S.playing !== ch) return;
    spinner(false);
    if (err && err.status === 401) { forceLogin('Sessão expirada. Entre novamente.'); return; }
    playErr('Falha ao abrir a transmissão. Pressione OK para tentar de novo.');
  });
}

function startStream(url) {
  stopStream();
  var video = $id('pv');
  S.pendingGesture = false;
  armTuneTimeout();
  if (S.useHlsFallback) {
    if (!window.Hls || !Hls.isSupported()) {
      spinner(false);
      playErr('Player indisponível neste navegador.');
      return;
    }
    var hls = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 12 });
    S.hls = hls;
    hls.on(Hls.Events.MANIFEST_PARSED, function () { tryPlay(); });
    hls.on(Hls.Events.ERROR, function (ev, data) {
      if (data && data.fatal && S.playing) {
        /* A fonte ROTACIONA stream URLs — 403 na origem. 1 retry com
           refresh=1 revalida na origem e recupera a transmissão sozinho. */
        if (!S.refreshTried) { retryWithRefresh(); return; }
        spinner(false);
        playErr('Falha no stream. Pressione OK para tentar de novo.');
      }
    });
    hls.loadSource(url);
    hls.attachMedia(video);
  } else {
    video.src = url;
    tryPlay();
  }
}

/* Revalida o stream na origem (novo URL após rotação) e retoma o play. */
function retryWithRefresh() {
  S.refreshTried = true;
  var ch = S.playing;
  if (!ch) return;
  spinner(true);
  playErr(null);
  xhrJSON('GET', '/api/stream-url?channel=' + encodeURIComponent(ch.id) + '&refresh=1')
    .then(function (r) {
      if (S.playing !== ch) return;
      if (r && r.live && r.url) {
        startStream(r.url);
      } else {
        spinner(false);
        playErr((r && r.error) || 'Transmissão fora do ar agora. Tente outra transmissão.');
      }
    })
    .catch(function () {
      if (S.playing !== ch) return;
      spinner(false);
      playErr('Falha ao reabrir a transmissão. Pressione OK para tentar de novo.');
    });
}

function tryPlay() {
  var video = $id('pv');
  var p = null;
  try { p = video.play(); } catch (err) { p = null; }
  if (p && typeof p.catch === 'function') {
    p.catch(function () {
      S.pendingGesture = true;
      spinner(false);
      toast('Pressione OK para iniciar o vídeo');
    });
  }
}

function stopStream() {
  if (S.hls) { try { S.hls.destroy(); } catch (e) {} S.hls = null; }
  if (S.tuneTimer) { clearTimeout(S.tuneTimer); S.tuneTimer = null; }
  var video = $id('pv');
  try { video.pause(); } catch (e) {}
  video.removeAttribute('src');
  try { video.load(); } catch (e) {}
}

/**
 * Timeout de sintonia: stream pendurado (origem não responde) NÃO dispara
 * erro no HLS nativo da TV — o "Sintonizando…" giraria para sempre.
 * Depois de 20s sem vídeo: 1 retry automático com refresh (revalida o M3U
 * e pega URL nova) e, persistindo, erro amigável com OK para tentar de novo.
 */
function armTuneTimeout() {
  if (S.tuneTimer) clearTimeout(S.tuneTimer);
  var ch = S.playing;
  S.tuneTimer = setTimeout(function () {
    S.tuneTimer = null;
    if (!S.playing || !ch || S.playing.id !== ch.id) return;
    var v = $id('pv');
    if (v.readyState >= 3 || v.currentTime > 0) return;   /* já está tocando */
    if (!S.refreshTried) { retryWithRefresh(); return; }
    spinner(false);
    playErr('A transmissão não respondeu a tempo. Pressione OK para tentar de novo.');
  }, 20000);
}

function spinner(on) { $id('pl-spin').className = on ? '' : 'hidden'; }
function playErr(msg) {
  var box = $id('pl-err');
  if (msg) { $id('pe-msg').textContent = msg; box.className = ''; }
  else box.className = 'hidden';
}

function bannerRender() {
  var ch = S.playing;
  if (!ch) return;
  $id('pb-num').textContent = ch.num ? String(ch.num) : '·';
  var logoBox = $id('pb-logo');
  logoBox.innerHTML = '';
  if (ch.logo) {
    var im = document.createElement('img');
    im.src = ch.logo;
    im.onerror = function () { logoBox.innerHTML = (ch.name || '?').charAt(0).toUpperCase(); };
    logoBox.appendChild(im);
  } else {
    logoBox.textContent = (ch.name || '?').charAt(0).toUpperCase();
  }
  $id('pb-name').textContent = ch.name;
  $id('pb-cat').textContent = catNamesOf(ch);
  var prog = findProgNow(ch);
  if (prog) {
    $id('pb-prog').textContent = prog.title;
    $id('pb-time').textContent = hhmm(Date.parse(prog.start)) + ' - ' + hhmm(Date.parse(prog.end));
    $id('pb-title').textContent = '';
    var s = Date.parse(prog.start), e2 = Date.parse(prog.end);
    var pct = clamp((Date.now() - s) / Math.max(1, e2 - s) * 100, 0, 100);
    $id('pb-fill').style.width = pct.toFixed(1) + '%';
  } else {
    $id('pb-prog').textContent = 'Programação indisponível';
    $id('pb-time').textContent = '';
    $id('pb-title').textContent = '';
    $id('pb-fill').style.width = '0%';
  }
}

function bannerShow(ms) {
  $id('pl-banner').className = '';
  if (S.bannerTimer) clearTimeout(S.bannerTimer);
  S.bannerTimer = setTimeout(function () { $id('pl-banner').className = 'hidden'; }, ms || 5000);
}

function backToGuide() {
  stopStream();
  showScreen('guide');
  S.screen = 'guide';
  /* display:none zera o scroll da grade → recentra no "agora" */
  if (S.catFilter !== 'events' && gridEl) {
    gridEl.scrollLeft = Math.max(0, minutesNow() * PXM - 80);
    gridEl.scrollTop = clamp(S.chanIdx * ROW_H - gridEl.clientHeight / 2 + ROW_H / 2, 0, Math.max(0, S.list.length * ROW_H - gridEl.clientHeight));
  }
  if (S.catFilter === 'events') focusEvents();
  else if (S.zone === 'grid') focusGrid();
  else if (S.zone === 'cats') focusCats();
  else focusChans();
  refreshGuideData(); /* voltou do player: atualiza a agenda se estiver velha */
}

function forceLogin(msg) {
  stopStream();
  showLogin(msg);
}

function zapBy(steps) {
  var list = S.list;
  if (!list || !list.length) return;
  var idx = -1;
  for (var i = 0; i < list.length; i++) {
    if (S.playing && list[i].id === S.playing.id) { idx = i; break; }
  }
  if (idx < 0) { playChannel(list[0]); return; }
  var n = (idx + steps % list.length + list.length) % list.length;
  playChannel(list[n]);
}

function playerKey(e, k) {
  if (k >= 48 && k <= 57) { digitsStart(String(k - 48)); e.preventDefault(); return; }
  if (k >= 96 && k <= 105) { digitsStart(String(k - 96)); e.preventDefault(); return; }
  if (k === 13) {
    e.preventDefault();
    if (S.pendingGesture) { S.pendingGesture = false; playErr(null); tryPlay(); }
    else openOverlay();
    return;
  }
  if (BACK_CODES[k]) { e.preventDefault(); backToGuide(); return; }
  if (k === 38 || k === 40) {
    e.preventDefault();
    S.zapSteps += (k === 40 ? 1 : -1);
    if (S.zapTimer) clearTimeout(S.zapTimer);
    S.zapTimer = setTimeout(function () {
      var st = S.zapSteps; S.zapSteps = 0;
      if (st !== 0) zapBy(st);
    }, ZAP_DEBOUNCE_MS);
    bannerShow(4000);
    return;
  }
  if (k === 415 || k === 19 || k === 10252 || k === 179) {  /* play/pause/toggle */
    e.preventDefault();
    var v = $id('pv');
    if (v.paused) tryPlay(); else v.pause();
    bannerShow(4000);
    return;
  }
  bannerShow(4000);
}

/* ================== overlay de transmissões no player ================= */
function openOverlay() {
  if (!S.catalog) return;
  S.overlay = true;
  $id('scr-overlay').className = '';
  S.ovFilter = S.catFilter === 'events' ? 'all' : S.catFilter;
  S.ovCatIdx = 1;
  for (var i = 0; i < S.cats.length; i++) {
    if (S.cats[i].id === S.ovFilter) { S.ovCatIdx = i; break; }
  }
  overlayRenderList();
  var idx = 0;
  for (var j = 0; j < S.ovList.length; j++) {
    if (S.playing && S.ovList[j].id === S.playing.id) { idx = j; break; }
  }
  S.ovChanIdx = idx;
  S.ovZone = 'ovChans';
  focusOvChans();
}

function closeOverlay() {
  S.overlay = false;
  hideOverlay();
  bannerShow(3000);
}

function hideOverlay() { $id('scr-overlay').className = 'hidden'; }

function overlayRenderList() {
  renderCatsCol($id('ov-cats'), true);
  S.ovList = buildList(S.ovFilter);
  ovChanInnerEl = $id('ov-chans-inner');
  renderChanColumn(ovChanInnerEl, S.ovList, S.ovImgs = [], function (ch) {
    playChannel(ch);
  });
  ovLogoAll();
}

function ovLogoAll() {
  for (var i = 0; i < S.ovImgs.length; i++) {
    var im = S.ovImgs[i];
    var src = im.getAttribute('data-src');
    if (src && !im.getAttribute('src')) im.setAttribute('src', src);
  }
}

function overlayApplyCat(idx) {
  S.ovCatIdx = clamp(idx, 0, S.cats.length - 1);
  var c = S.cats[S.ovCatIdx];
  S.ovFilter = c ? c.id : 'all';
  S.ovChanIdx = 0;
  overlayRenderList();
  focusOvChans();
}

function focusOvCats() {
  S.ovZone = 'ovCats';
  clearFc($id('ov-cats'));
  clearFc($id('ov-chans'));
  var el = S.evCatEls[S.ovCatIdx];
  if (!el) return;
  el.className += ' fc';
}

function focusOvChans() {
  S.ovZone = 'ovChans';
  clearFc($id('ov-cats'));
  clearFc($id('ov-chans'));
  S.ovChanIdx = clamp(S.ovChanIdx, 0, S.ovList.length - 1);
  var inner = $id('ov-chans-inner');
  var kids = inner.getElementsByClassName('chan');
  var el = kids[S.ovChanIdx];
  if (!el) return;
  el.className += ' fc';
  var vh = $id('ov-chans').clientHeight || 600;
  var target = clamp(S.ovChanIdx * ROW_H - vh / 2 + ROW_H / 2, 0, Math.max(0, S.ovList.length * ROW_H - vh));
  setTransform(inner, 0, -target);
  focusOvChans.lastTop = target;
}

function overlayKey(e, k) {
  if (k === 13) {
    e.preventDefault();
    if (S.ovZone === 'ovCats') overlayApplyCat(S.ovCatIdx);
    else playChannel(S.ovList[S.ovChanIdx]);
    return;
  }
  if (BACK_CODES[k]) { e.preventDefault(); closeOverlay(); return; }
  if (S.ovZone === 'ovCats') {
    if (k === 38) { S.ovCatIdx = (S.ovCatIdx + S.cats.length - 1) % S.cats.length; focusOvCats(); e.preventDefault(); }
    else if (k === 40) { S.ovCatIdx = (S.ovCatIdx + 1) % S.cats.length; focusOvCats(); e.preventDefault(); }
    else if (k === 39) { overlayApplyCat(S.ovCatIdx); e.preventDefault(); }
    else if (k === 37) { closeOverlay(); e.preventDefault(); }
  } else {
    if (k === 38) { S.ovChanIdx = (S.ovChanIdx + S.ovList.length - 1) % S.ovList.length; focusOvChans(); e.preventDefault(); }
    else if (k === 40) { S.ovChanIdx = (S.ovChanIdx + 1) % S.ovList.length; focusOvChans(); e.preventDefault(); }
    else if (k === 37) { focusOvCats(); e.preventDefault(); }
    else if (k === 39) { e.preventDefault(); }
  }
}

/* =========================== dígitos/zap =========================== */
function digitsStart(d) {
  S.digitBuf += d;
  if (S.digitBuf.length > 4) S.digitBuf = d;
  var label = 'Transmissão ' + S.digitBuf;
  if (S.screen === 'player') {
    var dd = $id('pl-digits');
    dd.textContent = S.digitBuf + '_';
    dd.className = '';
  } else {
    toast(label);
  }
  if (S.digitTimer) clearTimeout(S.digitTimer);
  S.digitTimer = setTimeout(digitsCommit, DIGIT_COMMIT_MS);
}

function digitsCommit() {
  var buf = S.digitBuf;
  S.digitBuf = '';
  $id('pl-digits').className = 'hidden';
  if (!buf) return;
  var num = parseInt(buf, 10);
  var chs = S.catalog ? S.catalog.channels : [];
  for (var i = 0; i < chs.length; i++) {
    if (chs[i].num === num) { playChannel(chs[i]); return; }
  }
  toast('Transmissão ' + num + ' não encontrada');
}

/* ============================== teclas ============================= */
/* Botões coloridos do controle = ajuste do tamanho da interface
   (vermelho restaura · verde diminui · amarelo aumenta). Persistido. */
function uiZoom(delta) {
  var z = 1;
  try { z = parseFloat(localStorage.getItem('p2ptv.zoom')); if (!(z > 0)) z = 1; } catch (e) { z = 1; }
  z = delta === 0 ? 1 : Math.round((z + delta) * 10) / 10;
  z = clamp(z, 0.8, 1.5);
  try { localStorage.setItem('p2ptv.zoom', String(z)); } catch (e) {}
  if (typeof window.fitStage === 'function') window.fitStage();
  toast('Tamanho da interface: ' + Math.round(z * 100) + '%');
}

function onKey(e) {
  var k = e.keyCode || e.which;
  if (k === 403 || k === 404 || k === 405) {
    e.preventDefault();
    uiZoom(k === 404 ? -0.1 : (k === 405 ? 0.1 : 0));
    return;
  }
  if (S.screen === 'login') { loginKey(e, k); return; }
  if (S.screen === 'splash') {
    if (k === 13) { e.preventDefault(); boot(); }
    return;
  }
  if (S.screen === 'guide') { guideKey(e, k); return; }
  if (S.screen === 'player') {
    if (S.overlay) overlayKey(e, k);
    else playerKey(e, k);
    return;
  }
}

/* =============================== init ============================== */
function initTv() {
  /* TVs (webOS/Tizen/NetCast) → HLS NATIVO. Browsers de teste (desktop) →
     hls.js via MSE (script carregado condicionalmente no HTML). */
  var IS_TV = /Web0S|webOS|SmartTV|SmartHub|NetCast|HbbTV|WebAppManager|Tizen/i.test(navigator.userAgent);
  S.isTv = IS_TV;
  S.useHlsFallback = !IS_TV && !!window.MediaSource;

  var video = $id('pv');
  video.addEventListener('playing', function () {
    if (S.tuneTimer) { clearTimeout(S.tuneTimer); S.tuneTimer = null; }
    spinner(false);
    playErr(null);
    bannerShow(4000);
  });
  video.addEventListener('waiting', function () {
    if (S.playing && !S.pendingGesture) spinner(true);
  });
  video.addEventListener('error', function () {
    if (S.hls) return;                        /* erro já tratado pelo hls.js */
    if (S.playing) {
      if (!S.refreshTried) { retryWithRefresh(); return; }
      spinner(false);
      playErr('Não foi possível carregar o stream. Pressione OK para tentar de novo.');
    }
  });
  video.addEventListener('click', function () {
    if (S.screen === 'player' && !S.overlay) openOverlay();
  });

  $id('li-btn').addEventListener('click', doLogin);

  document.addEventListener('keydown', onKey, false);
  boot();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initTv);
else initTv();
