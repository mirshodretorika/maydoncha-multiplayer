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
if (!db.houses) db.houses = {};                    // kvartira id -> egasining tokeni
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
const PLACES = [{ k: 'passport', x: 26, z: 9.6, t: 'PASPORT', o: [9, 17] }, { k: 'atm', x: 34, z: 9.6, t: 'BANKOMAT' }, { k: 'jobs', x: 56, z: 9.6, t: 'ISH BYUROSI', o: [8, 20] }, { k: 'shop', x: 9.6, z: 40, t: 'DO‘KON', o: [7, 23] }, { k: 'hotel', x: 9.6, z: 56, t: 'MEHMONXONA' }, { k: 'agency', x: -30, z: 9.6, t: 'KO‘CHMAS MULK', o: [9, 18] }, { k: 'dmv', x: 9.6, z: 24, t: 'GUVOHNOMA', o: [9, 17] }, { k: 'cafe', x: 44, z: 9.6, t: 'KAFE', o: [7, 21] }];
const ITEMS = { non: { n: 'Non', p: 4000, hu: 25 }, suv: { n: 'Suv', p: 3000, th: 40 }, sendvich: { n: 'Sendvich', p: 12000, hu: 50 }, sharbat: { n: 'Sharbat', p: 7000, th: 35, hu: 5 } };
const LIT = Array.from({ length: 16 }, (_, i) => { const u = i * 15.5, k = Math.floor(u / 62), f = u % 62; return [[9 + f, 9], [71, 9 + f], [71 - f, 71], [9, 71 - f]][k]; });   // park bloki yo'laklaridagi axlat
const litAt = LIT.map(() => 0), litState = () => litAt.map(t => (t > Date.now() ? 0 : 1));
const DELIV = [[-40, 9.6], [-40, -9.6], [120, 9.6], [120, -9.6], [9.6, 120], [-9.6, 120]], PAY = { pred: 20000, exam: 30000, lit: 6000, del: 20000, bonus: 15000, hotel: 35000 };
// Kvartiralar: eshik ko'chada, xona esa xaritadan tashqarida (z=1000, har kvartira o'z x ofsetida) — shaxsiy.
const TEST_MODE = String(process.env.TEST_MODE || '').trim() === '1';      // sinov rejimi: yangi profil 5 000 000 so'm, pasport va guvohnoma bilan boshlanadi
const EXAM = [
  { q: 'Svetoforning qizil chirog‘i yonganda nima qilinadi?', o: ['To‘xtash', 'Tezlikni oshirish', 'Signal berib o‘tib ketish'], a: 0 },
  { q: 'O‘yindagi shaharda harakat qaysi tomonlama?', o: ['Chap tomonlama', 'O‘ng tomonlama', 'Markaz bo‘ylab'], a: 1 },
  { q: 'Piyodalar o‘tish joyida piyoda turgan bo‘lsa?', o: ['O‘tib ketaman', 'To‘xtab, yo‘l beraman', 'Signal beraman'], a: 1 },
  { q: 'Yashil svetofor nimani anglatadi?', o: ['To‘xtash kerak', 'Yo‘l bo‘shligini tekshirib harakatni davom ettirish', 'Tezlikni keskin oshirish'], a: 1 },
  { q: 'Sariq svetofor yonganda nima qilinadi?', o: ['Tezlashaman', 'Imkon bo‘lsa to‘xtayman', 'Orqaga qaytaman'], a: 1 },
  { q: 'Yomg‘ir yoki qor paytida tezlik qanday bo‘lishi kerak?', o: ['Oshiriladi', 'Kamaytiriladi', 'O‘zgarmaydi'], a: 1 },
  { q: 'Yoqilg‘i tugab qolmasligi uchun nima qilinadi?', o: ['Yoqilg‘i shoxobchasida bak to‘ldiriladi', 'Dvigatel o‘chirilmaydi', 'Tezlik oshiriladi'], a: 0 },
  { q: 'Mashina shikastlangan bo‘lsa?', o: ['Maksimal tezlik kamayadi, ehtiyot bo‘lish kerak', 'Tezlik oshadi', 'Hech narsa o‘zgarmaydi'], a: 0 }];
