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
  ['sport', '#1d1d22', -44, -5.3, -1.5708], ['sedan', '#4b8f4a', 5.3, 30, 0], ['taxi', '#e0b03a', -5.3, -30, 3.1416], ['sport', '#8a5a3a', 5.3, -46, 0], ['sedan', '#7a7a70', 156.5, -146, 0]]
  .map(([t, c, x, z, ry], id) => ({ id, t, c, x, z, ry, v: 0, fuel: 100, dmg: 0, drv: null, mis: id === 8 }));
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
const PLACES = [{ k: 'passport', x: 26, z: 9.6, t: 'PASPORT', o: [9, 17] }, { k: 'atm', x: 34, z: 9.6, t: 'BANKOMAT' }, { k: 'jobs', x: 56, z: 9.6, t: 'ISH BYUROSI', o: [8, 20] }, { k: 'shop', x: 9.6, z: 40, t: 'DO‘KON', o: [7, 23] }, { k: 'hotel', x: 9.6, z: 56, t: 'MEHMONXONA' }, { k: 'agency', x: -30, z: 9.6, t: 'KO‘CHMAS MULK', o: [9, 18] }, { k: 'dmv', x: 9.6, z: 24, t: 'GUVOHNOMA', o: [9, 17] }, { k: 'cafe', x: 44, z: 9.6, t: 'KAFE', o: [7, 21] }, { k: 'prison', x: 151.5, z: -151.5, t: 'QAMOQXONA' }, { k: 'guns', x: -12, z: 9.6, t: 'QUROL DO‘KONI', o: [10, 20] }, { k: 'hospital', x: -120, z: 9.6, t: 'KASALXONA' }];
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
// ---- 4-bosqich: qidiruv, politsiya, qamoq, missiyalar (hammasi serverda; test uchun env bilan tezlashtirish mumkin)
const POL_MS = +process.env.POL_MS || 100, POL_K = +process.env.POL_K || 1, JAIL_K = +process.env.JAIL_K || 1, ESC_MS = +process.env.ESC_MS || 20000, MIS_K = +process.env.MIS_K || 1;
const GATE = { x: 151.5, z: -151.5 }, GARAGE = { x: -160, z: 150 }, POL = [];
let polId = 1;
const MISSIONS = [
  { id: 1, ch: 1, n: 'Qaytish', diff: 'Oson', time: 150, reward: 100000, impl: true, story: 'Temur besh yillik qamoqdan chiqadi. Bek uni kutib oladi. Eski avtomobilda shaharga qaytish, politsiya ta’qibidan qochish va yashirin garajga yetib borish kerak.', tasks: 'Eski avtomobilga o‘ting → politsiyadan qochib, GPS dagi yashirin garajga yeting.' },
  { id: 2, ch: 1, n: 'Tungi ov', diff: 'O‘rta', time: 240, reward: 150000, story: 'Bek bilan boylarning avtomobillarini o‘g‘irlash, qulf buzish va mashinani qora bozor ustaxonasiga yetkazish.' },
  { id: 3, ch: 1, n: 'Temir tulporlar poygasi', diff: 'O‘rta', time: 240, reward: 180000, story: 'Yerosti ko‘cha poygasida Raufning poygachisini yengish.' },
  { id: 4, ch: 1, n: 'Yuk mashinasi', diff: 'Qiyin', time: 300, reward: 250000, story: 'Raufning qurol-yarog‘ karvoniga hujum qilish va yuk mashinasini bazaga yetkazish.' },
  { id: 5, ch: 2, n: 'Portdagi olov', diff: 'Qiyin', time: 300, reward: 300000, story: 'Rauf garajga o‘t qo‘yadi. Temur chiqib ketadi va Raufning portdagi omboriga zarba beradi.' },
  { id: 6, ch: 2, n: 'Qora bozor', diff: 'Qiyin', time: 300, reward: 350000, story: 'Qurol sotib olish chog‘ida Bo‘rilar to‘dasi hujum qiladi.' },
  { id: 7, ch: 2, n: 'Tumanlar jangi', diff: 'Juda qiyin', time: 600, reward: 500000, story: 'Shaharning beshta hududini egallash.' },
  { id: 8, ch: 2, n: 'Qasos lazzati', diff: 'Juda qiyin', time: 420, reward: 600000, story: 'Raufning villasiga tungi hujum.' },
  { id: 9, ch: 3, n: 'Oltin konvoy', diff: 'Juda qiyin', time: 420, reward: 800000, story: 'Zirhli inkassator mashinasini o‘g‘irlash.' },
  { id: 10, ch: 3, n: 'Siyosat o‘yini', diff: 'Qiyin', time: 420, reward: 700000, story: 'Hokim va politsiya boshlig‘ining sirlarini aniqlash.' },
  { id: 11, ch: 3, n: 'Markaziy bank', diff: 'Juda qiyin', time: 600, reward: 1500000, story: 'Katta bank o‘g‘irligi: xaker, portlatuvchi, haydovchi, jangchi.' },
  { id: 12, ch: 4, n: 'Ichki dushman', diff: 'Juda qiyin', time: 420, reward: 1000000, story: 'Bek xiyonat qiladi. Kechirish yoki jazolash tanlovi.' },
  { id: 13, ch: 4, n: 'Qamal', diff: 'Juda qiyin', time: 600, reward: 1200000, story: 'Federal kuchlar Temurning qo‘rg‘onini o‘rab oladi.' },
  { id: 14, ch: 4, n: 'Oxirgi poyga', diff: 'Juda qiyin', time: 480, reward: 1500000, story: 'Portdagi kemaga yetib borish: qiyin avtomobil quvg‘ini.' },
  { id: 15, ch: 4, n: 'Yangi tong', diff: 'Juda qiyin', time: 600, reward: 2000000, story: 'Portda hokim va federal qo‘mondon bilan yakuniy to‘qnashuv.' }];
