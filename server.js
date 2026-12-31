'use strict';
// UMBRA DRIVE — сервер сетевой игры для оригинального сайта.
// Ноль зависимостей: HTTP-раздача файлов + собственная реализация WebSocket.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8091);
const ROOT = __dirname;
const MAX_PLAYERS = 6;
const STATE_MS = 66;
const COLORS = 6;
const MODES = new Set(['trafik', 'vaqt']);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const now = () => Date.now();

// ------------------------------------------------------------------ WebSocket
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function wsFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[0] = 0x81; head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

function attachSocket(socket, onMessage, onClose) {
  let buf = Buffer.alloc(0);
  let frags = [], fragOp = 0;
  let alive = true;
  const conn = {
    send(obj) {
      if (!alive) return;
      try { socket.write(wsFrame(JSON.stringify(obj))); } catch { alive = false; }
    },
    close() { if (alive) { alive = false; try { socket.write(Buffer.from([0x88, 0])); socket.end(); } catch {} } },
  };
  const toMsg = (m) => { try { onMessage(m); } catch (e) { console.error('handle error', e); } };
  const deliver = () => {
    const all = Buffer.concat(frags); frags = [];
    if (fragOp !== 1) return;
    let msg = null;
    try { msg = JSON.parse(all.toString('utf8')); } catch { return; }
    if (msg && typeof msg === 'object') toMsg(msg);
  };
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > 1 << 20) { try { socket.destroy(); } catch {} return; }
    for (;;) {
      if (buf.length < 2) break;
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (masked) { if (buf.length < off + 4) break; off += 4; }
      if (buf.length < off + len) break;
      const data = Buffer.from(buf.subarray(off, off + len));
      if (masked) { const k = buf.subarray(off - 4, off); for (let i = 0; i < data.length; i++) data[i] ^= k[i & 3]; }
      buf = buf.subarray(off + len);
      if (op === 8) { onClose(); return; }
      if (op === 9) { try { socket.write(Buffer.concat([Buffer.from([0x8a, Math.min(data.length, 125)]), data.subarray(0, 125)])); } catch {} continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2) { frags = [data]; fragOp = op; if (fin) deliver(); }
      else if (op === 0) { frags.push(data); if (fin) deliver(); }
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => { if (alive) { alive = false; onClose(); } });
  return conn;
}

// ------------------------------------------------------------------ комнаты
/** @type {Map<string, any>} */
const rooms = new Map();
let nextId = 1;

function cleanName(s) {
  let n = String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14);
  return n || 'Пилот';
}
function makeCode() {
  for (let tries = 0; tries < 200; tries++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
  return 'R' + crypto.randomInt(1000, 9999);
}
function roomSnapshot(room) {
  return {
    t: 'room', code: room.code, hostId: room.hostId, state: room.state, mode: room.mode,
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color, ready: p.ready })),
  };
}
function broadcast(room, obj) { for (const p of room.players.values()) p.conn.send(obj); }
function broadcastRoom(room) { broadcast(room, roomSnapshot(room)); }

function freeColor(room) {
  const used = new Set([...room.players.values()].map(p => p.color));
  for (let i = 0; i < COLORS; i++) if (!used.has(i)) return i;
  return room.players.size % COLORS;
}

function leaveRoom(player) {
  const room = player.room;
  if (!room) return;
  player.room = null;
  room.players.delete(player.id);
  if (!room.players.size) { rooms.delete(room.code); return; }
  if (room.hostId === player.id) room.hostId = room.players.keys().next().value;
  broadcastRoom(room);
}

function tryCreate(player, msg) {
  leaveRoom(player);
  const room = { code: makeCode(), hostId: player.id, state: 'lobby', mode: 'trafik', players: new Map(), createdAt: now() };
  player.name = cleanName(msg.name);
  player.color = 0; player.ready = false; player.room = room;
  player.lastState = null; player.lastStateAt = 0;
  room.players.set(player.id, player);
  rooms.set(room.code, room);
  broadcastRoom(room);
}

