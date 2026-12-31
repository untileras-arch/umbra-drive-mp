// UMBRA DRIVE — сетевой режим поверх оригинальной игры (umi-drive.html).
// Использует window.__drive: sync позы машины (sim.p / sim.q), старт (start/place) и меню (menu).
import * as THREE from './three.module.js';

const $ = (id) => document.getElementById(id);
const PALETTE = [0xff6a2b, 0x35d0ff, 0x9be24a, 0xc07cff, 0xffd23e, 0xff5b8a];
const hexCss = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0');

const NET = { id: null, ws: null, connected: false };
const G = { room: null, drive: false, mode: 'trafik' };
const remotes = new Map();
let lastPose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, sp: 0, st: 0 };
let chatTimer = 0;

const CSS = `
#mpPanel{position:fixed;top:132px;right:16px;width:292px;z-index:70;display:flex;flex-direction:column;gap:.5em;padding:.8em .9em;background:rgba(9,10,14,.84);border:1px solid rgba(245,243,238,.16);border-radius:.9em;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font:500 13px/1.35 "Sofia Sans","Bahnschrift","Segoe UI",sans-serif;color:#f5f3ee;text-align:left;pointer-events:auto;user-select:none;-webkit-user-select:none}
#mpPanel *{box-sizing:border-box}
#mpPanel header{display:flex;align-items:baseline;justify-content:space-between;gap:.6em;cursor:grab;touch-action:none}
#mpPanel header:active{cursor:grabbing}
#mpPanel header b{font:italic 900 16px/1 "Sofia Sans Extra Condensed","Arial Narrow",sans-serif;letter-spacing:.09em}
#mpPanel header em{font-style:normal;font-weight:700;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:rgba(245,243,238,.55)}
#mpPanel input,#mpPanel select{font:inherit;color:#f5f3ee;background:rgba(255,255,255,.07);border:1px solid rgba(245,243,238,.16);border-radius:.45em;padding:.5em .65em;outline:none;min-width:0;width:100%;user-select:text;-webkit-user-select:text}
#mpPanel input:focus,#mpPanel select:focus{border-color:#ff6a2b}
#mpPanel select option{color:#111;background:#fff}
#mpPanel .mp-row{display:flex;gap:.45em}
#mpPanel .mp-row>*{flex:1;min-width:0}
#mpPanel .mp-btn{flex:none;padding:.55em .8em;border-radius:.5em;border:1px solid rgba(245,243,238,.16);background:rgba(255,255,255,.06);color:#f5f3ee;font:700 12.5px/1.2 "Sofia Sans","Segoe UI",sans-serif;cursor:pointer;transition:background .15s,border-color .15s;white-space:nowrap}
#mpPanel .mp-btn:hover{background:rgba(255,255,255,.13)}
#mpPanel .mp-btn.mp-accent{background:#ff6a2b;border-color:transparent;color:#1a0802}
#mpPanel .mp-btn.mp-accent:hover{background:#ff7f47}
#mpPanel .mp-btn:disabled{opacity:.4;cursor:default}
#mpPanel .mp-btn.mp-small{font-size:11.5px;padding:.45em .6em}
#mpPanel .mp-or{display:flex;align-items:center;gap:.5em;color:rgba(245,243,238,.42);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase}
#mpPanel .mp-or::before,#mpPanel .mp-or::after{content:"";flex:1;height:1px;background:rgba(245,243,238,.16)}
#mpPanel .mp-label{font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:rgba(245,243,238,.6);font-weight:700}
#mpPanel .mp-err{color:#ff8a7a;font-size:11.5px;min-height:1em}
#mpPanel .mp-hint{font-size:11px;line-height:1.45;color:rgba(245,243,238,.65)}
#mpPanel .mp-code{font-size:12px;color:rgba(245,243,238,.7)}
#mpPanel .mp-code b{font:italic 900 20px/1 "Sofia Sans Extra Condensed","Arial Narrow",sans-serif;letter-spacing:.14em;color:#ff6a2b;vertical-align:-2px}
#mpPanel .mp-list{list-style:none;display:flex;flex-direction:column;gap:.25em;margin:0;padding:0}
#mpPanel .mp-list li{display:flex;align-items:center;gap:.5em;padding:.3em .45em;border-radius:.4em;background:rgba(255,255,255,.05);font-size:12px}
#mpPanel .mp-list .dot{width:.7em;height:.7em;border-radius:50%;flex:0 0 auto}
#mpPanel .mp-list span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mpPanel .mp-list em{font-style:normal;font-weight:700;font-size:10.5px;letter-spacing:.04em;text-transform:uppercase;color:rgba(245,243,238,.55)}
#mpPanel .mp-list em.ok{color:#7ef0a0}
#mpChatWrap{display:flex;flex-direction:column;gap:.3em;border-top:1px solid rgba(245,243,238,.12);padding-top:.5em}
#mpChatLog{display:flex;flex-direction:column;gap:.2em;max-height:86px;overflow:hidden}
.mp-chat-msg{font-size:11.5px;line-height:1.3;word-break:break-word}
.mp-chat-msg b{margin-right:.35em}
.mp-chat-msg.fade{opacity:.25}
#mpPanel .mp-hidden{display:none!important}
`;

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// ---------------------------------------------------------------- DOM
function initDOM() {
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const el = document.createElement('div');
  el.id = 'mpPanel';
  el.innerHTML = `
    <header><b>СЕТЕВАЯ ИГРА</b><em id="mpStatus">…</em></header>
    <div id="mpEntry">
      <div class="mp-label">Позывной</div>
      <input id="mpName" maxlength="14" placeholder="Пилот" autocomplete="off" spellcheck="false">
      <button id="mpCreate" class="mp-btn mp-accent" style="width:100%">Создать комнату</button>
      <div class="mp-or">или войти по коду</div>
      <div class="mp-row"><input id="mpCode" maxlength="4" placeholder="КОД" autocomplete="off" spellcheck="false"><button id="mpJoin" class="mp-btn">Войти</button></div>
      <p id="mpErr" class="mp-err"></p>
    </div>
    <div id="mpLobby" class="mp-hidden">
      <div class="mp-code">Код комнаты: <b id="mpCodeShow">----</b></div>
      <div class="mp-row"><button id="mpCopy" class="mp-btn mp-small">копировать код</button><button id="mpLeave" class="mp-btn mp-small">выйти</button></div>
      <ul id="mpPlayers" class="mp-list"></ul>
      <select id="mpMode" title="Режим заезда (выбирает хост)">
        <option value="trafik">Открытая дорога — с потоком</option>
        <option value="vaqt">Пустая трасса — со светофором</option>
      </select>
      <div class="mp-row"><button id="mpReady" class="mp-btn mp-accent">Я готов</button><button id="mpStart" class="mp-btn mp-accent" disabled>Начать заезд</button></div>
      <p id="mpHint" class="mp-hint"></p>
    </div>
    <div id="mpDrive" class="mp-hidden">
      <div class="mp-code">Комната <b id="mpCodeDrive">----</b> · <span id="mpModeShow"></span></div>
      <button id="mpRejoin" class="mp-btn mp-accent mp-hidden">Вернуться в заезд</button>
      <button id="mpBackMenu" class="mp-btn mp-small mp-hidden">Вернуть всех в меню</button>
      <ul id="mpPlayersDrive" class="mp-list"></ul>
      <p class="mp-hint">Enter — чат. Esc в игре — пауза/меню.</p>
    </div>
    <div id="mpChatWrap" class="mp-hidden">
      <div id="mpChatLog"></div>
      <input id="mpChatInput" maxlength="120" placeholder="Сообщение команде… (Enter — отправить)" autocomplete="off" spellcheck="false">
    </div>`;
  document.body.appendChild(el);
  // панель можно перетаскивать за заголовок; позиция запоминается
  try {
    const pos = JSON.parse(localStorage.getItem('umbra-mp-pos') || 'null');
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      el.style.left = Math.max(0, Math.min(pos.x, window.innerWidth - 80)) + 'px';
      el.style.top = Math.max(0, Math.min(pos.y, window.innerHeight - 44)) + 'px';
      el.style.right = 'auto'; el.style.bottom = 'auto';
    }
  } catch {}
  {
    const head = el.querySelector('header');
    let drag = null;
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const r = el.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      el.style.right = 'auto'; el.style.bottom = 'auto';
      el.style.left = r.left + 'px'; el.style.top = r.top + 'px';
      try { head.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    });
    head.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const x = Math.max(0, Math.min(e.clientX - drag.dx, window.innerWidth - Math.min(el.offsetWidth, 80)));
      const y = Math.max(0, Math.min(e.clientY - drag.dy, window.innerHeight - 36));
      el.style.left = x + 'px'; el.style.top = y + 'px';
    });
    const endDrag = () => {
      if (!drag) return;
      drag = null;
      try { localStorage.setItem('umbra-mp-pos', JSON.stringify({ x: parseFloat(el.style.left) || 0, y: parseFloat(el.style.top) || 0 })); } catch {}
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
  }
  for (const id of ['mpName', 'mpCode', 'mpChatInput']) {
    const inp = $(id);
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        if (id === 'mpName') $('mpCreate').click();
        else if (id === 'mpCode') $('mpJoin').click();
        else submitChat();
      }
      if (e.key === 'Escape') inp.blur();
    });
    inp.addEventListener('keyup', (e) => e.stopPropagation());
    inp.addEventListener('keypress', (e) => e.stopPropagation());
  }
  try { const saved = localStorage.getItem('umbra-mp-name'); if (saved) $('mpName').value = saved; } catch {}
  const requireServer = () => {
    if (NET.ws && NET.ws.readyState === 1) return true;
    showErr(NET.ws ? 'Соединение с сервером ещё не готово — подождите секунду и нажмите ещё раз.' : NO_SERVER_MSG);
    return false;
  };
  $('mpCreate').addEventListener('click', () => { if (!requireServer()) return; showErr(''); send({ t: 'create', name: readName() }); });
  $('mpJoin').addEventListener('click', () => {
    const code = ($('mpCode').value || '').trim().toUpperCase();
    if (code.length < 4) { showErr('Введите 4-символьный код комнаты.'); return; }
    if (!requireServer()) return;
    showErr(''); send({ t: 'join', code, name: readName() });
  });
  $('mpReady').addEventListener('click', () => {
    if (!G.room) return;
    const me = G.room.players.find(p => p.id === NET.id);
    send({ t: 'ready', v: !(me && me.ready) });
  });
  $('mpStart').addEventListener('click', () => send({ t: 'start', mode: $('mpMode').value }));
  $('mpLeave').addEventListener('click', () => send({ t: 'leave' }));
  $('mpCopy').addEventListener('click', async () => {
    if (!G.room) return;
    try { await navigator.clipboard.writeText(G.room.code); $('mpCopy').textContent = 'скопировано'; }
    catch { window.prompt('Скопируйте код комнаты:', G.room.code); }
    setTimeout(() => { $('mpCopy').textContent = 'копировать код'; }, 1300);
  });
  $('mpBackMenu').addEventListener('click', () => send({ t: 'menu' }));
  $('mpRejoin').addEventListener('click', () => { if (G.mode) enterDrive(G.mode); });
  // Enter в игре открывает чат (перехватываем в capture, чтобы игра не реагировала)
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !G.room) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
    e.preventDefault(); e.stopPropagation();
    $('mpChatInput').focus();
  }, true);
}