const missionView = cu => { const M = MISSIONS.find(m => m.id === cu.id); return cu.stage === 0 ? { id: cu.id, n: M.n, stage: 0, txt: 'Eski avtomobilga o‘ting', d: [FLEET[8].x, FLEET[8].z], left: 0 } : { id: cu.id, n: M.n, stage: 1, txt: 'Politsiyadan qochib garajga yeting', d: [GARAGE.x, GARAGE.z], left: Math.max(0, Math.round(M.time * MIS_K - (Date.now() - cu.t1) / 1000)) }; };
// ---- 4-bosqich (b): qurollar, jang, jarohat, kasalxona (hamma hisob-kitob serverda)
const AMB_AUTO = +process.env.AMB_AUTO || 45000, HOSP_K = +process.env.HOSP_K || 1, HOSP_FEE = 20000, HEAL_FEE = 10000, HOSP = { x: -120, z: 9.6 }, AMB = [];
const WEAP = { fist: { n: 'Musht', dmg: 6, rng: 1.8, cd: 500, mag: 0 }, pistol: { n: 'Pistolet', dmg: 18, rng: 60, cd: 350, mag: 12, price: 150000, ammo: 20000 }, smg: { n: 'Avtomat', dmg: 11, rng: 50, cd: 110, mag: 30, price: 600000, ammo: 30000 } };
// Shahar binolari mijoz bilan bir xil (seed 1337) qurilgan: o'q devordan o'tmasligi serverda tekshiriladi.
const BLD = (() => { let sd = 1337; const r = () => (sd = sd * 16807 % 2147483647) / 2147483647, out = [];
  for (let bx = -3; bx < 3; bx++) for (let bz = -3; bz < 3; bz++) { if (bx === 0 && bz === 0) continue; const cx = (bx + 0.5) * 80, cz = (bz + 0.5) * 80;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { if (r() < 0.1) continue; const w = 22 + r() * 5, d = 22 + r() * 5, h = 10 + r() * 22 + Math.max(0, 1 - Math.hypot(cx, cz) / 260) * r() * 45; r(); const x = cx + sx * 15, z = cz + sz * 15; out.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, h }); } }
  return out; })();