// ---- Fond bozori va kripto: faqat o'yin ichidagi VIRTUAL iqtisodiyot (haqiqiy pulga bog'lanmagan). Narxlar, yangiliklar va savdo serverda.
const MKT_MS = +process.env.MKT_MS || 5000, NEWS_EVERY = +process.env.NEWS_TICKS || 12, PRED_MS = +process.env.PRED_MS || 20000, FEE = 0.005;
const ASSETS = [{ s: 'MIRT', n: 'MirTech', p: 12000, v: 0.012, c: 0 }, { s: 'OLTN', n: 'OltinBank', p: 8000, v: 0.008, c: 0 }, { s: 'AGRO', n: 'AgroYurt', p: 4500, v: 0.01, c: 0 }, { s: 'AUTO', n: 'AvtoSanoat', p: 21000, v: 0.011, c: 0 },
  { s: 'BTX', n: 'BitX (kripto)', p: 600000, v: 0.035, c: 1 }, { s: 'ETN', n: 'EtherNova (kripto)', p: 35000, v: 0.04, c: 1 }, { s: 'DOGO', n: 'DogeGo (kripto)', p: 120, v: 0.07, c: 1 }];
const mkt = { t: 0, hist: ASSETS.map(a => [a.p]), drift: ASSETS.map(() => 0), news: [] };
const NEWS = { up: ['yirik shartnoma imzoladi', 'daromadi kutilganidan yuqori chiqdi', 'investorlar qiziqishi ortmoqda'], down: ['kutilmagan yo‘qotishlarni e’lon qildi', 'mahsulotini chaqirib oldi', 'investorlar sotishga o‘tmoqda'] };
const mktPub = () => ({ a: ASSETS.map((a, i) => ({ s: a.s, n: a.n, c: a.c, p: Math.round(a.p * 100) / 100, h: mkt.hist[i] })), news: mkt.news });
const TAXI_PTS = [[-120, 0], [120, 0], [0, -120], [0, 120], [-120, 80], [120, -80], [80, -120], [-80, 120], [160, 40], [-160, -40], [40, 160], [-40, -160]];   // yo'l ustidagi nuqtalar
const jobTarget = j => (j.k === 'courier' ? DELIV[j.d] : j.k === 'taxi' ? TAXI_PTS[j.st === 0 ? j.a : j.b] : null);
const LOAN_MAX = 500000, LOAN_RATE = 0.03;          // kredit: eng ko'pi 500 000 so'm, har o'yin kuniga 3% (murakkab foiz)
const accrue = p => { if (p.loan > 0) { const now = Date.now(); p.loan *= Math.pow(1 + LOAN_RATE, (now - (p.loanT || now)) / DAY_MS); p.loanT = now; } };
const ING = ['non', 'go‘sht', 'pomidor', 'piyoz', 'pishloq', 'sous'];
const HOUSES = [{ id: 0, n: 'Studiya', p: 400000, x: -42, z: 10.6 }, { id: 1, n: '1 xonali kvartira', p: 900000, x: -56, z: 10.6 }, { id: 2, n: '2 xonali kvartira', p: 2000000, x: -70, z: 10.6 }];
const eco = p => (accrue(p), { cash: p.cash, bank: p.bank, id: p.id, loan: Math.round(p.loan || 0), loanMax: LOAN_MAX, passport: !!p.passport, license: !!p.license, inv: p.inv, energy: Math.round(p.energy), fridge: p.fridge, port: p.port, houses: HOUSES.map(h => ({ id: h.id, n: h.n, p: h.p, x: h.x, z: h.z, own: db.houses[h.id] === p.token, sold: !!db.houses[h.id] })), hist: p.hist.slice(-8), job: p.job ? { k: p.job.k, n: p.job.n, d: jobTarget(p.job), s: p.job.streak || 0, st: p.job.st || 0, pr: p.pred ? { s: ASSETS[p.pred.i].s, dir: p.pred.dir, t: p.pred.t } : null, or: p.order ? p.order.rec : null } : null });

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
    if (!p) p = db.players[d.token] = { token: d.token, id: 'P' + Math.floor(1000 + Math.random() * 9000), name: cleanName(d.name), look: cleanLook(d.look), x: 20, z: 9, ry: 0, hp: 100, hunger: 100, thirst: 100, cash: TEST_MODE ? 5000000 : 0, bank: 0, passport: TEST_MODE, license: TEST_MODE };
    else { p.name = cleanName(d.name); p.look = cleanLook(d.look); }
    p.y = 0; p.sp = 0; p.cr = 0; p.car = null; dirty = true;
    p.passport = !!p.passport; p.license = !!p.license; p.inv = p.inv || {}; p.hist = p.hist || []; if (typeof p.energy !== 'number') p.energy = 100; p.job = null; p.pred = null; p.order = null; p.fridge = p.fridge || {}; p.port = p.port || {};
    if (p.in != null && HOUSES[p.in]) { p.x = HOUSES[p.in].x; p.z = HOUSES[p.in].z - 1.6; } p.in = null;   // uyda chiqib ketgan bo'lsa — eshik oldiga
    live.set(s.id, { p, sock: s, lm: Date.now(), la: 0 });
    s.emit('welcome', { id: s.id, me: pub(p), t: gameMin(), eco: eco(p), ing: ING, mkt: mktPub(), exam: EXAM.map(({ q, o }) => ({ q, o })), places: PLACES, items: ITEMS, litPos: LIT, lit: litState(), cars: FLEET.map(c => ({ id: c.id, t: c.t, c: c.c, x: c.x, z: c.z, ry: c.ry, v: c.v, fuel: Math.round(c.fuel), dmg: Math.round(c.dmg), drv: !!c.drv })), players: [...live].filter(([i]) => i !== s.id).map(([i, e]) => info(i, e.p)) });
    s.broadcast.emit('joined', info(s.id, p));
  });

  // Client yuborgan harakat serverda tekshiriladi: chegara va tezlik. Noqonuniy bo'lsa — orqaga qaytariladi.
  s.on('move', m => {
    const e = live.get(s.id); if (!e || e.p.car != null || !Array.isArray(m) || m.length < 6) return;
    const [x, y, z, ry, sp, cr] = m.map(Number);
    if (![x, y, z, ry, sp].every(Number.isFinite)) return;
    const now = Date.now(), dt = (now - e.lm) / 1000; if (dt < 0.03) return; e.lm = now;
    const p = e.p, lim = RUN * 1.25 * Math.min(dt, 0.6) + 1.5;
    const out = p.in != null ? (Math.abs(x - p.in * 40) > 7 || Math.abs(z - 1000) > 6.2) : (Math.abs(x) > WORLD - 2 || Math.abs(z) > WORLD - 2);   // uy ichida — faqat xona chegarasi
    if (out || Math.hypot(x - p.x, z - p.z) > lim) { s.emit('correct', [p.x, p.z]); return; }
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
    const p = e.p, no = t => s.emit('toast', t), at = (x, z, r) => p.car == null && Math.hypot(p.x - x, p.z - z) <= (r || 6), pl = k => PLACES.find(q => q.k === k), atp = k => at(pl(k).x, pl(k).z),
      gate = (k, far) => { if (!atp(k)) return far; const q = pl(k), h = (gameMin() % 1440) / 60; return q.o && (h < q.o[0] || h >= q.o[1]) ? 'Yopiq. Ish vaqti: ' + q.o[0] + ':00–' + q.o[1] + ':00.' : ''; };   // masofa + ish vaqti
    const log = (t, a) => { p.hist.push([now, t, a]); if (p.hist.length > 30) p.hist.shift(); }, amt = m.v === 'all' ? 'all' : Math.floor(Number(m.v));
    switch (m.a) {
      case 'passport':
        { const r = gate('passport', 'Pasport idorasidan uzoqsiz.'); if (r) return no(r); } if (p.passport) return no('Pasport allaqachon bor.');
        p.passport = true; log('Pasport olindi', 0); no('Pasport olindi.'); break;
      case 'dep': case 'wd': {
        if (!atp('atm')) return no('Bankomatdan uzoqsiz.'); if (!p.passport) return no('Avval pasport oling.');
        const src = m.a === 'dep' ? 'cash' : 'bank', n = amt === 'all' ? p[src] : amt;
        if (!(n > 0) || n > p[src]) return no('Mablag‘ yetarli emas.');
        if (m.a === 'dep') { p.cash -= n; p.bank += n; } else { p.bank -= n; p.cash += n; }
        log(m.a === 'dep' ? 'Bankka qo‘yildi' : 'Bankdan yechildi', m.a === 'dep' ? -n : n); break; }
      case 'buy': {
        { const r = gate('shop', 'Do‘kondan uzoqsiz.'); if (r) return no(r); } const it = ITEMS[m.v]; if (!it) return; if (p.cash < it.p) return no('Pul yetarli emas.');
        p.cash -= it.p; p.inv[m.v] = (p.inv[m.v] || 0) + 1; log(it.n + ' sotib olindi', -it.p); break; }
      case 'use': {
        const it = ITEMS[m.v]; if (!it || !(p.inv[m.v] > 0)) return;
        if (--p.inv[m.v] <= 0) delete p.inv[m.v]; p.hunger = Math.min(100, p.hunger + (it.hu || 0)); p.thirst = Math.min(100, p.thirst + (it.th || 0)); break; }
      case 'hotel':
        if (!atp('hotel')) return no('Mehmonxonadan uzoqsiz.'); if (p.cash < PAY.hotel) return no('Pul yetarli emas.');
        p.cash -= PAY.hotel; p.energy = 100; log('Mehmonxona xonasi', -PAY.hotel); no('Yaxshi dam oldingiz.'); break;
      case 'job':
        if (m.v === 'quit') { p.job = null; break; }
        { const r = gate('jobs', 'Ish byurosidan uzoqsiz.'); if (r) return no(r); } if (!p.passport) return no('Ishga kirish uchun pasport kerak.');
        if (m.v === 'cleaner') p.job = { k: 'cleaner', n: 0 };
        else if (m.v === 'courier') p.job = { k: 'courier', n: 0, d: Math.floor(Math.random() * DELIV.length), t0: now };
        else if (m.v === 'trader') p.job = { k: 'trader', n: 0, streak: 0 };
        else if (m.v === 'cook') p.job = { k: 'cook', n: 0 };
        else if (m.v === 'taxi') {
          if (!p.license) return no('Taksi haydash uchun haydovchilik guvohnomasi kerak.');
          p.job = { k: 'taxi', n: 0, st: 0, a: Math.floor(Math.random() * TAXI_PTS.length), b: null, t0: now, d0: 0 };
        } else return;
        no('Ishga qabul qilindingiz.'); break;
      case 'pick': {                                  // axlat: masofa va 90 soniyalik qayta paydo bo'lish serverda tekshiriladi
        const i = Math.floor(Number(m.v));
        if (!p.job || p.job.k !== 'cleaner' || !LIT[i] || litAt[i] > now || !at(LIT[i][0], LIT[i][1], 3.5)) return;
        litAt[i] = now + 90000; p.cash += PAY.lit; p.job.n++; log('Ko‘cha tozalash', PAY.lit); io.emit('lit', litState()); break; }
      case 'deliver': {                               // posilka: manzilga yetish va tezlikka qarab to'lov
        const j = p.job; if (!j || j.k !== 'courier' || !at(DELIV[j.d][0], DELIV[j.d][1], 4.5)) return;
        const pay = PAY.del + Math.round(PAY.bonus * Math.max(0, 1 - (now - j.t0) / 180000));
        p.cash += pay; j.n++; j.d = (j.d + 1 + Math.floor(Math.random() * (DELIV.length - 1))) % DELIV.length; j.t0 = now; log('Posilka yetkazildi', pay); no('Posilka topshirildi: +' + pay + ' so‘m'); break; }
      case 'exam': {                                  // nazariy imtihon: javoblar serverda tekshiriladi
        { const r = gate('dmv', 'Guvohnoma markazidan uzoqsiz.'); if (r) return no(r); }
        if (!p.passport) return no('Avval pasport oling.'); if (p.license) return no('Guvohnoma allaqachon bor.');
        if (p.cash < PAY.exam) return no('Imtihon to‘lovi 30 000 so‘m (naqd).');
        const ans = Array.isArray(m.v) ? m.v : [], good = EXAM.reduce((n, q, i) => n + (ans[i] === q.a ? 1 : 0), 0);
        p.cash -= PAY.exam; log('Imtihon to‘lovi', -PAY.exam);
        if (good >= 6) { p.license = true; log('Guvohnoma olindi', 0); no('Imtihon topshirildi (' + good + '/' + EXAM.length + '). Guvohnoma olindi!'); }
        else no('Imtihondan o‘ta olmadingiz (' + good + '/' + EXAM.length + '). Kamida 6 ta to‘g‘ri javob kerak.');
        break; }
      case 'mbuy': {                                  // aksiya/kripto sotib olish: bank hisobidan, komissiya 0.5%
        if (!p.passport) return no('Savdo uchun pasport kerak.');
        const [sy, a0] = String(m.v).split(':'), i = ASSETS.findIndex(a => a.s === sy), amt = Math.floor(Number(a0)); if (i < 0 || !(amt >= 1000)) return;
        if (p.bank < amt) return no('Bank hisobida mablag‘ yetarli emas.');
        const pos = p.port[sy] || (p.port[sy] = { q: 0, cost: 0 });
        p.bank -= amt; pos.q += amt * (1 - FEE) / ASSETS[i].p; pos.cost += amt; log(sy + ' sotib olindi', -amt); break; }
      case 'msell': {
        const [sy, f0] = String(m.v).split(':'), i = ASSETS.findIndex(a => a.s === sy), pos = p.port[sy], fr = Math.min(1, Number(f0)); if (i < 0 || !pos || !(fr > 0)) return;
        const q = pos.q * fr, get = Math.floor(q * ASSETS[i].p * (1 - FEE)); pos.q -= q; pos.cost *= 1 - fr; p.bank += get;
        if (pos.q < 1e-9) delete p.port[sy]; log(sy + ' sotildi', get); break; }
      case 'pred': {                                  // fond tahlilchisi: narx 20 soniyada oshadimi yoki tushadimi
        if (!p.job || p.job.k !== 'trader' || p.pred) return;
        const [sy, dir] = String(m.v).split(':'), i = ASSETS.findIndex(a => a.s === sy); if (i < 0 || (dir !== 'up' && dir !== 'down')) return;
        p.pred = { i, dir, p0: ASSETS[i].p, t: now + PRED_MS }; break; }
      case 'tx': {                                    // taksi: yo'lovchini olish / tushirish (mashina taksi, to'xtagan, nuqtada)
        const j = p.job, c = p.car != null ? FLEET[p.car] : null;
        if (!j || j.k !== 'taxi' || !c || c.t !== 'taxi' || c.drv !== s.id) return no('Taksida bo‘lishingiz kerak.');
        if (Math.abs(c.v) > 3) return no('Avval to‘xtang.');
        const tg = jobTarget(j); if (Math.hypot(c.x - tg[0], c.z - tg[1]) > 8) return no('Manzildan uzoqsiz.');
        if (j.st === 0) { j.st = 1; j.b = (j.a + 1 + Math.floor(Math.random() * (TAXI_PTS.length - 1))) % TAXI_PTS.length; j.t0 = now; j.d0 = c.dmg; no('Yo‘lovchi o‘tirdi. Manzilga eltib qo‘ying.'); break; }
        const A = TAXI_PTS[j.a], B = TAXI_PTS[j.b], dist = Math.hypot(A[0] - B[0], A[1] - B[1]), fast = (now - j.t0) / 1000 < dist / 9 + 15;
        const fare = Math.max(5000, Math.round(15000 + dist * 60 + (fast ? 0.3 * dist * 60 : 0) - 400 * Math.max(0, c.dmg - j.d0)));   // sifatga qarab: tezlik bonusi, shikast jarimasi
        p.cash += fare; j.n++; log('Taksi: yo‘lovchi', fare); no('Yo‘lovchi tushdi: +' + fare + ' so‘m');
        j.st = 0; j.a = (j.b + 1 + Math.floor(Math.random() * (TAXI_PTS.length - 1))) % TAXI_PTS.length; j.b = null; break; }
      case 'xfer': {                                  // o'yinchilararo o'tkazma: bank -> bank, hammasi serverda tekshiriladi
        { const r = gate('atm', 'Bankomatdan uzoqsiz.'); if (r) return no(r); } if (!p.passport) return no('Avval pasport oling.');
        const to = String((m.v && m.v.to) || '').trim().toUpperCase(), n = Math.floor(Number(String((m.v && m.v.amt) || '').replace(/[\s,]/g, '')));
        const q = Object.values(db.players).find(x => x.id === to); if (!q) return no('Bunday ID topilmadi.'); if (q === p) return no('O‘zingizga o‘tkazib bo‘lmaydi.');
        if (!(n >= 1000) || n > p.bank) return no('Summa noto‘g‘ri (kamida 1 000) yoki bank hisobida yetarli emas.');
        p.bank -= n; q.bank += n; log('O‘tkazma → ' + q.name, -n); q.hist = q.hist || []; q.hist.push([now, 'O‘tkazma ← ' + p.name, n]); if (q.hist.length > 30) q.hist.shift();
        const t = [...live.values()].find(x => x.p === q); if (t) { t.sock.emit('toast', p.name + ' sizga ' + n + ' so‘m o‘tkazdi.'); t.sock.emit('eco', eco(q)); t.sock.emit('needs', pub(q)); }
        no('O‘tkazma bajarildi: ' + q.name + ', ' + n + ' so‘m.'); break; }
      case 'loan': {
        { const r = gate('atm', 'Bankomatdan uzoqsiz.'); if (r) return no(r); } if (!p.passport) return no('Avval pasport oling.');
        if (p.loan > 0) return no('Avval mavjud qarzni to‘lang.'); const n = Math.min(LOAN_MAX, Math.floor(Number(m.v))); if (!(n >= 10000)) return;
        p.loan = n; p.loanT = now; p.bank += n; log('Kredit olindi', n); no('Kredit berildi: ' + n + ' so‘m (kuniga ' + LOAN_RATE * 100 + '% foiz).'); break; }
      case 'repay': {
        { const r = gate('atm', 'Bankomatdan uzoqsiz.'); if (r) return no(r); } if (!(p.loan > 0)) return;
        const n = m.v === 'all' ? Math.min(p.bank, Math.ceil(p.loan)) : Math.floor(Number(m.v)); if (!(n > 0) || n > p.bank) return no('Bank hisobida mablag‘ yetarli emas.');
        const pay = Math.min(n, Math.ceil(p.loan)); p.bank -= pay; p.loan -= pay; if (p.loan < 100) { p.loan = 0; p.loanT = null; } log('Kredit to‘landi', -pay); break; }
      case 'cookstart': {                             // kafe: buyurtma (4 ta ingredient tartibi)
        { const r = gate('cafe', 'Kafedan uzoqsiz.'); if (r) return no(r); } if (!p.job || p.job.k !== 'cook') return no('Avval ish byurosidan oshpaz ishiga kiring.');
        if (p.order) return; const pool = ING.slice(), rec = []; for (let i = 0; i < 4; i++) rec.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
        p.order = { rec, t0: now }; break; }
      case 'cook': {                                  // to'lov sifatga qarab: to'g'ri joylashgan ingredientlar + tezlik bonusi
        { const r = gate('cafe', 'Kafedan uzoqsiz.'); if (r) return no(r); } const o = p.order; if (!o || !p.job || p.job.k !== 'cook') return;
        const seq = Array.isArray(m.v) ? m.v : [], good = o.rec.reduce((n, x, i) => n + (seq[i] === x ? 1 : 0), 0), sec = (now - o.t0) / 1000; p.order = null;
        if (sec > 45) { no('Buyurtma kechikdi.'); break; }
        const pay = good * 4000 + (good === 4 && sec < 14 ? 4000 : 0); p.cash += pay; p.job.n++; log('Kafe buyurtmasi (' + good + '/4)', pay);
        no(good === 4 ? 'Buyurtma to‘g‘ri tayyorlandi: +' + pay + ' so‘m' : 'Buyurtma qisman to‘g‘ri (' + good + '/4): +' + pay + ' so‘m'); break; }
      case 'buyhome': {
        { const r = gate('agency', 'Agentlikdan uzoqsiz.'); if (r) return no(r); } if (!p.passport) return no('Avval pasport oling.');
        const h = HOUSES[Math.floor(Number(m.v))]; if (!h) return; if (db.houses[h.id]) return no('Bu kvartira allaqachon sotilgan.'); if (p.loan > 0) return no('Qarzingiz borligida kvartira sotib olib bo‘lmaydi.');
        if (p.cash + p.bank < h.p) return no('Pul yetarli emas (naqd + bank).');
        const fromCash = Math.min(p.cash, h.p); p.cash -= fromCash; p.bank -= h.p - fromCash;
        db.houses[h.id] = p.token; log('Kvartira: ' + h.n, -h.p); no('Tabriklaymiz! ' + h.n + ' endi sizniki.'); break; }
      case 'henter': {                                // faqat egasi, eshik oldidan
        const h = HOUSES[Math.floor(Number(m.v))]; if (!h || db.houses[h.id] !== p.token || p.in != null || !at(h.x, h.z, 6)) return;
        p.in = h.id; p.x = h.id * 40; p.z = 1004; s.emit('home', { id: h.id, ox: h.id * 40, oz: 1000, x: p.x, z: p.z }); break; }
      case 'hexit': {
        if (p.in == null || Math.hypot(p.x - p.in * 40, p.z - 1004.9) > 3.5) return;
        const h = HOUSES[p.in]; p.in = null; p.x = h.x; p.z = h.z - 1.6; s.emit('home', { id: null, x: p.x, z: p.z }); break; }
      case 'hsleep':
        if (p.in == null || Math.hypot(p.x - (p.in * 40 - 3.5), p.z - 997) > 3.5) return;
        if (p.energy > 90) return no('Uyqu kelmayapti.');
        p.energy = 100; p.hp = Math.min(100, p.hp + 10); s.emit('slept'); no('Yaxshi uxladingiz.'); break;
      case 'fput': case 'ftake': {                    // muzlatkich: inventar <-> muzlatkich
        if (p.in == null || Math.hypot(p.x - (p.in * 40 + 3.8), p.z - 995.8) > 3.5) return;
        const [a, b] = m.a === 'fput' ? [p.inv, p.fridge] : [p.fridge, p.inv]; if (!ITEMS[m.v] || !(a[m.v] > 0)) return;
        if (--a[m.v] <= 0) delete a[m.v]; b[m.v] = (b[m.v] || 0) + 1; break; }
      default: return;
    }
    dirty = true; s.emit('eco', eco(p)); s.emit('needs', pub(p));
  });
  s.on('enter', id => {
    const e = live.get(s.id), c = FLEET[id]; if (!e || !c || e.p.car != null || c.drv) return;
    if (!e.p.license) { s.emit('toast', 'Mashina haydash uchun haydovchilik guvohnomasi kerak (guvohnoma markazida imtihon topshiring).'); return; }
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

// Bozor: har MKT_MS da narxlar o'zgaradi (tasodifiy yurish + yangilik ta'siri), hamma o'yinchiga yuboriladi.
function resolvePreds() {
  const now = Date.now();
  for (const e of live.values()) {
    const p = e.p, q = p.pred; if (!q || now < q.t) continue; p.pred = null;
    const up = ASSETS[q.i].p > q.p0, dn = ASSETS[q.i].p < q.p0, j = p.job; if (!j || j.k !== 'trader') continue;
    if ((q.dir === 'up' && up) || (q.dir === 'down' && dn)) {
      const pay = PAY.pred + Math.min(5, j.streak || 0) * 5000; p.cash += pay; j.n++; j.streak = (j.streak || 0) + 1;
      p.hist.push([now, 'Bashorat to‘g‘ri', pay]); if (p.hist.length > 30) p.hist.shift(); e.sock.emit('toast', 'Bashorat to‘g‘ri: +' + pay + ' so‘m');
    } else { j.streak = 0; e.sock.emit('toast', up || dn ? 'Bashorat noto‘g‘ri.' : 'Narx o‘zgarmadi.'); }
    dirty = true; e.sock.emit('eco', eco(p)); e.sock.emit('needs', pub(p));
  }
}
setInterval(() => {
  mkt.t++;
  if (mkt.t % NEWS_EVERY === 0) {
    const i = Math.floor(Math.random() * ASSETS.length), up = Math.random() < 0.5, a = ASSETS[i], T = NEWS[up ? 'up' : 'down'];
    mkt.drift[i] += (up ? 1 : -1) * (0.006 + Math.random() * 0.01);
    mkt.news.unshift({ t: Date.now(), s: a.s, up, txt: a.n + ' ' + T[Math.floor(Math.random() * T.length)] }); if (mkt.news.length > 6) mkt.news.pop();
  }
  ASSETS.forEach((a, i) => {
    a.p = Math.max(1, a.p * (1 + (Math.random() - 0.5) * 2 * a.v + mkt.drift[i])); mkt.drift[i] *= 0.85;
    const h = mkt.hist[i]; h.push(Math.round(a.p * 100) / 100); if (h.length > 48) h.shift();
  });
  const pub = mktPub(); for (const e of live.values()) e.sock.emit('mkt', pub);
  resolvePreds();
}, MKT_MS);

const bye = () => { save(); process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
server.listen(PORT, () => console.log(`YANGI OLAM serveri ishga tushdi: http://localhost:${PORT}  (maks. ${MAX_PLAYERS} o'yinchi)`));