function readName() {
  let n = ($('mpName').value || '').trim().slice(0, 14) || 'Пилот';
  try { localStorage.setItem('umbra-mp-name', n); } catch {}
  return n;
}
function showErr(msg) {
  const el = $('mpErr'); if (!el) return;
  el.textContent = msg || '';
}

// ---------------------------------------------------------------- сеть
// Адрес WebSocket-сервера: ?ws=… в ссылке → сохранённый → тот же хост.
// На github.io (статический хостинг) сервера нет — там работает только одиночная игра.
function resolveWsUrl() {
  try {
    const q = new URLSearchParams(location.search).get('ws');
    if (q) return q;
    const saved = localStorage.getItem('umbra-mp-ws');
    if (saved) return saved;
  } catch {}
  if (location.protocol === 'file:') return null;
  const h = location.hostname;
  if (h.endsWith('.github.io') || h.endsWith('.githubusercontent.com')) return null;
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
}
const NO_SERVER_MSG = 'Это статическая копия (GitHub Pages): одиночные режимы работают, а для сетевой игры нужен запущенный сервер (node server.js). Адрес сервера можно передать в ссылке: ?ws=ws://… или wss://…';
function connectWS() {
  const url = resolveWsUrl();
  if (!url) { NET.connected = false; setStatus('без сервера'); showErr(NO_SERVER_MSG); return; }
  try { NET.ws = new WebSocket(url); }
  catch { setStatus('нет связи'); return; }
  NET.ws.onopen = () => { NET.connected = true; setStatus('онлайн'); };
  NET.ws.onclose = () => { NET.connected = false; setStatus('нет связи'); };
  NET.ws.onerror = () => { setStatus('нет связи'); showErr('Нет связи с сервером. Запущен ли node server.js?'); };
  NET.ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } onMsg(m); };
}
function send(o) { if (NET.ws && NET.ws.readyState === 1) NET.ws.send(JSON.stringify(o)); }
function setStatus(text) { const el = $('mpStatus'); if (el) el.textContent = text; }