const rayBox = (O, D, b) => { let t0 = 0, t1 = 1e9; for (const [o, d, lo, hi] of [[O[0], D[0], b.x0, b.x1], [O[1], D[1], 0, b.h], [O[2], D[2], b.z0, b.z1]]) { if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return 1e9; } else { let a = (lo - o) / d, c = (hi - o) / d; if (a > c) { const x = a; a = c; c = x; } t0 = Math.max(t0, a); t1 = Math.min(t1, c); if (t0 > t1) return 1e9; } } return t0; };
const payAny = (p, n) => { if (p.cash + p.bank < n) return false; const c = Math.min(p.cash, n); p.cash -= c; p.bank -= n - c; return true; };
const HOUSES = [{ id: 0, n: 'Studiya', p: 400000, x: -42, z: 10.6 }, { id: 1, n: '1 xonali kvartira', p: 900000, x: -56, z: 10.6 }, { id: 2, n: '2 xonali kvartira', p: 2000000, x: -70, z: 10.6 }];
const eco = p => (accrue(p), { cash: p.cash, bank: p.bank, weap: p.weap, eq: p.eq || 'fist', jail: p.jail ? Math.max(0, Math.ceil((p.jail.until - Date.now()) / 1000)) : 0, mis: { done: p.mis.done, cur: p.mis.cur ? missionView(p.mis.cur) : null }, id: p.id, loan: Math.round(p.loan || 0), loanMax: LOAN_MAX, passport: !!p.passport, license: !!p.license, inv: p.inv, energy: Math.round(p.energy), fridge: p.fridge, port: p.port, houses: HOUSES.map(h => ({ id: h.id, n: h.n, p: h.p, x: h.x, z: h.z, own: db.houses[h.id] === p.token, sold: !!db.houses[h.id] })), hist: p.hist.slice(-8), job: p.job ? { k: p.job.k, n: p.job.n, d: jobTarget(p.job), s: p.job.streak || 0, st: p.job.st || 0, pr: p.pred ? { s: ASSETS[p.pred.i].s, dir: p.pred.dir, t: p.pred.t } : null, or: p.order ? p.order.rec : null } : null });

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
const pub = p => ({ id: p.id, name: p.name, x: p.x, z: p.z, ry: p.ry, hp: Math.round(p.hp), hunger: Math.round(p.hunger), thirst: Math.round(p.thirst), energy: Math.round(p.energy), wanted: p.wanted || 0, down: p.down ? 1 : 0, eq: p.eq || 'fist', mag: p.weap && p.weap[p.eq] ? p.weap[p.eq].mag : 0, res: p.weap && p.weap[p.eq] ? p.weap[p.eq].res : 0, cash: p.cash, bank: p.bank });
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
    p.passport = !!p.passport; p.license = !!p.license; p.inv = p.inv || {}; p.hist = p.hist || []; if (typeof p.energy !== 'number') p.energy = 100; p.job = null; p.pred = null; p.order = null; p.wanted = 0; p.mis = p.mis || { done: [], cur: null }; p.mis.cur = null; p.weap = p.weap || {}; if (p.eq !== 'fist' && !p.weap[p.eq]) p.eq = 'fist'; p.prot = 0; p.rl = 0; p.fridge = p.fridge || {}; p.port = p.port || {};
    if (p.jail && Date.now() < p.jail.until) { p.in = 100; p.x = 4000; p.z = 1004; }
    else if (p.hosp && Date.now() < p.hosp.until) { p.in = 101; p.x = 4040; p.z = 1004; }
    else { if (p.in != null && HOUSES[p.in]) { p.x = HOUSES[p.in].x; p.z = HOUSES[p.in].z - 1.6; } else if (p.in === 100) { p.x = GATE.x; p.z = GATE.z + 2; } else if (p.in === 101 || p.down) { p.x = HOSP.x; p.z = HOSP.z + 2; p.hp = Math.max(p.hp, 40); } p.in = null; p.jail = null; p.down = null; p.hosp = null; }   // uyda chiqib ketgan bo'lsa — eshik oldiga
    live.set(s.id, { p, sock: s, lm: Date.now(), la: 0 });
    s.emit('welcome', { id: s.id, me: pub(p), t: gameMin(), eco: eco(p), weapons: WEAP, missions: MISSIONS, ing: ING, mkt: mktPub(), exam: EXAM.map(({ q, o }) => ({ q, o })), places: PLACES, items: ITEMS, litPos: LIT, lit: litState(), cars: FLEET.map(c => ({ id: c.id, t: c.t, c: c.c, x: c.x, z: c.z, ry: c.ry, v: c.v, fuel: Math.round(c.fuel), dmg: Math.round(c.dmg), drv: !!c.drv })), players: [...live].filter(([i]) => i !== s.id).map(([i, e]) => info(i, e.p)) });
    if (p.in === 100) s.emit('home', { id: 100, ox: 4000, oz: 1000, x: p.x, z: p.z, kind: 'prison' }); else if (p.in === 101) s.emit('home', { id: 101, ox: 4040, oz: 1000, x: p.x, z: p.z, kind: 'hospital' });   // qamoqda qolgan bo'lsa
    s.broadcast.emit('joined', info(s.id, p));
  });

  // Client yuborgan harakat serverda tekshiriladi: chegara va tezlik. Noqonuniy bo'lsa — orqaga qaytariladi.
  s.on('move', m => {
    const e = live.get(s.id); if (!e || e.p.down || e.p.car != null || !Array.isArray(m) || m.length < 6) return;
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
    const e = live.get(s.id); if (!e || e.p.down) return;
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
    const now = Date.now(); if (now - (e.le || 0) < 80) return; e.le = now; if (e.p.down && m.a !== 'amb') return;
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
      case 'rob': {                                   // do'kon o'g'irlash: pul + 2 yulduzli qidiruv (3 daqiqada bir marta)
        if (!atp('shop')) return no('Do‘kondan uzoqsiz.'); if (now - (e.lr || 0) < 180000) return no('Kassada hozir pul qolmagan.');
        e.lr = now; const got = 15000 + Math.floor(Math.random() * 15000); p.cash += got; log('O‘g‘irlik', got); addWanted(e, 2); no('Siz do‘konni o‘g‘irladingiz: +' + got + ' so‘m. Politsiya yo‘lda!'); break; }
      case 'mstart': {                                // missiyani boshlash (qamoqxona darvozasida)
        const M = MISSIONS.find(x => x.id === Math.floor(Number(m.v))); if (!M || !M.impl) return no('Bu missiya hali tayyor emas.'); if (p.mis.done.includes(M.id)) return no('Bu missiya allaqachon bajarilgan.');
        if (!at(GATE.x, GATE.z, 9) || p.in != null) return no('Missiya boshlanish nuqtasidan uzoqsiz.'); if (p.jail || p.wanted > 0 || p.mis.cur) return no('Hozir boshlab bo‘lmaydi.');
        p.mis.cur = { id: M.id, stage: 0 }; no('Missiya boshlandi: ' + M.n); break; }
      case 'pact': {                                  // qamoq faoliyatlari: jazo muddatini qisqartiradi
        if (!p.jail) return; const D = { gym: 8000, read: 6000, clean: 10000 }[m.v]; if (!D) return;
        e.pa = e.pa || {}; if (now - (e.pa[m.v] || 0) < 10000) return no('Biroz kuting.');
        e.pa[m.v] = now; p.jail.until = Math.max(now, p.jail.until - D); no('Jazo muddati ' + D / 1000 + ' soniyaga qisqardi.'); break; }
      case 'wbuy': case 'abuy': {                     // qurol va o'q: pasport, ish vaqti, to'lov (avval naqd, keyin bank)
        { const r = gate('guns', 'Qurol do‘konidan uzoqsiz.'); if (r) return no(r); } if (!p.passport) return no('Avval pasport oling.');
        const W = WEAP[m.v]; if (!W || !W.price) return; p.weap = p.weap || {};
        if (m.a === 'wbuy') { if (p.weap[m.v]) return no('Bu qurol sizda bor.'); if (!payAny(p, W.price)) return no('Pul yetarli emas (naqd + bank).'); p.weap[m.v] = { mag: W.mag, res: W.mag * 2 }; p.eq = m.v; log(W.n + ' sotib olindi', -W.price); }
        else { if (!p.weap[m.v]) return no('Avval qurolni sotib oling.'); if (!payAny(p, W.ammo)) return no('Pul yetarli emas (naqd + bank).'); p.weap[m.v].res += W.mag * 2; log(W.n + ' uchun o‘q', -W.ammo); }
        break; }
      case 'equip': { const w = String(m.v); if (w !== 'fist' && !(p.weap && p.weap[w])) return; p.eq = w; break; }
      case 'reload': {
        const w = p.eq, st = p.weap && p.weap[w], W = WEAP[w]; if (!st || st.mag >= W.mag || st.res <= 0 || now < (p.rl || 0)) return; p.rl = now + 1600;
        setTimeout(() => { const take = Math.min(W.mag - st.mag, st.res); st.mag += take; st.res -= take; p.rl = 0; dirty = true; if (live.get(s.id)) { s.emit('eco', eco(p)); push(e); } }, 1600); break; }
      case 'amb': if (!p.down || p.down.call) return; p.down.call = true; no('Tez yordam chaqirildi.'); break;
      case 'revive': {                                // do'st yiqilgan o'yinchini qutqaradi (3 m ichida, 15 soniyada bir marta)
        const t = live.get(String(m.v)); if (!t || t === e || !t.p.down || p.down) return;
        if (Math.hypot(t.p.x - p.x, t.p.z - p.z) > 3) return no('Juda uzoqsiz.'); if (now - (e.lv || 0) < 15000) return no('Biroz kuting.'); e.lv = now;
        const q = t.p; if (q.down.u) { const i = AMB.indexOf(q.down.u); if (i >= 0) AMB.splice(i, 1); } q.down = null; q.hp = 30; q.prot = now + 6000; dirty = true;
        t.sock.emit('toast', p.name + ' sizni qutqardi.'); t.sock.emit('eco', eco(q)); push(t); no('Siz ' + q.name + 'ni qutqardingiz.'); break; }
      case 'heal': {
        { const r = gate('hospital', 'Kasalxonadan uzoqsiz.'); if (r) return no(r); } if (p.hp >= 100) return no('Siz sog‘lomsiz.'); if (p.cash < HEAL_FEE) return no('Davolanish 10 000 so‘m (naqd).');
        p.cash -= HEAL_FEE; p.hp = 100; log('Davolanish', -HEAL_FEE); no('Davolandingiz.'); break; }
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
        if (p.in >= 100) return no('Eshik qulflangan: jazo yoki davolanish tugamagan.');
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
  s.on('shoot', m => {                            // otish/zarba: yo'nalish mijozdan, qolgani (o'q, tezlik, to'siq, zarar) serverda
    const e = live.get(s.id); if (!e || !m) return; const p = e.p, now = Date.now(); if (p.down || p.in != null || p.car != null || p.jail) return;
    const wid = p.eq || 'fist', W = WEAP[wid]; if (!W || now < (e.nx || 0)) return;
    if (wid !== 'fist') { const st = p.weap[wid]; if (!st || st.mag <= 0 || now < (p.rl || 0)) return; st.mag--; }
    e.nx = now + W.cd; const yaw = +m.yaw, pit = Math.max(-0.7, Math.min(0.7, +m.pitch)); if (!Number.isFinite(yaw) || !Number.isFinite(pit)) return;
    const D = [Math.sin(yaw) * Math.cos(pit), -Math.sin(pit), Math.cos(yaw) * Math.cos(pit)], O = [p.x, (p.y || 0) + (p.cr ? 1.1 : 1.5), p.z], r = castRay(p, O, D, W.rng);
    if (r.who) hurt(e, r.who, Math.round(W.dmg * (r.head && wid !== 'fist' ? 2.2 : 1)));
    if (wid !== 'fist') { const end = [O[0] + D[0] * r.t, O[1] + D[1] * r.t, O[2] + D[2] * r.t]; for (const o of live.values()) if (Math.hypot(o.p.x - p.x, o.p.z - p.z) < 220) o.sock.emit('shot', { f: O, t: end, w: wid }); }
    dirty = true; push(e);
  });
  s.on('enter', id => {
    const e = live.get(s.id), c = FLEET[id]; if (!e || !c || e.p.down || e.p.car != null || c.drv) return;
    if (!e.p.license && !(c.mis && e.p.mis.cur && e.p.mis.cur.id === 1)) { s.emit('toast', 'Mashina haydash uchun haydovchilik guvohnomasi kerak (guvohnoma markazida imtihon topshiring).'); return; }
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

  s.on('disconnect', () => { const e = live.get(s.id); if (e && e.p.car != null) leave(e); if (e && e.p.down && e.p.down.u) { const i = AMB.indexOf(e.p.down.u); if (i >= 0) AMB.splice(i, 1); } if (!live.delete(s.id)) return; io.emit('left', s.id); dirty = true; save(); });
});

// Dunyo holati: 20 Hz, faqat 260 m ichidagi o'yinchilar yuboriladi.
setInterval(() => {
  for (const [id, e] of live) {
    const out = [];
    for (const [oid, o] of live) if (oid !== id && Math.hypot(o.p.x - e.p.x, o.p.z - e.p.z) < 260) out.push([oid, o.p.x, o.p.y, o.p.z, o.p.ry, o.p.sp, o.p.cr, o.p.down ? 1 : 0]);
    e.sock.volatile.emit('state', { n: live.size, p: out, c: FLEET.filter(c => Math.hypot(c.x - e.p.x, c.z - e.p.z) < 260).map(cpub), po: POL.filter(u => Math.hypot(u.x - e.p.x, u.z - e.p.z) < 260).map(u => [u.id, +u.x.toFixed(1), +u.z.toFixed(1), +u.ry.toFixed(2), Math.round(u.v)]), am: AMB.filter(u => Math.hypot(u.x - e.p.x, u.z - e.p.z) < 260).map(u => [u.id, +u.x.toFixed(1), +u.z.toFixed(1), +u.ry.toFixed(2), Math.round(u.v)]) });
  }
}, 1000 / TICK);

// Ochlik va chanqoqlik (har 10 soniyada). 1-bosqichda HP 1 dan pastga tushmaydi.
setInterval(() => {
  for (const e of live.values()) {
    const p = e.p;
    p.hunger = Math.max(0, p.hunger - 0.5); p.thirst = Math.max(0, p.thirst - 0.7); p.energy = Math.max(0, p.energy - 0.35);
    if (p.hunger <= 0 || p.thirst <= 0 || p.energy <= 0) p.hp = Math.max(1, p.hp - 1);
    else if (p.hp < 100 && p.hunger > 30 && p.thirst > 30 && p.energy > 30 && !p.down) p.hp = Math.min(100, p.hp + 0.5);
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

// ---- Politsiya: yo'l tarmog'i bo'ylab ta'qib, oxirgi ko'rilgan joyni eslab qolish, qochish (masofa + vaqt), qo'lga olish -> qamoq
const snapR = (x, z) => { const a = Math.round(Math.max(-240, Math.min(240, x)) / 80) * 80, b = Math.round(Math.max(-240, Math.min(240, z)) / 80) * 80; return Math.abs(x - a) <= Math.abs(z - b) ? { x: a, z, v: 1 } : { x, z: b, v: 0 }; };
function route(sx, sz, tx, tz) {
  const S = snapR(sx, sz), T = snapR(tx, tz), mid = (a, b) => Math.max(-240, Math.min(240, Math.round((a + b) / 2 / 80) * 80)), r = [[sx, sz], [S.x, S.z]];
  if (S.v && T.v) { if (S.x !== T.x) { const zi = mid(S.z, T.z); r.push([S.x, zi], [T.x, zi]); } } else if (S.v) r.push([S.x, T.z]); else if (T.v) r.push([T.x, S.z]);
  else if (S.z !== T.z) { const xi = mid(S.x, T.x); r.push([xi, S.z], [xi, T.z]); }
  r.push([T.x, T.z], [tx, tz]); return r;
}
const push = e => e.sock.emit('needs', pub(e.p));
const dropUnits = p => { for (let i = POL.length - 1; i >= 0; i--) if (POL[i].p === p) POL.splice(i, 1); };
function addWanted(e, n) { const p = e.p; p.wanted = Math.min(5, Math.max(p.wanted || 0, n)); p.seen = Date.now(); p.lk = { x: p.x, z: p.z }; push(e); }
function missionEnd(e, ok, why) {
  const p = e.p, cu = p.mis.cur, M = MISSIONS.find(m => m.id === cu.id); p.mis.cur = null;
  if (ok) { if (!p.mis.done.includes(M.id)) { p.mis.done.push(M.id); p.cash += M.reward; p.hist.push([Date.now(), 'Missiya: ' + M.n, M.reward]); if (p.hist.length > 30) p.hist.shift(); } p.wanted = 0; dropUnits(p); }
  e.sock.emit('mres', { ok, id: M.id, n: M.n, reward: ok ? M.reward : 0, txt: ok ? 'Yashirin garajga yetib keldingiz. Bek: “Zo‘r ish, Temur! Politsiya izdan adashdi.”' : why });
  dirty = true; e.sock.emit('eco', eco(p)); push(e);
}
function arrest(e) {
  const p = e.p, ms = [60, 90, 150, 210, 300][Math.max(1, p.wanted || 1) - 1] * 1000 * JAIL_K;
  p.wanted = 0; dropUnits(p); if (p.car != null) leave(e); if (p.mis.cur) missionEnd(e, false, 'Politsiya sizni ushlab oldi.');
  p.jail = { until: Date.now() + ms }; p.in = 100; p.x = 4000; p.z = 1004; dirty = true;
  e.sock.emit('home', { id: 100, ox: 4000, oz: 1000, x: p.x, z: p.z, kind: 'prison' }); e.sock.emit('toast', 'Siz qo‘lga olindingiz! Jazo: ' + Math.round(ms / 1000) + ' soniya. Qamoq faoliyatlari jazoni qisqartiradi.');
  e.sock.emit('eco', eco(p)); push(e);
}
function release(e) {
  const p = e.p; p.jail = null; p.in = null; p.x = GATE.x; p.z = GATE.z + 2; dirty = true;
  e.sock.emit('home', { id: null, x: p.x, z: p.z }); e.sock.emit('toast', 'Jazo muddati tugadi. Siz ozodsiz.'); e.sock.emit('eco', eco(p));
}
// ---- jang: nishonni topish (to'siqlar bilan), zarar, yiqilish, tez yordam, kasalxona
function castRay(shooter, O, D, range) {
  let t = range, who = null, head = false;
  for (const o of live.values()) {
    const q = o.p; if (q === shooter || q.down || q.in != null || q.car != null) continue;
    const cx = q.x - O[0], cz = q.z - O[2], a = D[0] * D[0] + D[2] * D[2]; if (a < 1e-6) continue;
    const tc = (cx * D[0] + cz * D[2]) / a, px = cx - tc * D[0], pz = cz - tc * D[2], d2 = px * px + pz * pz, r2 = 0.45 * 0.45; if (d2 > r2) continue;
    const th = tc - Math.sqrt((r2 - d2) / a); if (th < 0 || th > t) continue;
    const y = O[1] + th * D[1], top = q.cr ? 1.3 : 1.8, gy = q.y || 0; if (y < gy || y > gy + top) continue;
    t = th; who = o; head = y - gy > top - 0.25;
  }
  let wt = 1e9; for (const b of BLD) { const tb = rayBox(O, D, b); if (tb < wt) wt = tb; } if (D[1] < -1e-6) wt = Math.min(wt, -O[1] / D[1]);
  return wt < t ? { t: Math.min(wt, range), who: null, head: false } : { t, who, head };
}
function hurt(e, o, dmg) {
  const p = o.p, now = Date.now(); if (p.prot > now || p.down) return;
  p.hp = Math.max(0, p.hp - dmg); o.sock.emit('hit', { d: dmg });
  e.dd = e.dd && now - e.dd.t < 30000 ? e.dd : { t: now, s: 0, w: 0 }; e.dd.s += dmg;
  if (e.dd.s >= 50 && !e.dd.w) { e.dd.w = 1; addWanted(e, 1); e.sock.emit('toast', 'Zo‘ravonlik uchun qidiruv e’lon qilindi.'); }      // 50 HP zarar -> 1 yulduz
  if (p.hp <= 0) { if (p.car != null) leave(o); p.down = { t0: now, call: false, u: null }; p.wanted = 0; dropUnits(p); addWanted(e, 3); e.sock.emit('toast', 'Siz ' + p.name + 'ni yiqitdingiz!'); o.sock.emit('toast', 'Siz yiqildingiz!'); }
  dirty = true; push(o);
}
function ambStep(e) {
  const p = e.p, d = p.down, now = Date.now(), dt = POL_MS / 1000;
  if (!d.u && (d.call || now - d.t0 > AMB_AUTO)) {
    d.call = true; const A = [-160, -80, 0, 80, 160], u = { id: polId++, x: 0, z: 0, ry: 0, v: 0, route: [], ri: 1, rt: 0 }; let k = 0;
    do { u.x = A[Math.floor(Math.random() * 5)]; u.z = A[Math.floor(Math.random() * 5)]; } while (Math.hypot(u.x - p.x, u.z - p.z) < 100 && ++k < 20);
    d.u = u; AMB.push(u); e.sock.emit('toast', 'Tez yordam yo‘lda.');
  }
  const u = d.u; if (!u) return;
  u.rt -= dt; if (u.rt <= 0) { u.rt = 1.5; u.route = route(u.x, u.z, p.x, p.z); u.ri = 1; }
  const w = u.route[u.ri] || [p.x, p.z], dx = w[0] - u.x, dz = w[1] - u.z, dd = Math.hypot(dx, dz), sp = 22 * POL_K, step = sp * dt; u.v = dd > 2 ? sp : 0;
  if (dd <= step) { u.x = w[0]; u.z = w[1]; u.ri++; } else { u.x += dx / dd * step; u.z += dz / dd * step; } if (dd > 0.5) u.ry = Math.atan2(dx, dz);
  if (Math.hypot(u.x - p.x, u.z - p.z) < 6) { const i = AMB.indexOf(u); if (i >= 0) AMB.splice(i, 1); d.u = null; hospital(e); }
}
function hospital(e) {
  const p = e.p, now = Date.now(), fee = Math.min(HOSP_FEE, p.cash + p.bank), c = Math.min(p.cash, fee); p.cash -= c; p.bank -= fee - c;
  if (fee) { p.hist.push([now, 'Kasalxona', -fee]); if (p.hist.length > 30) p.hist.shift(); }
  p.down = null; p.hp = 30; p.prot = now + 6000; p.hosp = { until: now + 10000 * HOSP_K }; p.in = 101; p.x = 4040; p.z = 1004; p.wanted = 0; dropUnits(p); dirty = true;
  e.sock.emit('home', { id: 101, ox: 4040, oz: 1000, x: p.x, z: p.z, kind: 'hospital' }); e.sock.emit('toast', 'Tez yordam sizni kasalxonaga olib keldi. To‘lov: ' + fee + ' so‘m.'); e.sock.emit('eco', eco(p)); push(e);
}
function releaseHosp(e) {
  const p = e.p; p.hosp = null; p.in = null; p.hp = 60; p.x = HOSP.x; p.z = HOSP.z + 2; dirty = true;
  e.sock.emit('home', { id: null, x: p.x, z: p.z }); e.sock.emit('toast', 'Davolanish tugadi. Sog‘ligingiz tiklandi.'); e.sock.emit('eco', eco(p)); push(e);
}
function policeTick() {
  const now = Date.now(), dt = POL_MS / 1000;
  for (const e of live.values()) {
    const p = e.p; if (p.hosp && now >= p.hosp.until) { releaseHosp(e); continue; } if (p.down) { ambStep(e); continue; } if (p.jail && now >= p.jail.until) { release(e); continue; }
    if (!(p.wanted > 0)) { if (POL.length) dropUnits(p); continue; }
    const mine = POL.filter(u => u.p === p), want = 1 + p.wanted, A = [-160, -80, 0, 80, 160];
    while (mine.length < want) { const u = { id: polId++, p, x: 0, z: 0, ry: 0, v: 0, route: [], ri: 1, rt: 0 }; let k = 0; do { u.x = A[Math.floor(Math.random() * 5)]; u.z = A[Math.floor(Math.random() * 5)]; } while (Math.hypot(u.x - p.x, u.z - p.z) < 100 && ++k < 20); POL.push(u); mine.push(u); }
    while (mine.length > want) POL.splice(POL.indexOf(mine.pop()), 1);
    let minD = 1e9; for (const u of mine) minD = Math.min(minD, Math.hypot(u.x - p.x, u.z - p.z));
    if (minD < 80) { p.seen = now; p.lk = { x: p.x, z: p.z }; }
    else if (now - (p.seen || now) > ESC_MS) { p.wanted--; p.seen = now; push(e); e.sock.emit('toast', p.wanted ? 'Qidiruv darajasi pasaydi.' : 'Siz politsiyadan qutuldingiz!'); if (!p.wanted) { dropUnits(p); continue; } }
    const tg = p.lk || { x: p.x, z: p.z }, sp = (13 + p.wanted * 2.2) * POL_K;
    for (const u of mine) {
      u.rt -= dt; if (u.rt <= 0) { u.rt = 1.5; u.route = route(u.x, u.z, tg.x, tg.z); u.ri = 1; }
      const w = u.route[u.ri] || [tg.x, tg.z], dx = w[0] - u.x, dz = w[1] - u.z, d = Math.hypot(dx, dz), step = sp * dt; u.v = d > 2 ? sp : 0;
      if (d <= step) { u.x = w[0]; u.z = w[1]; u.ri++; } else { u.x += dx / d * step; u.z += dz / d * step; }
      if (d > 0.5) u.ry = Math.atan2(dx, dz);
    }
    const c = p.car != null ? FLEET[p.car] : null, slow = !c || Math.abs(c.v) < 6, close = mine.some(u => Math.hypot(u.x - p.x, u.z - p.z) < (c ? 5 : 3));
    p.caught = close && slow ? (p.caught || 0) + dt : Math.max(0, (p.caught || 0) - dt * 2);
    if (p.caught >= 2.5) { p.caught = 0; arrest(e); }
  }
}
function missionTick() {
  const now = Date.now();
  for (const e of live.values()) {
    const p = e.p, cu = p.mis.cur; if (!cu) continue; const c = p.car != null ? FLEET[p.car] : null, M = MISSIONS[0];
    if (cu.stage === 0) { if (c && c.id === 8) { cu.stage = 1; cu.t1 = now; addWanted(e, 2); e.sock.emit('toast', 'Politsiya ta’qibi boshlandi! Garajga yeting.'); e.sock.emit('eco', eco(p)); } continue; }
    if (!c || c.id !== 8) { cu.out = cu.out || now; if (now - cu.out > 5000) { missionEnd(e, false, 'Mashinadan tushib qoldingiz.'); continue; } } else cu.out = 0;
    if (c && c.id === 8 && Math.hypot(c.x - GARAGE.x, c.z - GARAGE.z) <= 9 && Math.abs(c.v) < 6) missionEnd(e, true);
    else if (now - cu.t1 > M.time * 1000 * MIS_K) missionEnd(e, false, 'Vaqt tugadi.');
  }
}
setInterval(policeTick, POL_MS); setInterval(missionTick, 200);

const bye = () => { save(); process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
server.listen(PORT, () => console.log(`YANGI OLAM serveri ishga tushdi: http://localhost:${PORT}  (maks. ${MAX_PLAYERS} o'yinchi)`));