function tryJoin(player, msg) {
  const code = String(msg.code || '').trim().toUpperCase().slice(0, 4);
  const room = rooms.get(code);
  if (!room) { player.conn.send({ t: 'error', msg: 'Комната не найдена — проверьте код.' }); return; }
  if (player.room === room) { broadcastRoom(room); return; }
  if (room.players.size >= MAX_PLAYERS) { player.conn.send({ t: 'error', msg: 'В комнате уже 6 пилотов — мест нет.' }); return; }
  leaveRoom(player);
  player.name = cleanName(msg.name);
  player.color = freeColor(room);
  player.ready = false; player.room = room;
  player.lastState = null; player.lastStateAt = 0;
  room.players.set(player.id, player);
  broadcastRoom(room);
  if (room.state === 'drive') player.conn.send({ t: 'go', mode: room.mode, startedAt: room.startedAt || now() });
}

function handleMessage(player, msg) {
  const room = player.room;
  switch (msg.t) {
    case 'create': tryCreate(player, msg); break;
    case 'join': tryJoin(player, msg); break;
    case 'leave': leaveRoom(player); player.conn.send({ t: 'left' }); break;
    case 'ready':
      if (!room) break;
      player.ready = !!msg.v;
      broadcastRoom(room);
      break;
    case 'start': {
      if (!room || room.state !== 'lobby') break;
      if (room.hostId !== player.id) { player.conn.send({ t: 'error', msg: 'Заезд запускает хост комнаты.' }); break; }
      const allReady = [...room.players.values()].every(p => p.id === room.hostId || p.ready);
      if (!allReady) { player.conn.send({ t: 'error', msg: 'Не все пилоты готовы.' }); break; }
      const mode = MODES.has(msg.mode) ? msg.mode : 'trafik';
      room.state = 'drive'; room.mode = mode; room.startedAt = now();
      broadcast(room, { t: 'go', mode, startedAt: room.startedAt });
      broadcastRoom(room);
      break;
    }
    case 'menu': {
      if (!room || room.hostId !== player.id) break;
      if (room.state !== 'drive') break;
      room.state = 'lobby';
      for (const p of room.players.values()) { p.lastState = null; }
      broadcast(room, { t: 'toMenu' });
      broadcastRoom(room);
      break;
    }
    case 'state': {
      if (!room || room.state !== 'drive') break;
      const { x, y, z, qx, qy, qz, qw, sp, st } = msg;
      if (![x, y, z, qx, qy, qz, qw, sp, st].every(Number.isFinite)) break;
      player.lastState = { id: player.id, x, y, z, qx, qy, qz, qw, sp, st, live: msg.live !== false ? 1 : 0 };
      player.lastStateAt = now();
      break;
    }
    case 'chat': {
      if (!room) break;
      const text = String(msg.text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
      if (!text) break;
      broadcast(room, { t: 'chat', id: player.id, name: player.name, color: player.color, text });
      break;
    }
    default: break;
  }
}

// рассылка позиций 15 Гц
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.state !== 'drive') continue;
    const p = [];
    for (const pl of room.players.values()) {
      if (pl.lastState && now() - pl.lastStateAt < 5000) p.push(pl.lastState);
    }
    if (p.length) broadcast(room, { t: 'states', p });
  }
}, STATE_MS);

// ------------------------------------------------------------------ HTTP
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok ' + rooms.size); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('404'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache' });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).pipe(res);
    });
  } catch { res.writeHead(500); res.end(); }
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  const player = { id: 'p' + (nextId++), conn: null, room: null, name: 'Пилот', color: 0, ready: false, lastState: null, lastStateAt: 0 };
  const conn = attachSocket(socket, (msg) => handleMessage(player, msg), () => leaveRoom(player));
  player.conn = conn;
  conn.send({ t: 'hello', id: player.id });
});

server.listen(PORT, '0.0.0.0', () => {
  const lan = [];
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) lan.push(i.address);
  console.log('UMBRA DRIVE — сетевой сервер запущен');
  console.log(`  локально:   http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  по сети:    http://${ip}:${PORT}`);
});