function onMsg(m) {
  switch (m.t) {
    case 'hello': NET.id = m.id; break;
    case 'error': showErr(m.msg); break;
    case 'room': onRoom(m); break;
    case 'go': G.mode = m.mode; G.drive = true; enterDrive(m.mode); break;
    case 'toMenu': onToMenu(); break;
    case 'states': onStates(m); break;
    case 'chat': addChat(m.name, m.color, m.text); break;
    case 'left': onLeft(); break;
  }
}

function onLeft() {
  G.room = null; G.drive = false;
  syncRemotes();
  renderRoom();
}

function onRoom(m) {
  G.room = m;
  if (m.state === 'lobby') G.drive = false;
  syncRemotes();
  renderRoom();
}
function onToMenu() {
  G.drive = false;
  try { const D = window.__drive; if (D && D.game && D.game.state !== 'menu' && D.game.state !== 'boot') D.menu(); } catch {}
  renderRoom();
}

function onStates(m) {
  for (const s of m.p) {
    if (s.id === NET.id) continue;
    const r = remotes.get(s.id);
    if (!r) continue;
    r.tx = s.x; r.ty = s.y; r.tz = s.z;
    r.tq.set(s.qx, s.qy, s.qz, s.qw);
    r.speed = s.sp; r.steer = s.st; r.live = !!s.live; r.hasPos = true;
  }
}

