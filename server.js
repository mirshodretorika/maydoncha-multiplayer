'use strict';
// YANGI OLAM — DO'STLAR BILAN | MIRWORK | server (1-bosqich)
const express = require('express'), http = require('http'), path = require('path'), fs = require('fs');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000, MAX_PLAYERS = 30, TICK = 20, WORLD = 240, RUN = 6.5;
const DAY_MS = 48 * 60000;                       // 1 o'yin kuni = 48 real daqiqa
const FOUNT = { x: 40, z: 40 }, KIOSK = { x: 40, z: 60 };
// ---- 2-bosqich: mashinalar flotti (server — yagona haqiqat manbai)
const FUEL = { x: 70, z: 9 }, TYPES = { sedan: 22, sport: 34, taxi: 20 };
const FLEET = [['sedan', '#2f6f9f', 30, 5.3, 1.5708], ['sport', '#c8452e', 46, 5.3, 1.5708], ['taxi', '#e0b03a', 62, 5.3, 1.5708], ['sedan', '#d6d6d6', -24, -5.3, -1.5708],
  ['sport', '#1d1d22', -44, -5.3, -1.5708], ['sedan', '#4b8f4a', 5.3, 30, 0], ['taxi', '#e0b03a', -5.3, -30, 3.1416], ['sport', '#8a5a3a', 5.3, -46, 0]]
  .map(([t, c, x, z, ry], id) => ({ id, t, c, x, z, ry, v: 0, fuel: 100, dmg: 0, drv: null }));
const cpub = c => [c.id, +c.x.toFixed(2), +c.z.toFixed(2), +c.ry.toFixed(2), +c.v.toFixed(1), c.drv ? 1 : 0, Math.round(c.fuel), Math.round(c.dmg)];
function leave(e) {                                  // haydovchi mashinadan chiqadi (o'ng tomonga, yo'lakka)
  const c = FLEET[e.p.car];
  if (c) { c.drv = null; c.v = 0; e.p.x = c.x - Math.cos(c.ry) * 2.6; e.p.z = c.z + Math.sin(c.ry) * 2.6; }
  e.p.car = null;
}


// ---- Saqlash: JSON fayl, atomar yozuv (vaqtinchalik faylga yozib, so'ng almashtiriladi)
const DB_FILE = path.join(__dirname, 'data', 'yangi-olam.json');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
let db = { world: { t0: Date.now() }, players: {} };
try { const j = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); if (j && j.players) db = j; } catch (e) { /* birinchi ishga tushirish */ }
if (!db.world || !db.world.t0) db.world = { t0: Date.now() };
let dirty = true;
function save() {
  if (!dirty) return; dirty = false;
  const tmp = DB_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, DB_FILE); }
  catch (e) { console.error('Saqlashda xato:', e.message); dirty = true; }
}
setInterval(save, 5000);
const gameMin = () => (Date.now() - db.world.t0) / DAY_MS * 1440 + 480;   // o'yin 08:00 dan boshlanadi

// ---- 3-bosqich: iqtisodiyot (pul, bank, do'kon, ishlar — hammasi serverda tekshiriladi)
const PLACES = [{ k: 'passport', x: 26, z: 9.6, t: 'PASPORT' }, { k: 'atm', x: 34, z: 9.6, t: 'BANKOMAT' }, { k: 'jobs', x: 56, z: 9.6, t: 'ISH BYUROSI' }, { k: 'shop', x: 9.6, z: 40, t: 'DO‘KON' }, { k: 'hotel', x: 9.6, z: 56, t: 'MEHMONXONA' }];
const ITEMS = { non: { n: 'Non', p: 4000, hu: 25 }, suv: { n: 'Suv', p: 3000, th: 40 }, sendvich: { n: 'Sendvich', p: 12000, hu: 50 }, sharbat: { n: 'Sharbat', p: 7000, th: 35, hu: 5 } };
const LIT = Array.from({ length: 16 }, (_, i) => { const u = i * 15.5, k = Math.floor(u / 62), f = u % 62; return [[9 + f, 9], [71, 9 + f], [71 - f, 71], [9, 71 - f]][k]; });   // park bloki yo'laklaridagi axlat
const litAt = LIT.map(() => 0), litState = () => litAt.map(t => (t > Date.now() ? 0 : 1));
const DELIV = [[-40, 9.6], [-40, -9.6], [120, 9.6], [120, -9.6], [9.6, 120], [-9.6, 120]], PAY = { lit: 6000, del: 20000, bonus: 15000, hotel: 35000 };
const eco = p => ({ cash: p.cash, bank: p.bank, passport: !!p.passport, inv: p.inv, energy: Math.round(p.energy), hist: p.hist.slice(-8), job: p.job ? { k: p.job.k, n: p.job.n, d: p.job.d != null ? DELIV[p.job.d] : null } : null });

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app), io = new Server(server);
const live = new Map();                            // socket.id -> { p, sock, lm, la }