// ---------------------------------------------------------------- запуск заезда через __drive
function waitReady(cb) {
  const t0 = performance.now();
  (function poll() {
    const D = window.__drive;
    if (D && D.game && D.game.ready) return cb();
    if (performance.now() - t0 > 180000) { showErr('Игра так и не загрузилась.'); return; }
    setTimeout(poll, 250);
  })();
}

function enterDrive(mode) {
  const D = window.__drive;
  if (!D || !D.game || !D.game.ready) { setStatus('ждём загрузки игры…'); waitReady(() => enterDrive(mode)); return; }
  try {
    D.start(mode);
    const room = G.room;
    const slot = room ? Math.max(0, room.players.findIndex(p => p.id === NET.id)) : 0;
    const START = D.road && typeof D.road.START === 'number' ? D.road.START : 0;
    const s = START - 12 - slot * 8;
    const d = slot % 2 ? 2.4 : -2.4;
    D.place(s, d, 0);
  } catch (e) {
    showErr('Не удалось стартовать: ' + (e && e.message ? e.message : e));
  }
  renderRoom();
}

// ---------------------------------------------------------------- удалённые машины
function buildRemoteCar(colorHex) {
  const group = new THREE.Group();
  // без env-карты металл в сумерках чернеет, поэтому металличность низкая + лёгкое свечение цвета
  const bodyMat = new THREE.MeshStandardMaterial({ color: colorHex, metalness: 0.15, roughness: 0.45, emissive: colorHex, emissiveIntensity: 0.3 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1420, metalness: 0.9, roughness: 0.18 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0e1116, metalness: 0.4, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.5, 1.9), bodyMat); body.position.y = 0.55; body.castShadow = true; group.add(body);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.3, 1.76), bodyMat); nose.position.set(2.0, 0.44, 0); group.add(nose);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.46, 1.62), glassMat); cabin.position.set(-0.25, 0.98, 0); cabin.castShadow = true; group.add(cabin);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.07, 1.5), bodyMat); roof.position.set(-0.25, 1.24, 0); group.add(roof);
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.07, 1.8), darkMat); spoiler.position.set(-2.0, 1.08, 0); group.add(spoiler);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffdda0, emissiveIntensity: 2.4 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2b2b, emissive: 0xd40f0f, emissiveIntensity: 1.4 });
  for (const sz of [-0.62, 0.62]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.42), headMat); h.position.set(2.46, 0.52, sz); group.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.5), tailMat); t.position.set(-2.16, 0.66, sz); group.add(t);
  }
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 14); wheelGeo.rotateX(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.32, 8); hubGeo.rotateX(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.85 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x9aa2ad, roughness: 0.35, metalness: 0.7 });
  const wheels = [];
  for (const [x, z, front] of [[1.32, -0.93, true], [1.32, 0.93, true], [-1.32, -0.93, false], [-1.32, 0.93, false]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.36, z);
    const w = new THREE.Mesh(wheelGeo, wheelMat); w.add(new THREE.Mesh(hubGeo, hubMat)); pivot.add(w); group.add(pivot);
    wheels.push({ pivot, spin: w, front });
  }
  return { group, wheels };
}

function makeLabel(text, colorCss) {
  const c = document.createElement('canvas'); c.width = 384; c.height = 96;
  const g = c.getContext('2d');
  g.font = '700 42px "Sofia Sans","Segoe UI",sans-serif';
  const tw = g.measureText(text).width, w = Math.min(378, tw + 44), x = (384 - w) / 2;
  g.fillStyle = 'rgba(7,8,12,.74)'; roundRect(g, x, 14, w, 68, 16); g.fill();
  g.strokeStyle = colorCss; g.lineWidth = 3; roundRect(g, x, 14, w, 68, 16); g.stroke();
  g.fillStyle = colorCss; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 192, 51);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sp = new THREE.Sprite(mat); sp.scale.set(3.1, 0.78, 1); sp.position.set(0, 2.55, 0);
  return sp;
}

function syncRemotes() {
  const scene = window.__drive && window.__drive.scene;
  const room = G.room;
  if (!room) {
    for (const r of remotes.values()) { if (scene) scene.remove(r.car.group); }
    remotes.clear();
    return;
  }
  const ids = new Set(room.players.map(p => p.id));
  for (const [id, r] of [...remotes]) {
    if (!ids.has(id) || id === NET.id) { if (scene) scene.remove(r.car.group); remotes.delete(id); }
  }
  for (const p of room.players) {
    if (p.id === NET.id || remotes.has(p.id)) continue;
    const car = buildRemoteCar(PALETTE[p.color % PALETTE.length]);
    const label = makeLabel(p.name, hexCss(PALETTE[p.color % PALETTE.length]));
    car.group.add(label);
    car.group.visible = false;
    if (scene) scene.add(car.group);
    remotes.set(p.id, { car, label, x: 0, y: -200, z: 0, q: new THREE.Quaternion(), tx: 0, ty: -200, tz: 0, tq: new THREE.Quaternion(), speed: 0, steer: 0, live: false, hasPos: false });
  }
}

// ---------------------------------------------------------------- интерфейс комнаты
function playerDot(color) {
  const i = document.createElement('i'); i.className = 'dot'; i.style.background = hexCss(PALETTE[color % PALETTE.length]); return i;
}
function renderRoom() {
  const room = G.room;
  $('mpEntry').classList.toggle('mp-hidden', !!room);
  $('mpLobby').classList.toggle('mp-hidden', !room || room.state !== 'lobby');
  $('mpDrive').classList.toggle('mp-hidden', !room || room.state !== 'drive');
  $('mpChatWrap').classList.toggle('mp-hidden', !room);
  setStatus(NET.connected ? (room ? 'в комнате' : 'онлайн') : 'нет связи');
  if (!room) return;
  const isLobby = room.state === 'lobby';
  if (isLobby) {
    $('mpCodeShow').textContent = room.code;
    const ul = $('mpPlayers'); ul.innerHTML = '';
    for (const p of room.players) {
      const li = document.createElement('li');
      li.append(playerDot(p.color));
      const nm = document.createElement('span'); nm.textContent = p.name + (p.id === NET.id ? ' (вы)' : '');
      const tag = document.createElement('em');
      if (p.id === room.hostId) { tag.textContent = 'хост'; tag.className = 'ok'; }
      else if (p.ready) { tag.textContent = 'готов'; tag.className = 'ok'; }
      else { tag.textContent = '…'; }
      li.append(nm, tag); ul.append(li);
    }
    const me = room.players.find(p => p.id === NET.id);
    const isHost = room.hostId === NET.id;
    $('mpReady').classList.toggle('mp-hidden', isHost);
    $('mpStart').classList.toggle('mp-hidden', !isHost);
    $('mpReady').textContent = me && me.ready ? 'Отменить готовность' : 'Я готов';
    const notReady = room.players.filter(p => p.id !== room.hostId && !p.ready).map(p => p.name);
    $('mpStart').disabled = notReady.length > 0;
    $('mpMode').disabled = !isHost;
    if (isHost) $('mpMode').value = room.mode || 'trafik';
    $('mpHint').textContent = room.players.length < 2
      ? 'Позовите друзей: передайте им код комнаты. Можно катнуть и одному.'
      : isHost
        ? (notReady.length ? 'Ждём готовности: ' + notReady.join(', ') : 'Все готовы — можно начинать! Режим выбираете вы.')
        : (me && me.ready ? 'Вы готовы. Ждём, когда хост начнёт заезд.' : 'Отметьтесь «Я готов», чтобы хост смог запустить заезд.');
  }
  if (!isLobby) {
    $('mpCodeDrive').textContent = room.code;
    $('mpBackMenu').classList.toggle('mp-hidden', room.hostId !== NET.id);
    refreshDrive();
  }
}