const HEX = /^#[0-9a-f]{6}$/i;
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16) || 'Oyinchi';
function cleanLook(l) {
  l = l || {}; const f = (v, d) => (HEX.test(v) ? v : d);
  return { g: l.g === 1 ? 1 : 0, skin: f(l.skin, '#d9a679'), hair: f(l.hair, '#1b1512'), shirt: f(l.shirt, '#2f6f9f'), pants: f(l.pants, '#26324a') };
}
const pub = p => ({ id: p.id, name: p.name, x: p.x, z: p.z, ry: p.ry, hp: Math.round(p.hp), hunger: Math.round(p.hunger), thirst: Math.round(p.thirst), energy: Math.round(p.energy), cash: p.cash, bank: p.bank });
const info = (id, p) => ({ id, name: p.name, look: p.look, x: p.x, z: p.z, ry: p.ry });

io.on('connection', s => {
  if (live.size >= MAX_PLAYERS) { s.emit('full', MAX_PLAYERS); s.disconnect(true); return; }

  s.on('join', d => {
    if (live.has(s.id) || !d || typeof d.token !== 'string' || !/^[a-f0-9]{16,64}$/.test(d.token)) return;
    for (const [id, e] of live) if (e.p.token === d.token) { if (e.p.car != null) leave(e); e.sock.emit('kicked'); e.sock.disconnect(true); live.delete(id); }
    if (live.size >= MAX_PLAYERS) { s.emit('full', MAX_PLAYERS); s.disconnect(true); return; }   // limit join paytida ham tekshiriladi
    let p = db.players[d.token];
    if (!p) p = db.players[d.token] = { token: d.token, id: 'P' + Math.floor(1000 + Math.random() * 9000), name: cleanName(d.name), look: cleanLook(d.look), x: 20, z: 9, ry: 0, hp: 100, hunger: 100, thirst: 100, cash: 0, bank: 0 };
    else { p.name = cleanName(d.name); p.look = cleanLook(d.look); }
    p.y = 0; p.sp = 0; p.cr = 0; p.car = null; dirty = true;
    p.passport = !!p.passport; p.inv = p.inv || {}; p.hist = p.hist || []; if (typeof p.energy !== 'number') p.energy = 100; p.job = null;
    live.set(s.id, { p, sock: s, lm: Date.now(), la: 0 });
    s.emit('welcome', { id: s.id, me: pub(p), t: gameMin(), eco: eco(p), places: PLACES, items: ITEMS, litPos: LIT, lit: litState(), cars: FLEET.map(c => ({ id: c.id, t: c.t, c: c.c, x: c.x, z: c.z, ry: c.ry, v: c.v, fuel: Math.round(c.fuel), dmg: Math.round(c.dmg), drv: !!c.drv })), players: [...live].filter(([i]) => i !== s.id).map(([i, e]) => info(i, e.p)) });
    s.broadcast.emit('joined', info(s.id, p));
  });

  // Client yuborgan harakat serverda tekshiriladi: chegara va tezlik. Noqonuniy bo'lsa — orqaga qaytariladi.
  s.on('move', m => {
    const e = live.get(s.id); if (!e || e.p.car != null || !Array.isArray(m) || m.length < 6) return;
    const [x, y, z, ry, sp, cr] = m.map(Number);
    if (![x, y, z, ry, sp].every(Number.isFinite)) return;
    const now = Date.now(), dt = (now - e.lm) / 1000; if (dt < 0.03) return; e.lm = now;
    const p = e.p, lim = RUN * 1.25 * Math.min(dt, 0.6) + 1.5;
    if (Math.abs(x) > WORLD - 2 || Math.abs(z) > WORLD - 2 || Math.hypot(x - p.x, z - p.z) > lim) { s.emit('correct', [p.x, p.z]); return; }
    p.x = x; p.z = z; p.y = Math.max(0, Math.min(3.5, y)); p.ry = ry; p.sp = Math.max(0, Math.min(8, sp)); p.cr = cr ? 1 : 0; dirty = true;
  });

  // Suv va ovqat nuqtalari: masofa va kutish vaqti serverda tekshiriladi.
  s.on('act', k => {
    const e = live.get(s.id); if (!e) return;
    if (k === 'fuel') {                              // benzin: mashina shoxobchaga yaqin bo'lishi shart
      const c = FLEET[e.p.car];
      if (!c || Math.hypot(c.x - FUEL.x, c.z - FUEL.z) > 10) { s.emit('toast', 'Yoqilg‘i shoxobchasidan uzoqsiz.'); return; }
      c.fuel = 100; s.emit('refueled'); s.emit('toast', 'Bak to‘ldirildi (hozircha bepul).'); return;
    }
    const T = k === 'drink' ? FOUNT : k === 'eat' ? KIOSK : null; if (!T) return;
    const now = Date.now(), p = e.p; if (now - e.la < 2500) return;
    if (Math.hypot(p.x - T.x, p.z - T.z) > 6) { s.emit('toast', 'Juda uzoqsiz.'); return; }
    e.la = now;
    if (k === 'drink') p.thirst = Math.min(100, p.thirst + 60); else p.hunger = Math.min(100, p.hunger + 50);
    dirty = true; s.emit('needs', pub(p)); s.emit('toast', k === 'drink' ? 'Suv ichdingiz.' : 'Ovqatlandingiz.');
  });

  s.on('eco', m => {
    const e = live.get(s.id); if (!e || !m || typeof m.a !== 'string') return;
    const now = Date.now(); if (now - (e.le || 0) < 80) return; e.le = now;
    const p = e.p, no = t => s.emit('toast', t), at = (x, z, r) => p.car == null && Math.hypot(p.x - x, p.z - z) <= (r || 6), pl = k => PLACES.find(q => q.k === k), atp = k => at(pl(k).x, pl(k).z);
    const log = (t, a) => { p.hist.push([now, t, a]); if (p.hist.length > 30) p.hist.shift(); }, amt = m.v === 'all' ? 'all' : Math.floor(Number(m.v));
    switch (m.a) {
      case 'passport':
        if (!atp('passport')) return no('Pasport idorasidan uzoqsiz.'); if (p.passport) return no('Pasport allaqachon bor.');
        p.passport = true; log('Pasport olindi', 0); no('Pasport olindi.'); break;
      case 'dep': case 'wd': {
        if (!atp('atm')) return no('Bankomatdan uzoqsiz.'); if (!p.passport) return no('Avval pasport oling.');
        const src = m.a === 'dep' ? 'cash' : 'bank', n = amt === 'all' ? p[src] : amt;
        if (!(n > 0) || n > p[src]) return no('Mablag‘ yetarli emas.');
        if (m.a === 'dep') { p.cash -= n; p.bank += n; } else { p.bank -= n; p.cash += n; }
        log(m.a === 'dep' ? 'Bankka qo‘yildi' : 'Bankdan yechildi', m.a === 'dep' ? -n : n); break; }
      case 'buy': {
        if (!atp('shop')) return no('Do‘kondan uzoqsiz.'); const it = ITEMS[m.v]; if (!it) return; if (p.cash < it.p) return no('Pul yetarli emas.');
        p.cash -= it.p; p.inv[m.v] = (p.inv[m.v] || 0) + 1; log(it.n + ' sotib olindi', -it.p); break; }
      case 'use': {
        const it = ITEMS[m.v]; if (!it || !(p.inv[m.v] > 0)) return;
        if (--p.inv[m.v] <= 0) delete p.inv[m.v]; p.hunger = Math.min(100, p.hunger + (it.hu || 0)); p.thirst = Math.min(100, p.thirst + (it.th || 0)); break; }
      case 'hotel':
        if (!atp('hotel')) return no('Mehmonxonadan uzoqsiz.'); if (p.cash < PAY.hotel) return no('Pul yetarli emas.');
        p.cash -= PAY.hotel; p.energy = 100; log('Mehmonxona xonasi', -PAY.hotel); no('Yaxshi dam oldingiz.'); break;
      case 'job':
        if (m.v === 'quit') { p.job = null; break; }
        if (!atp('jobs')) return no('Ish byurosidan uzoqsiz.'); if (!p.passport) return no('Ishga kirish uchun pasport kerak.');
        if (m.v === 'cleaner') p.job = { k: 'cleaner', n: 0 };
        else if (m.v === 'courier') p.job = { k: 'courier', n: 0, d: Math.floor(Math.random() * DELIV.length), t0: now };
        else return;
        no('Ishga qabul qilindingiz.'); break;
      case 'pick': {                                  // axlat: masofa va 90 soniyalik qayta paydo bo'lish serverda tekshiriladi
        const i = Math.floor(Number(m.v));
        if (!p.job || p.job.k !== 'cleaner' || !LIT[i] || litAt[i] > now || !at(LIT[i][0], LIT[i][1], 3.5)) return;
        litAt[i] = now + 90000; p.cash += PAY.lit; p.job.n++; log('Ko‘cha tozalash', PAY.lit); io.emit('lit', litState()); break; }
      case 'deliver': {                               // posilka: manzilga yetish va tezlikka qarab to'lov
        const j = p.job; if (!j || j.k !== 'courier' || !at(DELIV[j.d][0], DELIV[j.d][1], 4.5)) return;
        const pay = PAY.del + Math.round(PAY.bonus * Math.max(0, 1 - (now - j.t0) / 180000));
        p.cash += pay; j.n++; j.d = (j.d + 1 + Math.floor(Math.random() * (DELIV.length - 1))) % DELIV.length; j.t0 = now; log('Posilka yetkazildi', pay); no('Posilka topshirildi: +' + pay + ' so‘m'); break; }
      default: return;
    }
    dirty = true; s.emit('eco', eco(p)); s.emit('needs', pub(p));
  });
  s.on('enter', id => {
    const e = live.get(s.id), c = FLEET[id]; if (!e || !c || e.p.car != null || c.drv) return;
    if (Math.hypot(e.p.x - c.x, e.p.z - c.z) > 5) { s.emit('toast', 'Mashina juda uzoqda.'); return; }
    c.drv = s.id; e.p.car = id; e.lm = Date.now(); s.emit('entered', { id, fuel: c.fuel, dmg: c.dmg });
  });
  s.on('exit', () => {
    const e = live.get(s.id); if (!e || e.p.car == null) return;
    if (Math.abs(FLEET[e.p.car].v) > 6) { s.emit('toast', 'Avval to‘xtang.'); return; }
    leave(e); dirty = true; s.emit('exited', [e.p.x, e.p.z]);
  });
  // Haydovchi mashinasi holati: tezlik/masofa/chegara tekshiriladi; yoqilg'i faqat kamayadi, shikast faqat oshadi.
  s.on('car', m => {
    const e = live.get(s.id); if (!e || e.p.car == null || !Array.isArray(m)) return;
    const c = FLEET[e.p.car], [x, z, ry, v, f, d] = m.map(Number); if (![x, z, ry, v, f, d].every(Number.isFinite)) return;
    const now = Date.now(), dt = (now - e.lm) / 1000; if (dt < 0.03) return; e.lm = now;
    const lim = TYPES[c.t] * 1.4 * Math.min(dt, 0.6) + 2;
    if (Math.abs(x) > WORLD - 2 || Math.abs(z) > WORLD - 2 || Math.abs(v) > TYPES[c.t] * 1.2 || Math.hypot(x - c.x, z - c.z) > lim) { s.emit('carfix', [c.x, c.z, c.ry]); return; }
    c.x = x; c.z = z; c.ry = ry; c.v = v; c.fuel = Math.max(0, Math.min(c.fuel, f)); c.dmg = Math.min(100, Math.max(c.dmg, d)); e.p.x = x; e.p.z = z; dirty = true;
  });

  s.on('disconnect', () => { const e = live.get(s.id); if (e && e.p.car != null) leave(e); if (!live.delete(s.id)) return; io.emit('left', s.id); dirty = true; save(); });
});