function refreshDrive() {
  const room = G.room;
  if (!room || room.state !== 'drive') return;
  const D = window.__drive;
  const st = D && D.game ? D.game.state : 'boot';
  const live = st === 'drive' || st === 'countdown';
  $('mpModeShow').textContent = room.mode === 'vaqt' ? 'пустая трасса' : 'открытая дорога';
  $('mpRejoin').classList.toggle('mp-hidden', !(G.drive && !live && st === 'menu'));
  const ul = $('mpPlayersDrive'); ul.innerHTML = '';
  for (const p of room.players) {
    const li = document.createElement('li');
    li.append(playerDot(p.color));
    const nm = document.createElement('span'); nm.textContent = p.name + (p.id === NET.id ? ' (вы)' : '');
    const em = document.createElement('em');
    let on;
    if (p.id === NET.id) on = live;
    else { const r = remotes.get(p.id); on = !!(r && r.live); }
    em.textContent = on ? (st === 'countdown' ? 'на старте' : 'в заезде') : 'в меню';
    if (on) em.className = 'ok';
    li.append(nm, em); ul.append(li);
  }
}

// ---------------------------------------------------------------- чат
function addChat(name, color, text) {
  const log = $('mpChatLog'); if (!log) return;
  const div = document.createElement('div'); div.className = 'mp-chat-msg';
  const b = document.createElement('b'); b.textContent = (name || 'Пилот') + ':';
  b.style.color = hexCss(PALETTE[(color || 0) % PALETTE.length]);
  div.append(b, document.createTextNode(text));
  log.append(div);
  while (log.children.length > 6) log.firstChild.remove();
  setTimeout(() => div.classList.add('fade'), 9000);
  setTimeout(() => div.remove(), 10000);
}
function submitChat() {
  const inp = $('mpChatInput'); if (!inp) return;
  const text = inp.value.trim(); inp.value = '';
  if (text) send({ t: 'chat', text });
  inp.blur();
}

// ---------------------------------------------------------------- циклы
let lastT = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000)); lastT = now;
  const D = window.__drive;
  const st = D && D.game ? D.game.state : 'boot';
  const live = st === 'drive' || st === 'countdown';
  const roomState = G.room ? G.room.state : null;
  for (const r of remotes.values()) {
    const show = r.hasPos && roomState === 'drive' && live && r.live;
    r.car.group.visible = show;
    if (!r.hasPos) continue;
    const k = 1 - Math.exp(-12 * dt);
    r.x += (r.tx - r.x) * k; r.y += (r.ty - r.y) * k; r.z += (r.tz - r.z) * k;
    r.q.slerp(r.tq, k);
    r.car.group.position.set(r.x, r.y, r.z);
    r.car.group.quaternion.copy(r.q);
    if (show) {
      const spin = (r.speed || 0) / 0.36 * dt;
      for (const w of r.car.wheels) {
        w.spin.rotation.z += spin;
        if (w.front) w.pivot.rotation.y = (r.steer || 0) * 0.9;
      }
    }
  }
  const panel = $('mpPanel');
  if (panel) {
    const hide = st === 'boot' || st === 'film';
    const want = hide ? 'none' : '';
    if (panel.style.display !== want) panel.style.display = want;
  }
  if (now - chatTimer > 300) { chatTimer = now; refreshDrive(); }
}

setInterval(() => {
  if (!NET.connected || !G.room || G.room.state !== 'drive') return;
  const D = window.__drive;
  if (!D || !D.game || !D.game.ready) return;
  const st = D.game.state;
  const live = st === 'drive' || st === 'countdown';
  if (live && D.sim) {
    const s = D.sim;
    lastPose = { x: s.p.x, y: s.p.y, z: s.p.z, qx: s.q.x, qy: s.q.y, qz: s.q.z, qw: s.q.w, sp: s.speed || 0, st: s.steer || 0 };
    send({ t: 'state', ...lastPose, live: true });
  } else {
    send({ t: 'state', ...lastPose, live: false });
  }
}, 66);

function init() {
  initDOM();
  connectWS();
  requestAnimationFrame(loop);
  // для отладки из консоли
  window.__mp = { G, NET, remotes, send, enterDrive };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