// Dunyo holati: 20 Hz, faqat 260 m ichidagi o'yinchilar yuboriladi.
setInterval(() => {
  for (const [id, e] of live) {
    const out = [];
    for (const [oid, o] of live) if (oid !== id && Math.hypot(o.p.x - e.p.x, o.p.z - e.p.z) < 260) out.push([oid, o.p.x, o.p.y, o.p.z, o.p.ry, o.p.sp, o.p.cr]);
    e.sock.volatile.emit('state', { n: live.size, p: out, c: FLEET.filter(c => Math.hypot(c.x - e.p.x, c.z - e.p.z) < 260).map(cpub) });
  }
}, 1000 / TICK);

// Ochlik va chanqoqlik (har 10 soniyada). 1-bosqichda HP 1 dan pastga tushmaydi.
setInterval(() => {
  for (const e of live.values()) {
    const p = e.p;
    p.hunger = Math.max(0, p.hunger - 0.5); p.thirst = Math.max(0, p.thirst - 0.7); p.energy = Math.max(0, p.energy - 0.35);
    if (p.hunger <= 0 || p.thirst <= 0 || p.energy <= 0) p.hp = Math.max(1, p.hp - 1);
    else if (p.hp < 100 && p.hunger > 30 && p.thirst > 30 && p.energy > 30) p.hp = Math.min(100, p.hp + 0.5);
    e.sock.emit('needs', pub(p));
  }
  io.emit('time', gameMin()); io.emit('lit', litState()); if (live.size) dirty = true;
}, 10000);

const bye = () => { save(); process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
server.listen(PORT, () => console.log(`YANGI OLAM serveri ishga tushdi: http://localhost:${PORT}  (maks. ${MAX_PLAYERS} o'yinchi)`));
