'use strict';
// 遊戲規則、操作、特效、介面。單位：1 = 一格地磚。

const $ = id => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, powerPreference: 'high-performance' });
renderer.outputEncoding = THREE.sRGBEncoding; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.3;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const camera = new THREE.PerspectiveCamera(34, 1, 1, 80);
const ov = $('ov'), ctx = ov.getContext('2d');
let W = 1, H = 1, dpr = 1, quality = Math.min(devicePixelRatio || 1, 1.75), zoom = 1.12;
function resize() {
  W = innerWidth; H = innerHeight; dpr = Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(quality); renderer.setSize(W, H, false);
  ov.width = W * dpr; ov.height = H * dpr; camera.aspect = W / H; camera.fov = W < H ? 46 : 34; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
buildDungeon();

/* ================= 音效（全部即時合成） ================= */
let ac, master, noiseBuf, muted = false;
function audioOn() {
  if (ac) { ac.resume(); return; }
  try {
    ac = new (window.AudioContext || webkitAudioContext)(); master = ac.createGain(); master.gain.value = muted ? 0 : .5; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const f = ac.createBiquadFilter(), g = ac.createGain(), l = ac.createOscillator(), lg = ac.createGain();
    f.type = 'lowpass'; f.frequency.value = 170; g.gain.value = .13; l.frequency.value = .07; lg.gain.value = 70; l.connect(lg).connect(f.frequency); l.start();
    for (const q of [41.2, 41.6, 61.7, 82.9]) { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = q; o.connect(f); o.start(); }
    f.connect(g).connect(master);
  } catch (e) { ac = null; }
}
function noise(dur, freq, vol, type = 'lowpass', to = freq) {
  if (!ac || muted) return; const t = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = noiseBuf; s.playbackRate.value = rnd(.85, 1.15); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); s.connect(f).connect(g).connect(master); s.start(t, rnd(.5)); s.stop(t + dur);
}
function tone(f0, f1, dur, vol, type = 'sine', delay = 0) {
  if (!ac || muted) return; const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); o.connect(g).connect(master); o.start(t); o.stop(t + dur);
}
const sfxLast = {};
const SFX = {
  swing: () => noise(.18, 700, .3, 'bandpass', 2200), hit: () => { noise(.1, 1900, .5); tone(150, 50, .12, .5); }, crit: () => { noise(.2, 3200, .7); tone(190, 38, .24, .8); },
  bone: () => { for (let i = 0; i < 4; i++) tone(rnd(500, 1300), rnd(200, 400), .06, .13, 'triangle', i * .045); noise(.2, 1300, .4); }, boom: () => { noise(.6, 480, 1, 'lowpass', 60); tone(95, 26, .6, .95); },
  hurt: () => { tone(170, 85, .18, .35, 'sawtooth'); noise(.12, 700, .4); }, wood: () => { noise(.2, 1000, .6); tone(230, 85, .1, .3, 'triangle'); }, arrow: () => noise(.14, 2600, .22, 'bandpass', 900),
  drop: () => { tone(1250, 900, .18, .14, 'triangle'); tone(1900, 1500, .24, .09, 'triangle', .05); }, leg: () => [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, f, 1.3, .17, 'triangle', i * .09)),
  gulp: () => { tone(240, 480, .16, .3); tone(300, 620, .16, .3, 'sine', .14); }, level: () => [262, 330, 392, 523].forEach((f, i) => tone(f, f, .9, .2, 'triangle', i * .1)),
  roar: () => { tone(125, 42, 1.3, .65, 'sawtooth'); noise(1.3, 480, .7, 'lowpass', 120); }, fire: () => noise(.45, 300, .55, 'bandpass', 1300), gate: () => { noise(1.6, 200, .8); tone(56, 40, 1.6, .5, 'sawtooth'); },
  equip: () => { tone(820, 610, .07, .2, 'square'); noise(.08, 3000, .25); }, no: () => tone(120, 95, .12, .22, 'square'),
};
function sfx(n) { const t = performance.now(); if (t - (sfxLast[n] || 0) < 45) return; sfxLast[n] = t; SFX[n](); }

/* ================= 粒子與特效 ================= */
class Particles {
  constructor(n, blending) {
    this.n = n; this.i = 0; this.a = [...Array(n)].map(() => ({ t: 0, d: 1 }));
    this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 4); this.siz = new Float32Array(n);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('pc', new THREE.BufferAttribute(this.col, 4)); g.setAttribute('ps', new THREE.BufferAttribute(this.siz, 1));
    this.m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending, uniforms: { k: { value: 1 } },
      vertexShader: 'attribute float ps;attribute vec4 pc;varying vec4 v;uniform float k;void main(){v=pc;vec4 m=modelViewMatrix*vec4(position,1.);gl_PointSize=ps*k/-m.z;gl_Position=projectionMatrix*m;}',
      fragmentShader: 'varying vec4 v;void main(){float d=length(gl_PointCoord-.5);if(d>.5)discard;gl_FragColor=vec4(v.rgb,v.a*smoothstep(.5,.08,d));}' });
    this.o = new THREE.Points(g, this.m); this.o.frustumCulled = false; this.o.renderOrder = 5; scene.add(this.o);
  }
  add(x, y, z, vx, vy, vz, life, size, c, grav = 0, grow = 0, alpha = 1) { const p = this.a[this.i = (this.i + 1) % this.n]; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.t = p.d = life; p.s = size; p.c = c; p.g = grav; p.w = grow; p.al = alpha; }
  update(dt) {
    for (let i = 0; i < this.n; i++) {
      const p = this.a[i]; if (p.t <= 0) { this.siz[i] = 0; continue; }
      p.t -= dt; p.vy -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.y < .04 && p.g > 0) { p.y = .04; p.vx *= .8; p.vz *= .8; p.vy *= -.25; }
      const k = Math.max(p.t / p.d, 0), j = i * 3, q = i * 4;
      this.pos[j] = p.x; this.pos[j + 1] = p.y; this.pos[j + 2] = p.z; this.col[q] = p.c[0]; this.col[q + 1] = p.c[1]; this.col[q + 2] = p.c[2]; this.col[q + 3] = Math.min(1, k * 1.6) * p.al; this.siz[i] = p.s * (1 + p.w * (1 - k));
    }
    for (const n of ['position', 'pc', 'ps']) this.o.geometry.attributes[n].needsUpdate = true;
  }
}
const solidP = new Particles(900, THREE.NormalBlending), glowP = new Particles(1500, THREE.AdditiveBlending);
const FIRE = [[1, .55, .15], [1, .32, .06], [1, .78, .35]], SOUL = [[.3, .85, .95], [.55, .95, 1]], BLOOD = [[.42, .02, .02], [.3, .01, .01]], BONEC = [[.75, .68, .52], [.55, .48, .36]], DUST = [[.24, .21, .19], [.17, .15, .14]], SPARK = [[1, .85, .5], [1, .65, .25]];
function burst(P, x, y, z, n, cols, sp = 4, up = 2, life = .6, size = .14, grav = 9, grow = 0, al = 1) { for (let i = 0; i < n; i++) { const a = rnd(6.283), s = sp * Math.sqrt(rnd()); P.add(x, y, z, Math.cos(a) * s, rnd(.2, 1) * up, Math.sin(a) * s, life * rnd(.5, 1.2), size * rnd(.6, 1.4), pick(cols), grav, grow, al); } }
function fireBlast(x, z, r) { burst(glowP, x, .4, z, r * 26 | 0, FIRE, r * 2.6, 3.4, .6, .6, 0, .6, .75); burst(solidP, x, .3, z, 14, DUST, r * 1.8, 2, .9, .9, 0, 1.5, .4); ring(x, z, r, 0xff7a2a, .4); flashAt(x, 1.2, z, 0xff7a2a, 4); sfx('boom'); }
function flashAt(x, y, z, c, i) { const l = fxLights[0].t <= fxLights[1].t ? fxLights[0] : fxLights[1]; l.position.set(x, y, z); l.color.setHex(c); l.t = 1; l.i = i; }

const fx = [];                                    // {o, t, d, f(o,k)}
function addFx(o, d, f) { scene.add(o); o.renderOrder = o.renderOrder || 3; fx.push({ o, t: 0, d, f }); f(o, 0); return o; }
const flatMat = (color, opacity, map) => new THREE.MeshBasicMaterial({ color, opacity, map: map || null, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
const ringGeo = new THREE.RingGeometry(.91, 1, 56).rotateX(-Math.PI / 2), discGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2), decalGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
function ring(x, z, r, c, d = .4) { const o = new THREE.Mesh(ringGeo, flatMat(c, 1)); o.position.set(x, .08, z); addFx(o, d, (o, k) => { o.scale.setScalar(.2 + r * Math.sqrt(k)); o.material.opacity = (1 - k) * .5; }); }
function arcGeo(r0, r1, sweep) {                  // 從透明到亮的刀光；rotation.y=0 時朝向 +z
  const p = [], c = [], n = 22; const pt = (r, i) => { const a = -sweep / 2 + sweep * i / n; p.push(Math.sin(a) * r, 0, Math.cos(a) * r); };
  for (let i = 0; i < n; i++) { pt(r0, i); pt(r1, i); pt(r1, i + 1); pt(r0, i); pt(r1, i + 1); pt(r0, i + 1); const a = i / n, b = (i + 1) / n; for (const v of [0, a * a, b * b, 0, b * b, 0]) c.push(v, v, v); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g;
}
const slashGeo = arcGeo(1.15, 2.3, 2.7), spinGeo = arcGeo(1.2, 2.4, 5.4);
function slash(x, z, a, c, flip, s = 1, d = .22, geo = slashGeo) { const m = flatMat(c, 1); m.vertexColors = true; const o = new THREE.Mesh(geo, m); o.position.set(x, 1.05, z); addFx(o, d, (o, k) => { o.rotation.set(0, a + (flip ? -1 : 1) * (k - .5) * .9, flip ? Math.PI : 0, 'YXZ'); o.scale.setScalar(s * (.85 + k * .2)); o.material.opacity = (1 - k) * .6; }); }

const splats = [splatTex(), splatTex(), splatTex()], decals = [];
function decal(x, z, s, c = 0x3c0606, op = .8) { const o = new THREE.Mesh(decalGeo, new THREE.MeshBasicMaterial({ map: pick(splats), color: lin(c), transparent: true, opacity: op, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); o.position.set(x, .012 + rnd(.012), z); o.rotation.y = rnd(6.28); o.scale.setScalar(s); scene.add(o); decals.push(o); if (decals.length > 90) { const q = decals.shift(); scene.remove(q); q.material.dispose(); } }

const debris = [];
function shatter(u, dx, dz, force) {               // 死亡時把身體拆成碎塊
  const r = u.rig, s = r.g.scale.x; r.g.updateMatrixWorld(true);
  for (const k of ['torso', 'head', 'armL', 'armR', 'legL', 'legR', 'cape']) { const m = r[k]; if (!m) continue; scene.attach(m); m.traverse(q => { if (q !== m && q.isMesh) q.visible = false; }); const f = force * rnd(.4, 1.2); debris.push({ m, r: .1 * s, vx: dx * f + rnd(-1.6, 1.6), vy: rnd(1.5, 4.5), vz: dz * f + rnd(-1.6, 1.6), rx: rnd(-9, 9), rz: rnd(-9, 9), t: rnd(3.5, 6), mat: r.mat }); }
  scene.remove(r.g);
}

let shake = 0, hitstop = 0;
const quake = v => { if (!calm) shake = Math.max(shake, v); };
const texts = [];
function floatText(x, y, z, s, c, size = 18) { texts.push({ x: x + rnd(-.3, .3), y, z: z + rnd(-.3, .3), s: String(s), c, size, t: 0 }); if (texts.length > 70) texts.shift(); }

/* ================= 尋路與碰撞 ================= */
const near8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const fieldP = new Int16Array(N * N), fieldD = new Int16Array(N * N), queue = new Int32Array(N * N);
function flood(x, z, out) {
  out.fill(-1); if (solid(x, z)) return; let h = 0, t = 0; queue[t++] = z * N + x; out[z * N + x] = 0;
  while (h < t) { const c = queue[h++], cx = c % N, cz = c / N | 0; for (const [i, j] of near8) { const a = cx + i, b = cz + j, q = b * N + a; if (solid(a, b) || out[q] >= 0 || (i && j && (solid(cx + i, cz) || solid(cx, cz + j)))) continue; out[q] = out[c] + 1; queue[t++] = q; } }
}
function lineClear(x0, z0, x1, z1, r = .3) {
  const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz), n = Math.ceil(d / .25), px = -dz / (d || 1) * r, pz = dx / (d || 1) * r;
  for (let i = 1; i <= n; i++) { const x = x0 + dx * i / n, z = z0 + dz * i / n; if (solid(x + px | 0, z + pz | 0) || solid(x - px | 0, z - pz | 0)) return false; } return true;
}
function steer(u, tx, tz, field) {                 // 回傳前進方向
  let gx = tx, gz = tz;
  if (!lineClear(u.x, u.z, tx, tz)) {
    const cx = u.x | 0, cz = u.z | 0; let b = field[cz * N + cx]; if (b < 0) b = 9999;
    for (const [i, j] of near8) { const v = field[(cz + j) * N + cx + i]; if (v < 0 || v >= b || (i && j && (solid(cx + i, cz) || solid(cx, cz + j)))) continue; b = v; gx = cx + i + .5; gz = cz + j + .5; }
  }
  const d = Math.hypot(gx - u.x, gz - u.z) || 1; return [(gx - u.x) / d, (gz - u.z) / d];
}
function slide(u, dx, dz) {
  const n = Math.ceil(Math.hypot(dx, dz) / .2) || 1;
  for (let s = 0; s < n; s++) {
    u.x += dx / n; u.z += dz / n;
    const r = Math.min(u.r, .45), cx = Math.floor(u.x), cz = Math.floor(u.z);
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const a = cx + i, b = cz + j; if (!solid(a, b)) continue; const px = clamp(u.x, a, a + 1), pz = clamp(u.z, b, b + 1), ex = u.x - px, ez = u.z - pz, d = Math.hypot(ex, ez); if (d < r && d > 0) { u.x = px + ex / d * r; u.z = pz + ez / d * r; } }
  }
}
function openSpot(x, z) { for (let r = 0; r < 9; r += .5) for (let a = 0; a < 6.28; a += .5) { const X = x + Math.cos(a) * r, Z = z + Math.sin(a) * r; if (!solid(X | 0, Z | 0)) return r ? [(X | 0) + .5, (Z | 0) + .5] : [X, Z]; } return [x, z]; }

/* ================= 裝備 ================= */
const SLOTS = ['weapon', 'helm', 'chest', 'gloves', 'boots', 'ring'];
const SLOTN = { weapon: '武器', helm: '頭盔', chest: '胸甲', gloves: '手套', boots: '靴子', ring: '戒指' };
const BASES = { weapon: ['戰斧', '巨斧', '劈骨斧'], helm: ['鐵盔', '角盔', '戰冠'], chest: ['皮甲', '鎖子甲', '胸鎧'], gloves: ['護手', '鐵腕', '拳甲'], boots: ['皮靴', '脛甲', '戰靴'], ring: ['指環', '骨戒', '印戒'] };
const RAR = [['普通', '#cfc8bd'], ['魔法', '#7d9dff'], ['稀有', '#f4dc55'], ['傳奇', '#ff8a30']];
const AFF = {
  dmg: ['傷害', '%', 6, 14, '殘暴'], hp: ['生命', '', 14, 30, '巨熊'], crit: ['爆擊率', '%', 3, 7, '鷹眼'], as: ['攻擊速度', '%', 5, 10, '疾風'], armor: ['護甲', '', 6, 14, '磐石'], leech: ['擊中回復生命', '', 1, 3, '嗜血'], fury: ['怒氣獲得', '%', 10, 22, '狂怒'], ms: ['移動速度', '%', 6, 12, '遊隼'],
};
const LEG = {
  weapon: ['焚骨者', '普通攻擊有 30% 機率引發火焰爆炸', 'burn'], helm: ['亡王冠冕', '旋風斬的怒氣消耗減半', 'whirl'], chest: ['血肉壁壘', '生命低於 35% 時，受到的傷害減半', 'wall'],
  gloves: ['裂地之握', '裂地斬朝三個方向同時裂開', 'tri'], boots: ['灰燼行者', '翻滾會留下燃燒的足跡', 'trail'], ring: ['屍爆指環', '擊殺的敵人會爆炸，傷害周圍敵人', 'corpse'],
};
const ICON = {
  weapon: 'M14 60 44 22l5 4L20 65zM36 14c10-10 22-8 26-2-6 3-7 8-5 14-7-2-12 0-14 6-7-3-10-10-7-18z', helm: 'M12 58V34C12 18 22 10 35 10s23 8 23 24v24H43V42l5-8H22l5 8v16z', chest: 'M10 16l14-6c2 8 20 8 22 0l14 6-4 18-6-2v28H20V32l-6 2z',
  gloves: 'M18 60V38l-8-12 6-4 8 8V10h7v16h3V8h7v18h3V12h7v28l-6 8v12z', boots: 'M20 8h22v30l18 10v12H20z', ring: 'M35 22a20 20 0 1 0 .1 0zm0 8a12 12 0 1 1-.1 0zM24 12l5-7h12l5 7-11 11z',
};
const svg = d => `<svg viewBox="0 0 70 70" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`;
let itemId = 1;
function makeItem(lv, rarity, slot = pick(SLOTS)) {
  const it = { id: itemId++, slot, rar: rarity, lv, st: {} };
  const pool = Object.keys(AFF).filter(k => k !== 'ms' || slot === 'boots'), n = [0, rnd() < .5 ? 1 : 2, 3, 4][rarity], own = [];
  while (own.length < n) { const k = pool.splice(rnd(pool.length) | 0, 1)[0]; own.push(k); const a = AFF[k]; it.st[k] = Math.round(rnd(a[2], a[3]) * (['hp', 'armor', 'leech'].includes(k) ? 1 + lv * .16 : 1) * (rarity === 3 ? 1.2 : 1)); }
  if (slot === 'weapon') { const b = (9 + lv * 4) * rnd(.92, 1.1) * (1 + rarity * .07); it.min = Math.round(b * .8); it.max = Math.round(b * 1.25); }
  else if (slot !== 'ring') it.base = Math.round((4 + lv * 2) * ({ chest: 1.6, helm: 1.1 }[slot] || .8) * rnd(.9, 1.1));
  it.name = rarity === 3 ? LEG[slot][0] : (rarity ? AFF[own[0]][4] + '的' : '') + pick(BASES[slot]);
  if (rarity === 3) it.pow = LEG[slot][2];
  return it;
}
function rollRarity(b = 0) { const r = rnd() - b; return r < .025 ? 3 : r < .16 ? 2 : r < .55 ? 1 : 0; }

/* ================= 遊戲狀態 ================= */
const NAMES = { skel: '骷髏戰士', archer: '骷髏弓手', ghoul: '食屍鬼', brute: '縫合憎惡', boss: '骸骨領主 莫瓦斯' };
const ET = {      //  生命 傷害 速度 半徑 射程 前搖 後搖 經驗 比例
  skel: { hp: 36, dmg: 8, sp: 2.5, r: .38, rg: 1.55, wu: .5, rc: .7, xp: 14, s: 1 }, archer: { hp: 26, dmg: 8, sp: 2.3, r: .36, rg: 8.5, wu: .65, rc: 1.3, xp: 14, s: 1 },
  ghoul: { hp: 21, dmg: 5, sp: 4, r: .34, rg: 1.3, wu: .3, rc: .55, xp: 9, s: .95 }, brute: { hp: 150, dmg: 22, sp: 1.6, r: .68, rg: 2.2, wu: .95, rc: 1.2, xp: 42, s: 1.15 },
  boss: { hp: 5200, dmg: 25, sp: 2.7, r: .85, rg: 3, wu: .7, rc: .8, xp: 400, s: 2.05 },
};
const AFFIX = { molten: ['熔火', '#ff8440'], fast: ['迅捷', '#b7e36a'], arcane: ['秘法', '#c08bff'], tough: ['堅韌', '#cbd3dd'] };
const SK = [
  ['atk', '左鍵', '攻擊', 0, 0, 'M12 62 46 24l5 5L18 67zM38 12c10-9 20-6 24-1-7 3-8 9-6 15-7-3-13-1-15 5-6-4-8-12-3-19z'], ['cleave', '右鍵', '裂地斬', 25, 0, 'M35 4l7 20-7 2 12 14-9 1 14 25H16l13-24-8-2 11-13-7-3z'],
  ['whirl', '1', '旋風斬', 5, 0, 'M35 8a27 27 0 1 1-25 17l8 3a18 18 0 1 0 17-11zM35 24a11 11 0 1 1-10 7l6 2a5 5 0 1 0 4-3zM6 6l20 2-14 14z'], ['leap', '2', '躍擊', 0, 6, 'M8 58C10 28 26 12 46 16l-3-10 20 16-20 14 2-10C32 24 20 36 18 58zM30 62l8-14 6 8 10-10 4 16z'],
  ['nova', '3', '怒焰', 0, 22, 'M36 4c4 14 20 20 20 38 0 14-10 24-21 24S14 56 14 43c0-10 6-14 9-22 5 4 6 8 6 13 6-7 9-16 7-30zm-1 34c-6 7-9 10-9 15a9 9 0 0 0 18 0c0-6-5-8-9-15z'], ['dash', '空白', '翻滾', 0, 1.6, 'M6 24h26v8H6zM2 38h24v8H2zM10 52h22v8H10zM38 14l26 24-26 24V48l10-10-10-10z'], ['potion', 'Q', '治療藥水', 0, 1.2, 'M27 6h16v8h-3v12c10 4 16 12 16 21 0 12-9 19-21 19s-21-7-21-19c0-9 6-17 16-21V14h-3zM21 44c8-5 18 5 28 0 0 9-5 15-14 15s-14-6-14-15z'],
];
let P, enemies = [], props = [], loot = [], shots = [], zones = [], tele = [], game = { on: false, pause: false, time: 0 }, altarsLeft = 3, bossU = null, later = [], explored = new Uint8Array(N * N), selItem = null;
const after = (t, f) => later.push({ t, f });
const heroRig = makeRig('hero', 1.08); scene.add(heroRig.g);

function stats(eq) {
  const s = { dmg: 0, hp: 0, crit: 5, as: 0, armor: 0, leech: 0, fury: 0, ms: 0, min: 5, max: 8, pow: {} };
  for (const k of SLOTS) { const i = eq[k]; if (!i) continue; for (const a in i.st) s[a] += i.st[a]; if (i.min) { s.min = i.min; s.max = i.max; } s.armor += i.base || 0; if (i.pow) s.pow[i.pow] = 1; }
  s.maxHp = Math.round(130 + (P ? P.lv - 1 : 0) * 18 + s.hp); s.mult = (1 + s.dmg / 100) * (1 + (P ? P.lv - 1 : 0) * .1);
  s.lo = Math.round(s.min * s.mult); s.hi = Math.round(s.max * s.mult); s.dps = Math.round((s.lo + s.hi) / 2 * (1 + s.crit / 100) * (1 + s.as / 100) / .48); return s;
}
const xpNeed = l => Math.round(50 + (l - 1) * 25 + (l - 1) ** 2 * 2.5);
function refresh() { P.s = stats(P.eq); P.hp = Math.min(P.hp, P.s.maxHp); const w = P.eq.weapon, m = heroRig.wmat; m.emissive.copy(lin(w && w.rar ? RAR[w.rar][1] : 0)); m.emissiveIntensity = w && w.rar ? .12 + w.rar * .1 : 0; }

function spawn(type, x, z, lv, o = {}) {
  const b = ET[type], el = o.elite, s = b.s * (el ? 1.28 : 1), [X, Z] = openSpot(x, z), rig = makeRig(type, s);
  const u = { type, x: X, z: Z, y: 0, rig, r: b.r * (el ? 1.2 : 1), lv, dmg: b.dmg * (1 + .15 * (lv - 1)) * (el ? 1.35 : 1), sp: b.sp * rnd(.92, 1.08), rg: b.rg * (el ? 1.15 : 1), a: rnd(6.28), ph: rnd(6), wk: 0, cd: rnd(.6), act: null, stun: 0, kx: 0, kz: 0, flash: 0, aggro: !!o.aggro, elite: el, aff: [], alive: true, rise: o.rise ? 1 : 0, xp: b.xp * (1 + .1 * (lv - 1)) * (el ? 4 : 1), tick: 0 };
  u.max = u.hp = Math.round(b.hp * (1 + .24 * (lv - 1)) * (el ? 4.2 : 1)); u.name = NAMES[type];
  if (el) { const p = Object.keys(AFFIX); u.aff = [p.splice(rnd(4) | 0, 1)[0], pick(p)]; u.name = pick(['腐心', '裂顱者', '噬魂', '黑齒', '哭墳']) + '・' + u.name; if (u.aff.includes('fast')) u.sp *= 1.4; if (u.aff.includes('tough')) u.max = u.hp = Math.round(u.hp * 1.4); rig.mat.color.copy(lin(0xffd9a0)); u.halo = halo(new THREE.Color(AFFIX[u.aff[0]][1]), 0, .5, 0, 3.4, .22); u.halo.material.depthTest = false; rig.g.add(u.halo); }
  rig.g.position.set(X, 0, Z); scene.add(rig.g); enemies.push(u); return u;
}
function pack(x, z, lv, list, elite) { let first = true; for (const t of list) { spawn(t, x + rnd(-2.2, 2.2), z + rnd(-2.2, 2.2), lv, { elite: elite && first }); first = false; } }
function addProp(kind, x, z) {
  const d = PROPS[kind], m = new THREE.Mesh(d.g || (d.g = d.geo()), propMat); m.castShadow = m.receiveShadow = true; m.position.set(x, 0, z); m.rotation.y = kind === 'chest' ? Math.PI / 4 : rnd(6); scene.add(m);
  const o = { kind, prop: 1, x, z, r: d.r, hp: d.hp, max: d.hp, m, alive: true, name: { barrel: '木桶', urn: '骨灰罈', chest: '寶箱', altar: '靈魂祭壇' }[kind] };
  if (kind === 'altar') { o.c = new THREE.Mesh(crystalGeo, new THREE.MeshStandardMaterial({ color: 0x1c7a88, emissive: 0x2fc6d8, emissiveIntensity: 1.3, flatShading: true, roughness: .2 })); o.c.position.y = 1.75; m.add(o.c, halo(0x49cfe0, 0, 1.7, 0, 4, .5)); }
  if (kind === 'chest') m.add(halo(0xffc860, 0, .5, 0, 2.6, .28));
  props.push(o); return o;
}

function reset(saved) {
  for (const e of enemies) scene.remove(e.rig.g); for (const p of props) scene.remove(p.m); for (const l of loot) dropGone(l); for (const s of shots) scene.remove(s.m); for (const t of tele) scene.remove(t.o); for (const z of zones) scene.remove(z.o); for (const d of debris) scene.remove(d.m); for (const d of decals) scene.remove(d);
  enemies = []; props = []; loot = []; shots = []; tele = []; zones = []; later = []; debris.length = decals.length = texts.length = 0; explored.fill(0); bossU = null; altarsLeft = 3; selItem = null;
  P = { x: 53.5, z: 53, y: 0, r: .4, a: -2.36, hp: 1, fury: 0, lv: 1, xp: 0, eq: {}, bag: [], pot: 3, cd: {}, act: null, combo: 0, ph: 0, wk: 0, kx: 0, kz: 0, flash: 0, buff: 0, inv: 0, dest: null, target: null, alive: true, rig: heroRig, kills: 0, best: 0, seen: 0 };
  for (const k of SLOTS) P.eq[k] = null; const w = makeItem(1, 0, 'weapon'); Object.assign(w, { min: 9, max: 15, name: '生鏽戰斧' }); P.eq.weapon = w;
  if (saved && saved.eq) { Object.assign(P, saved); itemId = 1 + Math.max(0, ...P.bag.map(i => i.id), ...Object.values(P.eq).map(i => i ? i.id : 0)); }
  refresh(); P.hp = P.s.maxHp; game.time = saved && saved.time || 0; game.won = false;
  for (let x = GATE.x0; x < GATE.x1; x++) block[GATE.z * N + x] = 1; gateMesh.position.y = 0; gateMesh.visible = true;
  // 怪物配置
  pack(38, 53, 1, ['skel', 'skel', 'ghoul']); pack(32, 50, 1, ['ghoul', 'ghoul', 'ghoul', 'skel']);
  pack(30, 36, 2, ['skel', 'skel', 'skel', 'archer']); pack(39, 29, 2, ['skel', 'archer', 'archer', 'brute']); pack(28, 28, 2, ['ghoul', 'ghoul', 'ghoul', 'ghoul', 'ghoul']);
  pack(53, 28, 3, ['brute', 'skel', 'skel', 'archer'], true); pack(56, 34, 3, ['ghoul', 'ghoul', 'ghoul', 'ghoul']);
  pack(51, 12, 4, ['skel', 'skel', 'skel', 'archer', 'archer'], true); pack(56, 11, 4, ['brute', 'ghoul', 'ghoul', 'ghoul']);
  pack(9, 32, 4, ['ghoul', 'ghoul', 'ghoul', 'ghoul', 'archer'], true); pack(13, 36, 4, ['brute', 'skel', 'skel', 'archer']);
  pack(10, 52, 4, ['brute', 'brute', 'archer', 'archer'], true); pack(21, 52.5, 2, ['skel', 'skel', 'archer']);
  bossU = spawn('boss', 29.5, 6, 5); bossU.a = 0; bossU.phase = 0; { const h = halo(0x49cfe0, 0, .8, 0, 3, .16); h.material.depthTest = false; bossU.rig.g.add(h); }
  // 物件
  addProp('altar', 10, 34.5); addProp('altar', 54, 30); addProp('altar', 52.5, 8.5); addProp('chest', 6, 49.5); addProp('chest', 58, 6); addProp('chest', 49.5, 49);
  for (const [k, x, z] of [['barrel', 50, 56], ['barrel', 49.3, 55], ['urn', 57.5, 48.5], ['urn', 56.8, 48.3], ['barrel', 30, 47], ['barrel', 30.9, 47.2], ['urn', 30.2, 57], ['barrel', 41.8, 57], ['urn', 24, 24], ['urn', 24.8, 24.2], ['barrel', 41.8, 41], ['barrel', 41, 41.4], ['urn', 24, 41], ['barrel', 41.6, 24.2], ['urn', 59, 24.3], ['urn', 58.3, 24], ['barrel', 49, 36], ['urn', 46.2, 5], ['urn', 46, 5.8], ['barrel', 59, 16], ['barrel', 58.2, 16.2], ['urn', 4.2, 28.2], ['urn', 15.8, 41], ['barrel', 16, 28.2], ['urn', 13, 48], ['barrel', 12.8, 56], ['barrel', 5, 56.2], ['urn', 20.2, 3.2], ['urn', 38.8, 3.2], ['urn', 38, 3]]) addProp(k, x, z);
  if (saved && saved.eq) toast('旅程繼續', '等級與裝備已保留，墓穴重新甦醒');
  floodCell = -1; ui();
}
const saveData = () => P && { started: game.on, eq: P.eq, bag: P.bag, lv: P.lv, xp: P.xp, pot: P.pot, kills: P.kills, best: P.best, time: game.time };

/* ================= 傷害 ================= */
const angDiff = (a, b) => { let d = (a - b) % 6.2832; return d > Math.PI ? d - 6.2832 : d < -Math.PI ? d + 6.2832 : d; };
function hitArea(x, z, r, mult, o = {}) {
  let n = 0;
  for (const e of [...enemies, ...props]) { if (!e.alive || e.rise > .3) continue; const dx = e.x - x, dz = e.z - z, d = Math.hypot(dx, dz); if (d > r + e.r || (o.a !== undefined && d > e.r + .3 && Math.abs(angDiff(Math.atan2(dx, dz), o.a)) > o.half + e.r / d * .6)) continue; if (o.once) { if (o.once.has(e)) continue; o.once.add(e); } e.prop ? hitProp(e) : hurtEnemy(e, mult, dx / (d || 1), dz / (d || 1), o); n++; }
  return n;
}
function hurtEnemy(e, mult, dx, dz, o = {}) {
  if (!e.alive || (e.type === 'boss' && !e.aggro && !wakeBoss())) return;
  const s = P.s, crit = rnd(100) < s.crit; let d = rnd(s.min, s.max) * s.mult * mult * (crit ? 2 : 1) * (P.buff > 0 ? 1.4 : 1); if (e.aff.includes('tough')) d *= .75; d = Math.max(1, Math.round(d));
  e.hp -= d; e.flash = 1; e.aggro = true; P.best = Math.max(P.best, d);
  floatText(e.x, 1.6 * e.rig.g.scale.x + .3, e.z, d, crit ? '#ffd84a' : '#fff4e2', crit ? 27 : 18);
  const heavy = e.type === 'boss' ? 0 : e.type === 'brute' || e.elite ? .3 : 1, k = (o.kb || 2) * heavy; e.kx += dx * k; e.kz += dz * k; if (o.stun && heavy) { e.stun = Math.max(e.stun, o.stun * (heavy < 1 ? .5 : 1)); e.act = null; }
  const bony = ['skel', 'archer', 'boss'].includes(e.type); burst(solidP, e.x, 1, e.z, crit ? 14 : 7, bony ? BONEC : BLOOD, 3.4, 3, .6, .13); burst(glowP, e.x, 1.1, e.z, 4, SPARK, 4, 2.4, .25, .12, 4);
  sfx(crit ? 'crit' : 'hit'); if (crit) quake(.12); if (!o.dot) hitstop = Math.max(hitstop, crit ? .05 : .022);
  if (!o.dot) P.hp = Math.min(s.maxHp, P.hp + s.leech + (P.buff > 0 ? d * .04 : 0));
  if (e.hp <= 0) killEnemy(e, dx, dz, crit || o.big);
}
function killEnemy(e, dx, dz, big) {
  e.alive = false; P.kills++; const bony = ['skel', 'archer', 'boss'].includes(e.type); shatter(e, dx, dz, big ? 7 : 4); sfx('bone');
  if (bony) burst(solidP, e.x, .8, e.z, 16, BONEC, 3.5, 4, .9, .14); else { burst(solidP, e.x, .8, e.z, 26, BLOOD, 4, 4.5, .9, .19); decal(e.x, e.z, rnd(1.8, 3) * (e.type === 'brute' ? 1.5 : 1)); }
  enemies = enemies.filter(q => q !== e); gainXp(e.xp);
  if (P.s.pow.corpse && !e.noBoom) after(.12, () => { fireBlast(e.x, e.z, 2.2); hitArea(e.x, e.z, 2.2, .8, { dot: 1 }); });
  if (e.aff.includes('molten')) warn(e.x, e.z, 2.4, 1.1, () => { fireBlast(e.x, e.z, 2.4); hurtAt(e.x, e.z, 2.4, e.dmg * 1.3); });
  if (e.type === 'boss') return win(e);
  if (e.elite) { drop(e.x, e.z, makeItem(e.lv + 1, rnd() < .3 ? 3 : 2)); drop(e.x, e.z, makeItem(e.lv, rollRarity(.0))); drop(e.x, e.z, 'potion'); quake(.3); }
  else { if (rnd() < (e.type === 'brute' ? .6 : .17)) drop(e.x, e.z, makeItem(e.lv, rollRarity())); if (rnd() < .1) drop(e.x, e.z, 'globe'); if (rnd() < .05) drop(e.x, e.z, 'potion'); }
}
function hitProp(o) {
  if (o.kind === 'altar') {
    o.hp--; sfx('crit'); burst(glowP, o.x, 1.7, o.z, 16, SOUL, 4, 3, .6, .3, 3); quake(.12);
    if (o.hp === o.max - 1) { toast('亡靈被驚動了'); for (let i = 0; i < 5; i++) { const a = i * 1.257; spawn(pick(['skel', 'skel', 'ghoul', 'archer']), o.x + Math.sin(a) * 4, o.z + Math.cos(a) * 4, 3 + (3 - altarsLeft), { aggro: 1, rise: 1 }); } }
    if (o.hp > 0) return; altarsLeft--; o.alive = false; o.m.remove(...o.m.children); burst(glowP, o.x, 1.7, o.z, 90, SOUL, 9, 7, 1.2, .5, 2); ring(o.x, o.z, 6, 0x49cfe0, .8); flashAt(o.x, 2, o.z, 0x49cfe0, 6); sfx('boom'); quake(.5);
    drop(o.x, o.z + 1.2, makeItem(4, rollRarity(-.0) < 2 ? 2 : 3)); drop(o.x + 1.2, o.z, 'potion');
    if (altarsLeft) toast('靈魂祭壇已摧毀', `還剩 ${altarsLeft} 座`); else { toast('封印之門開啟了', '前往大廳北側，面對骸骨領主'); sfx('gate'); for (let x = GATE.x0; x < GATE.x1; x++) block[GATE.z * N + x] = 0; floodCell = -1; }
    ui(); return;
  }
  o.alive = false; props = props.filter(q => q !== o); scene.remove(o.m);
  if (o.kind === 'chest') { sfx('wood'); sfx('drop'); burst(glowP, o.x, .6, o.z, 40, SPARK, 3, 6, 1, .2, 7); for (let i = 0; i < 3; i++) drop(o.x, o.z, makeItem(Math.max(2, P.lv), i ? Math.max(1, rollRarity(.0)) : rnd() < .25 ? 3 : 2)); drop(o.x, o.z, 'potion'); return; }
  sfx('wood'); burst(solidP, o.x, .5, o.z, 18, o.kind === 'barrel' ? [[.3, .18, .09], [.2, .12, .06]] : [[.4, .22, .14], [.27, .14, .09]], 3.5, 4, .8, .2); const r = rnd(); if (r < .16) drop(o.x, o.z, makeItem(P.lv, rollRarity())); else if (r < .34) drop(o.x, o.z, 'globe'); else if (r < .42) drop(o.x, o.z, 'potion');
}
function hurtAt(x, z, r, d, a, half) { const dx = P.x - x, dz = P.z - z, l = Math.hypot(dx, dz); if (l < r + P.r && (a === undefined || l < .7 || Math.abs(angDiff(Math.atan2(dx, dz), a)) < half + .15)) { hurtPlayer(d, dx / (l || 1), dz / (l || 1)); return true; } return false; }
function hurtPlayer(d, dx = 0, dz = 0) {
  if (!P.alive || P.inv > 0 || game.won) return; d *= 75 / (75 + P.s.armor) * rnd(.85, 1.15); if (P.s.pow.wall && P.hp < P.s.maxHp * .35) d *= .5; if (P.act && P.act.k === 'whirl') d *= .8; d = Math.max(1, Math.round(d));
  P.hp -= d; P.flash = 1; $('hurt').style.opacity = clamp(d / P.s.maxHp * 4, .25, .9); floatText(P.x, 2.3, P.z, '-' + d, '#ff6a5c', 18); sfx('hurt'); quake(clamp(d / 90, .05, .4)); burst(solidP, P.x, 1.1, P.z, 7, BLOOD, 3, 3, .5, .12); P.kx += dx * 1.5; P.kz += dz * 1.5;
  if (P.hp <= 0) { P.hp = 0; P.alive = false; P.act = null; heroRig.g.visible = true; sfx('roar'); burst(solidP, P.x, 1, P.z, 40, BLOOD, 4, 5, 1, .2); decal(P.x, P.z, 3); after(1.6, () => panel('你倒下了', '灰燼尚未冷卻。你的裝備與等級都會保留。', '在入口復活', revive)); }
}
function revive() { Object.assign(P, { x: 53.5, z: 53, y: 0, alive: true, inv: 2, act: null, dest: null, target: null, fury: 0, kx: 0, kz: 0, pot: Math.max(P.pot, 2) }); P.hp = P.s.maxHp; heroRig.g.rotation.x = 0; for (const e of enemies) { e.aggro = false; e.act = null; if (e.type === 'boss') { e.hp = e.max; e.phase = 0; e.x = 29.5; e.z = 6; } } tele.forEach(t => scene.remove(t.o)); tele = []; floodCell = -1; ui(); }
function gainXp(x) { P.xp += Math.round(x); while (P.xp >= xpNeed(P.lv)) { P.xp -= xpNeed(P.lv); P.lv++; refresh(); P.hp = P.s.maxHp; sfx('level'); toast('等級提升', `等級 ${P.lv}：傷害與生命提高`); ring(P.x, P.z, 4, 0xffd070, .8); for (let i = 0; i < 60; i++) { const a = rnd(6.28); glowP.add(P.x + Math.cos(a) * .7, 0, P.z + Math.sin(a) * .7, 0, rnd(2, 6), 0, rnd(.6, 1.2), .25, pick(SPARK)); } flashAt(P.x, 2, P.z, 0xffd070, 4); } ui(); }
function win() { game.won = true; $('boss').classList.add('hide'); sfx('leg'); quake(1); hitstop = .35; for (const e of [...enemies]) if (Math.hypot(e.x - P.x, e.z - P.z) < 16) { e.noBoom = 1; e.aff = []; killEnemy(e, 0, 0); } const [x, z] = [29.5, 8]; for (let i = 0; i < 5; i++) after(.4 + i * .18, () => drop(x, z, makeItem(P.lv + 2, i < 2 ? 3 : 2))); ui(); toast('骸骨領主已被擊敗', '拾取戰利品吧'); after(7, () => { const m = game.time / 60 | 0, s = String(game.time % 60 | 0).padStart(2, '0'); panel('墓穴歸於寂靜', `你用 ${m} 分 ${s} 秒通關，擊殺 ${P.kills} 個敵人，最高單次傷害 ${P.best}。`, '繼續探索', () => { game.won = false; }, '重新挑戰', () => reset()); }); }

/* ================= 掉落物 ================= */
function drop(x, z, what) {
  const a = rnd(6.28), d = rnd(.6, 1.7), [X, Z] = openSpot(x + Math.cos(a) * d, z + Math.sin(a) * d), it = typeof what === 'object' ? what : null, c = it ? RAR[it.rar][1] : what === 'globe' ? '#ff3b34' : '#ff6a6a', g = new THREE.Group();
  if (it) { const m = new THREE.Mesh(it.slot === 'weapon' ? geoCache.hero.weapon : new THREE.DodecahedronGeometry(.2), it.slot === 'weapon' ? heroRig.wmat.clone() : new THREE.MeshStandardMaterial({ color: lin(c), roughness: .4, metalness: .5, flatShading: true })); if (it.slot === 'weapon') { m.scale.setScalar(.7); m.rotation.z = 1.5; } else m.position.y = .15; m.castShadow = true; g.add(m); }
  else g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(what === 'globe' ? .2 : .16, 1), new THREE.MeshStandardMaterial({ color: 0x8a0a0a, emissive: 0xc01810, emissiveIntensity: .9, roughness: .2 })));
  g.add(halo(new THREE.Color(c), 0, .25, 0, it && it.rar > 1 ? 2.2 : 1.2, .5));
  if (it && it.rar >= 2) { const b = new THREE.Mesh(new THREE.CylinderGeometry(.09, .16, it.rar === 3 ? 9 : 4, 8, 1, true), flatMat(lin(c), it.rar === 3 ? .5 : .24)); b.position.y = it.rar === 3 ? 4.5 : 2; g.add(b); }
  scene.add(g); loot.push({ it, kind: it ? 'item' : what, x: X, z: Z, x0: x, z0: z, t: 0, g, c }); if (it && it.rar === 3) { sfx('leg'); toast('傳奇物品掉落', it.name); ring(X, Z, 3, 0xff8a30, .9); } else sfx('drop');
}
function dropGone(l) { scene.remove(l.g); }
function updateLoot(dt) {
  for (const l of [...loot]) {
    l.t += dt; const k = Math.min(l.t / .45, 1); l.g.position.set(lerp(l.x0, l.x, k), Math.sin(k * Math.PI) * 1.5 + (l.it ? 0 : .3 + Math.sin(l.t * 3) * .06), lerp(l.z0, l.z, k)); if (k < 1 || !P.alive) continue;
    const d = Math.hypot(P.x - l.x, P.z - l.z); if (d > (l.it ? .95 : 1.5) || l.skip) { if (d > 1.8) l.skip = 0; continue; }
    if (l.kind === 'globe') { const h = Math.round(P.s.maxHp * .22); P.hp = Math.min(P.s.maxHp, P.hp + h); floatText(P.x, 2.2, P.z, '+' + h, '#7fe07a', 18); sfx('gulp'); }
    else if (l.kind === 'potion') { if (P.pot >= 6) continue; P.pot++; sfx('drop'); }
    else if (!P.eq[l.it.slot]) { P.eq[l.it.slot] = l.it; refresh(); sfx('equip'); floatText(P.x, 2.6, P.z, '已裝備 ' + l.it.name, l.c, 16); }
    else if (P.bag.length < 24) { P.bag.push(l.it); sfx('equip'); floatText(P.x, 2.6, P.z, l.it.name, l.c, 16); } else { l.skip = 1; toast('背包已滿', '按 I 分解不需要的裝備'); continue; }
    dropGone(l); loot = loot.filter(q => q !== l); ui();
  }
}

/* ================= 敵方攻擊預警、投射物、火池 ================= */
function warn(x, z, r, d, f, a, half, c = 0xff3a1c) {
  const o = new THREE.Group(); let gA = ringGeo, gB = discGeo;
  if (a !== undefined) { gB = new THREE.CircleGeometry(1, 24, -Math.PI / 2 - half, half * 2).rotateX(-Math.PI / 2); gA = gB; }
  const A = new THREE.Mesh(gA, flatMat(c, a === undefined ? .75 : .2)), B = new THREE.Mesh(gB, flatMat(c, .28)); A.scale.setScalar(r); A.position.y = .05; B.position.y = .06; o.add(A, B); o.position.set(x, 0, z); if (a !== undefined) o.rotation.y = a; scene.add(o);
  const t = { x, z, t: 0, d, f, o, B, r }; tele.push(t); return t;
}
const arrowGeo = build([[cyl(.02, .02, .8, 4), BONE2, [0, 0, 0], [1.57, 0, 0]], [cone(.05, .16, 4), STEEL, [0, 0, .46], [1.57, 0, 0]], [box(.12, .01, .16), RED, [0, 0, -.36]]]), orbGeo = new THREE.IcosahedronGeometry(.17, 1);
function shoot(x, z, a, sp, dmg, kind = 'arrow') { const m = kind === 'arrow' ? new THREE.Mesh(arrowGeo, propMat) : new THREE.Mesh(orbGeo, new THREE.MeshBasicMaterial({ color: kind === 'soul' ? 0x9ff6ff : 0xd3a0ff })); if (kind !== 'arrow') m.add(halo(kind === 'soul' ? 0x49cfe0 : 0xa050ff, 0, 0, 0, 1.3, .8)); else m.add(halo(0x7dff5a, 0, 0, .4, .5, .6)); m.position.set(x, 1, z); m.rotation.y = a; scene.add(m); shots.push({ x, z, vx: Math.sin(a) * sp, vz: Math.cos(a) * sp, t: 3.2, dmg, m, kind }); }
function firePool(x, z, r, d, own, dmg) { const o = new THREE.Mesh(decalGeo, flatMat(0xff5a18, .5, glowTex)); o.position.set(x, .04, z); o.scale.setScalar(r * 2.8); scene.add(o); zones.push({ x, z, r, t: d, d, own, dmg, k: 0, o }); }

function updateHazards(dt) {
  for (const t of [...tele]) { t.t += dt; t.B.scale.setScalar(t.r * Math.min(t.t / t.d, 1) + .01); if (t.t >= t.d) { scene.remove(t.o); tele = tele.filter(q => q !== t); t.f(); } }
  for (const s of [...shots]) { s.t -= dt; s.x += s.vx * dt; s.z += s.vz * dt; s.m.position.set(s.x, 1, s.z); if (s.kind !== 'arrow') glowP.add(s.x, 1, s.z, 0, .2, 0, .3, .25, s.kind === 'soul' ? SOUL[0] : [.7, .35, 1]); const h = P.alive && Math.hypot(P.x - s.x, P.z - s.z) < P.r + .22 && P.inv <= 0 && P.y < 1; if (h) hurtPlayer(s.dmg, s.vx * .05, s.vz * .05); if (h || s.t <= 0 || solid(s.x | 0, s.z | 0)) { burst(glowP, s.x, 1, s.z, 5, SPARK, 2, 1.5, .25, .12); scene.remove(s.m); shots = shots.filter(q => q !== s); } }
  for (const z of [...zones]) { z.t -= dt; z.k -= dt; z.o.material.opacity = Math.min(1, z.t * 1.5) * .5; if (rnd() < dt * 26) { const a = rnd(6.28), r = Math.sqrt(rnd()) * z.r; glowP.add(z.x + Math.cos(a) * r, .1, z.z + Math.sin(a) * r, 0, rnd(.8, 2), 0, rnd(.3, .6), .35, pick(FIRE), 0, -.5, .8); } if (z.k <= 0) { z.k = .4; if (z.own) hitArea(z.x, z.z, z.r, .35, { dot: 1, kb: 0 }); else if (P.y < .5) hurtAt(z.x, z.z, z.r - .2, z.dmg); } if (z.t <= 0) { scene.remove(z.o); zones = zones.filter(q => q !== z); } }
}

/* ================= 敵人 AI ================= */
function wakeBoss() { if (Math.hypot(P.x - bossU.x, P.z - bossU.z) > 13 || altarsLeft) return false; bossU.aggro = true; if (!game.won) { $('boss').classList.remove('hide'); toast('骸骨領主 莫瓦斯', '「又一具為我效勞的屍骨……」'); sfx('roar'); quake(.7); bossU.cd = 1.6; } return true; }
const V = (e, a, l) => [e.x + Math.sin(a) * l, e.z + Math.cos(a) * l];
function bossThink(e, d, a) {
  const f = e.hp / e.max;
  if ((e.phase === 0 && f < .66) || (e.phase === 1 && f < .33)) {
    e.phase++; e.act = { k: 'cast', t: 0, d: 1.5, s: .8 }; e.cd = .4; sfx('roar'); quake(.6); toast(e.phase === 1 ? '「起來吧，我的士兵！」' : '「灰燼將吞噬你！」'); ring(e.x, e.z, 7, 0x49cfe0, .9);
    for (let i = 0; i < 3 + e.phase * 2; i++) spawn(i % 3 === 2 ? 'archer' : 'skel', rnd(22, 37), rnd(6, 15), 4, { aggro: 1, rise: 1 }); if (P.hp < P.s.maxHp * .7) drop(e.x, e.z + 2, 'globe'); return;
  }
  const r = rnd(), D = e.dmg;
  if (d < 3.4 && r < .6) { e.act = { k: 'atk', t: 0, d: 1.35, s: .62, a, hit: 1 }; warn(e.x, e.z, 4, .82, () => { sfx('boom'); quake(.3); burst(solidP, ...(([x, z]) => [x, .2, z])(V(e, a, 2.4)), 24, DUST, 4, 3, .8, .6, 3, 1, .6); hurtAt(e.x, e.z, 4, D, a, .95); }, a, .95); e.cd = 1.7 - e.phase * .25; }
  else if (r < .45 || d > 8) {                      // 跳砸
    const tx = P.x, tz = P.z, T = 1; e.act = { k: 'jump', t: 0, d: T, s: .9, x0: e.x, z0: e.z, tx, tz }; warn(tx, tz, 3, T, () => { sfx('boom'); quake(.6); burst(solidP, tx, .2, tz, 40, DUST, 6, 4, 1, .7, 3, 1, .6); ring(tx, tz, 4, 0x74dbe2, .4); hurtAt(tx, tz, 3, D * 1.2); if (e.phase === 2 && e.alive) for (let i = 0; i < 4; i++) firePool(tx + Math.sin(i * 1.57) * 2.2, tz + Math.cos(i * 1.57) * 2.2, 1.2, 4, 0, D * .3); }); e.cd = 2.1 - e.phase * .25;
  } else if (r < .74) {                             // 骨刺追擊
    e.act = { k: 'cast', t: 0, d: 1, s: .5 }; const n = 3 + e.phase; for (let i = 0; i < n; i++) after(i * .38, () => { if (!e.alive || !P.alive) return; const x = P.x, z = P.z; warn(x, z, 1.5, .72, () => { spikes(x, z, 1.3, 9); sfx('bone'); quake(.15); hurtAt(x, z, 1.5, D * .8); }, undefined, 0, 0x49cfe0); }); e.cd = 2.3;
  } else { e.act = { k: 'cast', t: 0, d: 1.1, s: .5 }; for (let w = 0; w < 1 + e.phase; w++) after(.5 + w * .42, () => { if (!e.alive) return; sfx('fire'); const n = 12; for (let i = 0; i < n; i++) shoot(e.x, e.z, (i + (w % 2) * .5) / n * 6.283, 5.2, D * .55, 'soul'); }); e.cd = 2.2; }
}
const spikeGeo = build([[cone(.16, 1.2, 5), BONE, [0, .5, 0]], [cone(.09, .7, 4), BONE2, [.14, .25, .05], [0, 0, -.35]]]), rockGeo = build([[cone(.27, 1.1, 5), 0x5d5450, [0, .4, 0], [.3, 0, 0]], [cone(.17, .7, 4), 0x453e3c, [.24, .2, 0], [.2, 0, -.45]]]);
function spikes(x, z, r, n, geo = spikeGeo) { for (let i = 0; i < n; i++) { const a = rnd(6.28), d = Math.sqrt(rnd()) * r, o = new THREE.Mesh(geo, propMat); o.castShadow = true; o.position.set(x + Math.cos(a) * d, 0, z + Math.sin(a) * d); o.rotation.y = rnd(6); const s = rnd(.7, 1.25); o.scale.setScalar(s); addFx(o, .75, (o, k) => { o.position.y = k < .12 ? lerp(-1.1, 0, k / .12) : k > .6 ? lerp(0, -1.3, (k - .6) / .4) : 0; }); } burst(solidP, x, .1, z, 10, DUST, 2.5, 3, .7, .5, 3, 1, .6); }

function updateEnemy(e, dt) {
  const b = ET[e.type], dx = P.x - e.x, dz = P.z - e.z, d = Math.hypot(dx, dz), a = Math.atan2(dx, dz); e.moving = 0; e.flash = Math.max(0, e.flash - dt * 7); e.cd -= dt;
  if (e.rise > 0) { e.rise -= dt * 1.1; e.y = -Math.max(e.rise, 0) * 1.9; if (rnd() < .4) burst(solidP, e.x, .1, e.z, 1, DUST, 1.2, 2, .5, .4, 3, 1, .6); return; }
  const k = Math.exp(-7 * dt); if (Math.abs(e.kx) + Math.abs(e.kz) > .05) slide(e, e.kx * dt * 5, e.kz * dt * 5); e.kx *= k; e.kz *= k;
  if (e.stun > 0) { e.stun -= dt; return; }
  if (!P.alive) { e.act = null; return; }
  if (!e.aggro) { if (e.type === 'boss') { if (d < 10) wakeBoss(); return; } const f = fieldP[(e.z | 0) * N + (e.x | 0)]; if (f >= 0 && f < 10) { e.aggro = true; for (const q of enemies) if (q !== e && !q.aggro && q.type !== 'boss' && Math.hypot(q.x - e.x, q.z - e.z) < 5) q.aggro = true; } return; }
  if (e.elite) { e.tick -= dt; if (e.tick <= 0 && d < 12) { if (e.aff.includes('molten')) firePool(e.x, e.z, .9, 2.6, 0, e.dmg * .3); if (e.aff.includes('arcane') && rnd() < .3) { sfx('fire'); for (let i = 0; i < 8; i++) shoot(e.x, e.z, i * .785 + e.ph, 4, e.dmg * .5, 'arc'); } e.tick = .8; } }
  if (e.act) {
    const q = e.act; q.t += dt; if (q.k === 'jump') { const t = Math.min(q.t / q.d, 1), s = clamp((t - .25) / .75, 0, 1); e.x = lerp(q.x0, q.tx, s); e.z = lerp(q.z0, q.tz, s); e.y = Math.sin(s * Math.PI) * 4.5; }
    if (!q.hit && q.t >= q.d * q.s) { q.hit = 1; if (e.type === 'archer') { shoot(...V(e, e.a, .6), e.a, 9.5, e.dmg); sfx('arrow'); } else if (e.type !== 'boss') { sfx('swing'); if (e.type === 'brute') { const [x, z] = V(e, e.a, 1.6); sfx('boom'); quake(.18); burst(solidP, x, .1, z, 16, DUST, 3, 2, .7, .5, 3, 1, .6); } else { slash(e.x, e.z, e.a, 0xff7a60, 0, .7, .15); hurtAt(e.x, e.z, e.rg + .25, e.dmg, e.a, .8); } } }
    if (q.t >= q.d) { e.act = null; e.y = 0; } return;
  }
  const turn = angDiff(a, e.a); e.a += clamp(turn, -9 * dt, 9 * dt);
  if (e.type === 'boss') { if (e.cd <= 0) { e.a = a; bossThink(e, d, a); return; } if (d < 2.6) return; }
  else if (d < e.rg + P.r && (e.type !== 'archer' || lineClear(e.x, e.z, P.x, P.z, .1))) { if (e.cd <= 0) { e.a = a; const D = (b.wu + .28) * (e.aff.includes('fast') ? .75 : 1); e.act = { k: 'atk', t: 0, d: D, s: b.wu / (b.wu + .28) }; e.cd = D + b.rc * rnd(.8, 1.3); if (e.type === 'brute') { const [x, z] = V(e, a, 1.6); warn(x, z, 1.7, D * e.act.s, () => { if (e.alive && e.act) hurtAt(x, z, 1.7, e.dmg); }); } } if (e.type !== 'archer' || d > 4) return; }
  let [mx, mz] = steer(e, P.x, P.z, fieldP); if (e.type === 'archer' && d < 4) { mx = -mx * .7; mz = -mz * .7; }
  for (const q of enemies) { if (q === e) continue; const sx = e.x - q.x, sz = e.z - q.z, l = Math.hypot(sx, sz), m = e.r + q.r + .15; if (l < m && l > .001) { mx += sx / l * (m - l) * 2.4; mz += sz / l * (m - l) * 2.4; } }
  slide(e, mx * e.sp * dt, mz * e.sp * dt); e.moving = 1;
}

/* ================= 玩家 ================= */
const mouse = { x: 0, y: 0, L: false, touch: false }, keys = {}, held = {}; let hover = null, autoAim = false, floodCell = -1, destCell = -1;
const ray = new THREE.Raycaster(), v2 = new THREE.Vector2(), v3 = new THREE.Vector3(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function aim() { v2.set(mouse.x / W * 2 - 1, 1 - mouse.y / H * 2); ray.setFromCamera(v2, camera); return ray.ray.intersectPlane(ground, v3) ? [v3.x, v3.z] : [P.x, P.z]; }
function nearest(r) { let b = null, m = r; for (const e of enemies) { const d = Math.hypot(e.x - P.x, e.z - P.z); if (d < m && e.rise <= 0) { m = d; b = e; } } return b; }
function aimPoint() { if (autoAim) { const e = nearest(9); return e ? [e.x, e.z] : V(P, P.a, 4); } return aim(); }
const project = (x, y, z) => { v3.set(x, y, z).project(camera); return [(v3.x + 1) / 2 * W, (1 - v3.y) / 2 * H]; };
function findHover() { let b = null, m = mouse.touch ? 46 : 38; for (const e of [...enemies, ...props]) { if (!e.alive || Math.abs(e.x - P.x) > 18 || Math.abs(e.z - P.z) > 18) continue; const s = e.prop ? 1 : e.rig.g.scale.x, [x, y] = project(e.x, (e.prop ? .5 : .95) * s, e.z), d = Math.hypot(x - mouse.x, (y - mouse.y) * .75) - (e.r - .35) * 34; if (d < m) { m = d; b = e; } } return b; }

function useSkill(k) {
  if (!P.alive || game.pause) return; const S = SK.find(s => s[0] === k); if ((P.cd[k] || 0) > 0) return;
  if (k === 'potion') { if (!P.pot || P.hp >= P.s.maxHp) return void (P.pot || sfx('no')); P.pot--; P.cd.potion = S[4]; const h = Math.round(P.s.maxHp * .55); P.hp = Math.min(P.s.maxHp, P.hp + h); floatText(P.x, 2.4, P.z, '+' + h, '#7fe07a', 22); burst(glowP, P.x, .6, P.z, 24, [[1, .2, .15]], 1, 3, .8, .25, 0); sfx('gulp'); return; }
  if (P.act && !(k === 'dash' && ['atk', 'whirl', 'cleave'].includes(P.act.k)) && !(P.act.k === 'whirl' && k !== 'whirl')) return;
  if (P.fury < S[3]) { if (!P.noF || P.noF < game.time) { P.noF = game.time + 1; floatText(P.x, 2.4, P.z, '怒氣不足', '#ffb070', 16); sfx('no'); } return; }
  const [ax, az] = aimPoint(), a = Math.atan2(ax - P.x, az - P.z);
  if (k === 'cleave') { P.fury -= 25; P.a = a; P.act = { k, t: 0, d: .5, s: .45 }; }
  if (k === 'whirl') P.act = { k, t: 0, d: 1e9, n: 0 };
  if (k === 'leap') { P.cd.leap = S[4]; let l = Math.min(Math.hypot(ax - P.x, az - P.z), 8); let tx, tz; do { [tx, tz] = V(P, a, l); l -= .4; } while (l > 0 && (solid(tx | 0, tz | 0) || fieldP[(tz | 0) * N + (tx | 0)] < 0)); if (l <= 0) { tx = P.x; tz = P.z; } P.a = a; P.act = { k, t: 0, d: .55, x0: P.x, z0: P.z, tx, tz }; P.inv = .6; sfx('swing'); }
  if (k === 'nova') { P.cd.nova = S[4]; P.act = { k, t: 0, d: .6, s: .4 }; }
  if (k === 'dash') { P.cd.dash = S[4]; const w = wasd(); P.a = w ? Math.atan2(w[0], w[1]) : autoAim ? P.a : a; P.act = { k, t: 0, d: .3, a: P.a }; P.inv = .34; sfx('swing'); burst(solidP, P.x, .2, P.z, 10, DUST, 2, 1, .5, .5, 0, 1, .5); }
}
function wasd() { let r = 0, u = 0; if (keys.KeyD || keys.ArrowRight) r++; if (keys.KeyA || keys.ArrowLeft) r--; if (keys.KeyW || keys.ArrowUp) u++; if (keys.KeyS || keys.ArrowDown) u--; if (!r && !u) return null; const x = r - u, z = -r - u, l = Math.hypot(x, z); return [x / l, z / l]; }
function goTo(x, z) { [x, z] = openSpot(x, z); const c = (z | 0) * N + (x | 0); if (c !== destCell) { destCell = c; flood(x | 0, z | 0, fieldD); } P.dest = [x, z]; }

function strike(q) {
  const s = P.s, big = q.n === 2; sfx('swing'); slash(P.x, P.z, P.a, P.buff > 0 ? 0xff8a30 : 0xffe2b8, q.n === 1, big ? 1.15 : 1);
  const n = hitArea(P.x, P.z, big ? 2.5 : 2.15, big ? 1.35 : 1, { a: P.a, half: 1.15, kb: big ? 3 : 1.6 }); if (n) P.fury = Math.min(100, P.fury + (8 + Math.min(n - 1, 3) * 2) * (1 + s.fury / 100));
  if (n && s.pow.burn && rnd() < .3) { const [x, z] = V(P, P.a, 1.6); fireBlast(x, z, 2.4); hitArea(x, z, 2.4, 1.1, { dot: 1 }); }
}
function updatePlayer(dt) {
  P.flash = Math.max(0, P.flash - dt * 6); for (const k in P.cd) P.cd[k] = Math.max(0, P.cd[k] - dt); P.inv -= dt; P.buff -= dt; P.moving = 0; if (!P.alive) return;
  const k = Math.exp(-9 * dt); slide(P, P.kx * dt * 4, P.kz * dt * 4); P.kx *= k; P.kz *= k;
  if (P.buff > 0 && rnd() < dt * 40) glowP.add(P.x + rnd(-.4, .4), rnd(.2, 1.6), P.z + rnd(-.4, .4), 0, 2, 0, .5, .3, pick(FIRE));
  P.fury = Math.max(0, P.fury - (enemies.some(e => e.aggro) ? 0 : dt * 1.5));
  const s = P.s, sp = 4.9 * (1 + s.ms / 100) * (P.buff > 0 ? 1.15 : 1); hover = mouse.L && P.target ? hover : findHover(); if (hover && !hover.alive) hover = null;
  if (held.cleave) useSkill('cleave'); if (held.whirl && !P.act) useSkill('whirl');
  const w = wasd(); let mx = 0, mz = 0; if (w) { P.dest = null; if (!mouse.L) P.target = null; }
  // 滑鼠意圖
  if (mouse.L) { if (P.target && !P.target.alive) P.target = hover; if (!P.target && !w) { const q = aim(); if (Math.hypot(q[0] - P.x, q[1] - P.z) > .4) goTo(...q); } }
  if (P.target && !P.target.alive) P.target = null;
  const q = P.act;
  if (q) {
    q.t += dt;
    if (q.k === 'atk' || q.k === 'cleave' || q.k === 'nova') {
      if (!q.hit && q.t >= q.d * q.s) {
        q.hit = 1; if (q.k === 'atk') { strike(q); if (!mouse.L) P.target = null; }
        if (q.k === 'cleave') { sfx('boom'); quake(.25); slash(P.x, P.z, P.a, 0xffb060, 0, 1.1); for (const o of s.pow.tri ? [0, 2.094, -2.094] : [0]) { const a = P.a + o, x0 = P.x, z0 = P.z, once = new Set(); for (let i = 0; i < 5; i++) after(i * .045, () => { const l = 1.2 + i * 1.15, x = x0 + Math.sin(a) * l, z = z0 + Math.cos(a) * l; if (!lineClear(x0, z0, x, z, .05)) return; spikes(x, z, .4 + i * .2, 3 + i, rockGeo); hitArea(x, z, .95 + i * .22, 2.3, { once, kb: 3.5, stun: .5, big: 1 }); }); } }
        if (q.k === 'nova') { P.buff = 8; fireBlast(P.x, P.z, 5.2); ring(P.x, P.z, 6, 0xffb040, .6); decal(P.x, P.z, 6, 0x0a0505, .8); quake(.7); hitArea(P.x, P.z, 5.2, 3.5, { kb: 5, stun: 1, big: 1 }); sfx('roar'); }
      }
      if (q.t >= q.d) P.act = null; return;
    }
    if (q.k === 'dash') { slide(P, Math.sin(q.a) * 15 * dt, Math.cos(q.a) * 15 * dt); if (s.pow.trail && (q.n = (q.n || 0) + dt) > .06) { q.n = 0; firePool(P.x, P.z, 1.1, 3, 1); } for (const o of props) if (o.alive && o.hp === 1 && o.kind !== 'chest' && o.kind !== 'altar' && Math.hypot(o.x - P.x, o.z - P.z) < .8) hitProp(o); if (q.t >= q.d) { P.act = null; P.dest = null; } return; }
    if (q.k === 'leap') { const t = Math.min(q.t / q.d, 1); P.x = lerp(q.x0, q.tx, t); P.z = lerp(q.z0, q.tz, t); P.y = Math.sin(t * Math.PI) * 2.6; if (t >= 1) { P.y = 0; P.act = null; P.dest = null; sfx('boom'); quake(.45); ring(P.x, P.z, 3.4, 0xffd9a0, .35); spikes(P.x, P.z, 2, 8, rockGeo); burst(solidP, P.x, .2, P.z, 30, DUST, 6, 3, .9, .7, 3, 1, .6); const n = hitArea(P.x, P.z, 3, 2.4, { kb: 4, stun: 1, big: 1 }); P.fury = Math.min(100, P.fury + 15 + n * 3); } return; }
    if (q.k === 'whirl') {
      P.fury -= 20 * dt * (s.pow.whirl ? .5 : 1); if (!held.whirl || P.fury <= 0) { P.fury = Math.max(0, P.fury); P.act = null; } else {
        q.n -= dt; if (q.n <= 0) { q.n = .2 / (1 + s.as / 100); sfx('swing'); slash(P.x, P.z, q.t * 18, P.buff > 0 ? 0xff8a30 : 0xffe2b8, 0, 1, .25, spinGeo); hitArea(P.x, P.z, 2.35, .72, { kb: .7 }); }
        if (w) [mx, mz] = w; else { const [x, z] = aimPoint(), d = Math.hypot(x - P.x, z - P.z); if (d > .4) { mx = (x - P.x) / d; mz = (z - P.z) / d; } } slide(P, mx * sp * .95 * dt, mz * sp * .95 * dt); P.moving = 1; return;
      }
    }
  }
  const swing = a => { P.a = a; P.combo = game.time - (P.lastA || 0) < 1.1 ? (P.combo + 1) % 3 : 0; P.lastA = game.time; P.act = { k: 'atk', t: 0, d: .46 / (1 + s.as / 100), s: .42, n: P.combo }; };
  if (mouse.L && (keys.ShiftLeft || keys.ShiftRight)) { const [x, z] = aim(); P.dest = null; return swing(Math.atan2(x - P.x, z - P.z)); }
  if (P.target) { const t = P.target, d = Math.hypot(t.x - P.x, t.z - P.z), a = Math.atan2(t.x - P.x, t.z - P.z); if (d < 1.65 + t.r) { P.dest = null; return swing(a); } goTo(t.x, t.z); }
  if (w) [mx, mz] = w;
  else if (P.dest) { const d = Math.hypot(P.dest[0] - P.x, P.dest[1] - P.z); if (d < .12) P.dest = null; else { [mx, mz] = steer(P, ...P.dest, fieldD); const m = Math.min(1, d / (sp * dt)); mx *= m; mz *= m; } }
  if (mx || mz) {
    const ox = P.x, oz = P.z; slide(P, mx * sp * dt, mz * sp * dt); P.a += clamp(angDiff(Math.atan2(mx, mz), P.a), -16 * dt, 16 * dt); P.moving = 1;
    for (const o of props) if (o.alive) { const dx = P.x - o.x, dz = P.z - o.z, d = Math.hypot(dx, dz), m = o.r * .8 + P.r; if (d < m && d > .01) slide(P, dx / d * (m - d), dz / d * (m - d)); }
    if (Math.hypot(P.x - ox, P.z - oz) < sp * dt * .15) { P.stuck = (P.stuck || 0) + dt; if (P.stuck > .4) { P.dest = null; P.stuck = 0; } } else P.stuck = 0;
  }
}

/* ================= 動作姿勢 ================= */
const ease = t => t * t * (3 - 2 * t);
function pose(u, dt) {
  const r = u.rig, q = u.act; u.wk += ((u.moving ? 1 : 0) - u.wk) * Math.min(1, dt * 12); u.ph += dt * (u === P ? 11 : 3.2 * (u.sp || 3) * .9 + 1);
  const s = Math.sin(u.ph) * u.wk, t = game.time * 2 + u.r * 20; let aR = s * .55 + (u === P ? -.25 : 0), aL = -s * .55, by = 0, bx = r.lean + u.wk * .1, lL = s * .85, lR = -s * .85, ay = u.a, gx = 0, zR = 0;
  if (r.lean) { aR -= .5; aL -= .5; } else if (u.type === 'archer') { aL = -1.25; }
  if (q) {
    const p = clamp(q.t / q.d, 0, 1), h = q.s || .5, up = ease(Math.min(p / h, 1)), dn = ease(clamp((p - h) / .16, 0, 1)), bk = ease(clamp((p - h - .2) / .35, 0, 1));
    if (q.k === 'atk' && u === P && q.n < 2) { const f = q.n ? -1 : 1; by = f * (-1 * up + 2.1 * dn - 1.1 * bk); aR = -1.35; aL = -1.1; bx += .15; }
    else if (q.k === 'atk' && u.type === 'archer') { aL = -1.5; aR = -1.4 + .2 * up; by = -.7 * up + .7 * dn; }
    else if (q.k === 'atk' || q.k === 'cleave') { aR = lerp(-2.8 * up, .35, dn) * (1 - bk); bx += -.25 * up + .8 * dn - .55 * bk; if (r.lean || u === P || u.type === 'brute') aL = aR; }
    else if (q.k === 'whirl') { ay = u.a + q.t * 19; aR = aL = -1.45; bx = .15; lL = .5; lR = -.5; }
    else if (q.k === 'leap' || q.k === 'jump') { aR = aL = p < .75 ? -2.8 : lerp(-2.8, .3, (p - .75) * 4); lL = -.9; lR = .7; bx = p < .75 ? -.2 : .6; }
    else if (q.k === 'dash') { gx = p * 6.283; lL = lR = -1.4; aR = aL = -1; }
    else { aR = aL = lerp(-.3, -2.9, up) * (1 - bk); zR = .4 * up; bx -= .2 * up; }
  }
  if (u.stun > 0) { bx = r.lean + .3; by = Math.sin(game.time * 9) * .2; }
  if (u === P && !P.alive) { u.fall = Math.min(1, (u.fall || 0) + dt * 2.2); } else u.fall = 0;
  const g = r.g; g.position.set(u.x, u.y + (gx ? .0 : 0), u.z); g.rotation.set(0, ay, 0, 'YXZ');
  if (gx) { g.rotation.x = gx; const c = 1; g.position.y = c - Math.cos(gx) * c; g.position.x -= Math.sin(ay) * Math.sin(gx) * c; g.position.z -= Math.cos(ay) * Math.sin(gx) * c; }
  if (u.fall) { g.rotation.x = -1.5 * ease(u.fall); g.position.y = .2 * u.fall; }
  r.body.position.y = r.hip + Math.abs(Math.cos(u.ph)) * .06 * u.wk + Math.sin(t) * .012; r.body.rotation.set(bx, by, 0); r.head.rotation.set(-bx * .6, -by * .5, 0); r.armR.rotation.set(aR, 0, -zR); r.armL.rotation.set(aL, 0, zR); r.legL.rotation.x = lL; r.legR.rotation.x = lR;
  if (r.cape) r.cape.rotation.x = .12 + u.wk * .5 + Math.sin(t * 1.7) * .05 - bx * .5 + (q && q.k === 'leap' ? .9 : 0);
  const m = r.mat; if (u.flash > 0) { const f = u.flash; m.emissive.setRGB(f, f * (u === P ? .1 : .75), f * (u === P ? .05 : .55)); } else if (u === hover) m.emissive.setRGB(.2, .035, .02); else if (u.type === 'boss' && u.phase === 2) m.emissive.setRGB(.2, .05, 0); else m.emissive.setRGB(0, 0, 0);
}

/* ================= 主更新 ================= */
let camX = 53.5, camZ = 53, torchT = 0;
function step(dt) {
  game.time += dt;
  for (const l of [...later]) if ((l.t -= dt) <= 0) { later = later.filter(q => q !== l); l.f(); }
  updatePlayer(dt);
  const c = (P.z | 0) * N + (P.x | 0); if (c !== floodCell) { floodCell = c; flood(P.x | 0, P.z | 0, fieldP); for (let i = 0; i < N * N; i++) if (fieldP[i] >= 0 && fieldP[i] < 10) explored[i] = 1; }
  for (const e of [...enemies]) if (e.alive) updateEnemy(e, dt);
  updateHazards(dt); updateLoot(dt);
  if (!altarsLeft && gateMesh.position.y > -3.4) { gateMesh.position.y -= dt * 1.7; quake(.08); if (gateMesh.position.y <= -3.4) gateMesh.visible = false; }
  if (P.x < 24 && P.z > 47 && !P.seen) { P.seen = 1; toast('遺忘的藏寶室', '西側傳來沉重的腳步聲'); }
}
function visuals(dt) {
  pose(P, dt); for (const e of enemies) { const v = Math.abs(e.x - P.x) < 21 && Math.abs(e.z - P.z) < 21; e.rig.g.visible = v; if (v) pose(e, dt); else e.rig.g.position.set(e.x, e.y, e.z); }
  for (const f of [...fx]) { f.t += dt; const k = f.t / f.d; if (k >= 1) { scene.remove(f.o); if (f.o.material !== propMat) f.o.material.dispose(); fx.splice(fx.indexOf(f), 1); } else f.f(f.o, k); }
  for (const d of [...debris]) { const m = d.m; d.t -= dt; if (d.t < .8) m.position.y -= dt * .5; else if (m.position.y > d.r || d.vy > 0) { d.vy -= 15 * dt; m.position.x += d.vx * dt; m.position.y += d.vy * dt; m.position.z += d.vz * dt; m.rotation.x += d.rx * dt; m.rotation.z += d.rz * dt; if (m.position.y <= d.r) { m.position.y = d.r; if (d.vy < -2) { d.vy *= -.3; d.vx *= .5; d.vz *= .5; d.rx *= .4; d.rz *= .4; m.position.y += .01; } else d.vy = 0; } if (solid(m.position.x | 0, m.position.z | 0)) { d.vx *= -.4; d.vz *= -.4; m.position.x += d.vx * dt * 2; m.position.z += d.vz * dt * 2; } d.mat.emissive.multiplyScalar(.9); } if (d.t <= 0) { scene.remove(m); debris.splice(debris.indexOf(d), 1); } }
  for (const o of props) if (o.kind === 'altar' && o.alive) { o.c.rotation.y += dt; o.c.position.y = 1.75 + Math.sin(game.time * 2) * .1; o.m.scale.setScalar(1); if (rnd() < dt * 8) glowP.add(o.x + rnd(-.6, .6), 1, o.z + rnd(-.6, .6), 0, 1, 0, 1, .18, pick(SOUL)); }
  // 火把：只有最近的 5 支有真正的光源
  torchT -= dt; if (torchT <= 0) { torchT = .25; const n = torches.map(t => [Math.hypot(t.x - camX, t.z - camZ), t]).sort((a, b) => a[0] - b[0]).slice(0, 5).map(q => q[1]); for (const l of torchLights) if (l.src && !n.includes(l.src)) l.out = 1; for (const t of n) if (!torchLights.some(l => l.src === t)) { const l = torchLights.find(l => !l.src || (l.out && l.intensity < .1)); if (l) { l.src = t; l.out = 0; l.position.set(t.x, t.y + .3, t.z); l.color.setHex(t.c); } } }
  for (const l of torchLights) if (l.src) l.intensity += ((l.out ? 0 : (l.src.big ? 2.7 : 2.1) * (1 + Math.sin(game.time * 13 + l.src.x * 9) * .08 + Math.sin(game.time * 7.3 + l.src.z * 5) * .08)) - l.intensity) * Math.min(1, dt * 7);
  for (const t of torches) if (Math.abs(t.x - camX) < 17 && Math.abs(t.z - camZ) < 17 && rnd() < dt * (t.big ? 34 : 22)) { const w = t.big ? .24 : .07; glowP.add(t.x + rnd(-w, w), t.y, t.z + rnd(-w, w), rnd(-.15, .15), rnd(.8, 1.7), rnd(-.15, .15), rnd(.35, .7), t.big ? .55 : .36, t.c === 0xff7f35 ? pick(FIRE) : pick(SOUL), 0, -.7, .8); }
  for (const l of fxLights) { l.t = Math.max(0, l.t - dt * 3); l.intensity = l.t ** 2 * (l.i || 0); }
  if (rnd() < dt * 9) glowP.add(camX + rnd(-9, 9), rnd(.2, 3), camZ + rnd(-9, 9), rnd(-.2, .2), rnd(.1, .4), rnd(-.2, .2), rnd(2, 4), .06, pick(FIRE), 0, 0, .8);
  solidP.update(dt); glowP.update(dt);
  const e = Math.min(1, dt * 7); camX += (P.x - camX) * e; camZ += (P.z - camZ) * e; shake = Math.max(0, shake - dt * 1.9);
  const S = shake * shake * 1.1, ox = rnd(-S, S), oy = rnd(-S, S), z = zoom * (game.on ? 1 : .62), t = game.on ? 0 : Math.sin(performance.now() / 9000) * .25;
  camera.position.set(camX + (Math.cos(.785 + t) * 15.2) * z + ox, (game.on ? 16.4 : 11) * z + oy, camZ + (Math.sin(.785 + t) * 15.2) * z); camera.lookAt(camX + ox, game.on ? .7 : 0, camZ);
  heroLight.position.set(P.x + .6, 2.9 + P.y, P.z + .6); heroLight.color.setHex(P.buff > 0 ? 0xff7a30 : 0xffb778); heroLight.intensity = P.buff > 0 ? 2.4 : 1.5;
  moon.target.position.set(Math.round(camX * 4) / 4, 0, Math.round(camZ * 4) / 4); moon.position.copy(moon.target.position).add(v3.set(-9, 19, 4)); solidP.m.uniforms.k.value = glowP.m.uniforms.k.value = H * quality / (2 * Math.tan(camera.fov * Math.PI / 360));
}

/* ================= 疊加層：標籤、血條、傷害數字 ================= */
let labels = [];
const FONT = '"Noto Serif TC","Songti TC",serif';
function overlay(dt) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); if (!game.on) return; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const e of enemies) { if (e.hp >= e.max && !e.elite && e !== hover || e.type === 'boss' || !e.rig.g.visible || (!e.aggro && e !== hover)) continue; const [x, y] = project(e.x, 2.05 * e.rig.g.scale.x, e.z), w = e.elite ? 84 : 46; ctx.fillStyle = '#000c'; ctx.fillRect(x - w / 2 - 1, y - 4, w + 2, 7); ctx.fillStyle = e.elite ? '#e8a13a' : '#c0231f'; ctx.fillRect(x - w / 2, y - 3, w * clamp(e.hp / e.max, 0, 1), 5); if (e.elite || e === hover) { ctx.font = `700 14px ${FONT}`; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.fillStyle = e.elite ? '#ffd27a' : '#e0d3ba'; ctx.strokeText(e.name, x, y - (e.elite ? 32 : 15)); ctx.fillText(e.name, x, y - (e.elite ? 32 : 15)); if (e.elite) { const s = e.aff.map(a => AFFIX[a][0]).join('  '); ctx.font = `500 13px ${FONT}`; ctx.fillStyle = AFFIX[e.aff[0]][1]; ctx.strokeText(s, x, y - 15); ctx.fillText(s, x, y - 15); } } }
  for (const o of props) if (o.alive && (o === hover || (o.kind === 'altar' && o.hp < o.max))) { const [x, y] = project(o.x, o.kind === 'altar' ? 2.7 : 1.2, o.z); ctx.font = `700 14px ${FONT}`; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.fillStyle = '#c9f3f5'; ctx.strokeText(o.name, x, y); ctx.fillText(o.name, x, y); if (o.kind === 'altar') { ctx.fillStyle = '#000c'; ctx.fillRect(x - 40, y + 11, 80, 7); ctx.fillStyle = '#5fd3dc'; ctx.fillRect(x - 39, y + 12, 78 * o.hp / o.max, 5); } }
  labels = []; ctx.font = `700 14px ${FONT}`;
  for (const l of loot) { if (!l.it || l.t < .4 || Math.hypot(l.x - P.x, l.z - P.z) > 14) continue; let [x, y] = project(l.x, .7, l.z); const w = ctx.measureText(l.it.name).width + 16, h = 23; for (let i = 0; i < 12; i++) { const q = labels.find(q => Math.abs(q.x - x) < (q.w + w) / 2 && Math.abs(q.y - y) < h + 1); if (!q) break; y = q.y - h - 2; } const on = Math.abs(mouse.x - x) < w / 2 && Math.abs(mouse.y - y) < h / 2; ctx.fillStyle = on ? '#4a3527ee' : '#0b0706d0'; ctx.fillRect(x - w / 2, y - h / 2, w, h); ctx.strokeStyle = l.c; ctx.lineWidth = l.it.rar > 1 ? 1.5 : .5; ctx.strokeRect(x - w / 2, y - h / 2, w, h); ctx.fillStyle = l.c; ctx.fillText(l.it.name, x, y + .5); labels.push({ x, y, w, h, l }); }
  for (const t of [...texts]) { t.t += dt; if (t.t > 1) { texts.splice(texts.indexOf(t), 1); continue; } const [x, y] = project(t.x, t.y + Math.sqrt(t.t) * 1.3, t.z), s = t.size * (t.t < .1 ? 1.7 - t.t * 7 : 1); ctx.globalAlpha = Math.min(1, (1 - t.t) * 2.5); ctx.font = `800 ${s}px Cinzel,${FONT}`; ctx.lineWidth = 4; ctx.strokeStyle = '#120605'; ctx.strokeText(t.s, x, y); ctx.fillStyle = t.c; ctx.fillText(t.s, x, y); } ctx.globalAlpha = 1;
}

/* ================= HUD ================= */
$('slots').innerHTML = SK.map(s => `<button class="slot" data-a="${s[0]}" title="${s[2]}（${s[1]}）" aria-label="${s[2]}">${svg(s[5])}<i></i><span>${s[1]}</span>${s[0] === 'potion' ? '<em></em>' : ''}</button>`).join('');
const slotEl = Object.fromEntries([...document.querySelectorAll('.slot')].map(e => [e.dataset.a, e]));
function globe(id, k, c0, c1, t) {
  const c = $(id), s = c.clientWidth * dpr | 0; if (!s) return; if (c.width !== s) c.width = c.height = s; const g = c.getContext('2d'), m = s / 2, R = m * .84; g.clearRect(0, 0, s, s);
  let q = g.createLinearGradient(0, 0, s, s); q.addColorStop(0, '#a58c66'); q.addColorStop(.45, '#3c3027'); q.addColorStop(1, '#6d5a42'); g.fillStyle = q; g.beginPath(); g.arc(m, m, m, 0, 7); g.fill();
  g.save(); g.beginPath(); g.arc(m, m, R, 0, 7); g.clip(); g.fillStyle = '#0c0606'; g.fillRect(0, 0, s, s); const y = m + R - k * R * 2; q = g.createRadialGradient(m * .8, m * .8, 0, m, m, R); q.addColorStop(0, c0); q.addColorStop(1, c1); g.fillStyle = q; g.beginPath(); g.moveTo(0, s); for (let x = 0; x <= s; x += s / 16) g.lineTo(x, y + Math.sin(x / s * 9 + t * 2.4) * s * .013); g.lineTo(s, s); g.fill();
  q = g.createRadialGradient(m, m, R * .55, m, m, R); q.addColorStop(0, '#0000'); q.addColorStop(1, '#000c'); g.fillStyle = q; g.fillRect(0, 0, s, s); g.fillStyle = '#ffffff30'; g.beginPath(); g.ellipse(m * .75, m * .52, R * .38, R * .2, -.5, 0, 7); g.fill(); g.restore();
}
const mapC = document.createElement('canvas'); mapC.width = mapC.height = N;
function minimap() {
  const g0 = mapC.getContext('2d'), im = g0.createImageData(N, N); for (let i = 0; i < N * N; i++) if (explored[i]) im.data.set(block[i] ? [70, 58, 50, 255] : [142, 121, 94, 200], i * 4); g0.putImageData(im, 0, 0);
  const c = $('mini'), w = c.clientWidth, h = c.clientHeight; if (!w) return; if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; } const g = c.getContext('2d'), s = 2.6; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); g.imageSmoothingEnabled = false;
  const X = (x, z) => w / 2 + ((x - P.x) - (z - P.z)) * s, Y = (x, z) => h / 2 + ((x - P.x) + (z - P.z)) * s * .68; g.setTransform(s * dpr, s * .68 * dpr, -s * dpr, s * .68 * dpr, X(0, 0) * dpr, Y(0, 0) * dpr); g.drawImage(mapC, 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const dot = (x, z, r, col) => { g.fillStyle = col; g.beginPath(); g.arc(clamp(X(x, z), 5, w - 5), clamp(Y(x, z), 5, h - 5), r, 0, 7); g.fill(); }; for (const e of enemies) if (explored[(e.z | 0) * N + (e.x | 0)] && Math.hypot(e.x - P.x, e.z - P.z) < 13) dot(e.x, e.z, e.elite ? 3 : 1.8, e.elite ? '#ffb540' : '#e0362c');
  for (const o of props) if (o.kind === 'altar' && o.alive) dot(o.x, o.z, 4, '#74dbe2'); if (!altarsLeft && bossU && bossU.alive) dot(bossU.x, bossU.z, 5, '#ff4a3a'); dot(P.x, P.z, 3, '#fff');
}
let toastT = 0;
function toast(a, b) { const t = $('toast'); t.textContent = a; if (b) { const s = document.createElement('small'); s.textContent = b; t.append(s); } t.style.opacity = 1; toastT = 2.6; }
function ui() {
  $('lvn').textContent = P.lv; $('xp').firstElementChild.style.width = P.xp / xpNeed(P.lv) * 100 + '%';
  $('quest').innerHTML = game.won || !bossU || !bossU.alive ? '<b>墓穴已肅清</b>' : altarsLeft ? `<b>打開封印之門</b>摧毀靈魂祭壇 ${3 - altarsLeft} / 3` : '<b>擊敗骸骨領主</b>穿過大廳北側的門';
  if (!$('bag').classList.contains('hide')) bagUi();
}
function hud(dt) {
  const s = P.s; globe('gHp', P.hp / s.maxHp, '#e8322a', '#5c0508', game.time); globe('gFu', P.fury / 100, '#ffa63c', '#7a2a05', game.time + 2); $('tHp').textContent = `${Math.ceil(P.hp)}`; $('tFu').textContent = P.fury | 0;
  for (const k of SK) { const e = slotEl[k[0]], c = P.cd[k[0]] || 0; e.children[1].style.transform = `scaleY(${k[4] ? c / k[4] : 0})`; e.classList.toggle('off', P.fury < k[3] || (k[0] === 'potion' && !P.pot)); e.classList.toggle('on', k[0] === 'nova' ? P.buff > 0 : !!P.act && P.act.k === k[0]); } slotEl.potion.lastElementChild.textContent = P.pot;
  if (bossU) $('bosshp').style.width = clamp(bossU.hp / bossU.max, 0, 1) * 100 + '%'; const h = $('hurt'), low = P.hp < s.maxHp * .3 ? .35 + Math.sin(game.time * 5) * .1 : 0; h.style.opacity = Math.max(low, h.style.opacity - dt * 1.6); if (toastT > 0 && (toastT -= dt) <= 0) $('toast').style.opacity = 0;
}
/* 背包 */
function cell(i, slot) { return `<button class="it ${i ? 'has' : ''} ${i && i === selItem ? 'sel' : ''}" style="--c:${i ? RAR[i.rar][1] : '#3c332b'}" ${i ? `data-id="${i.id}"` : ''} aria-label="${i ? i.name : slot ? SLOTN[slot] + '（空）' : '空格'}">${i || slot ? svg(ICON[slot || i.slot]) : ''}</button>`; }
const STATN = [['dps', '每秒傷害'], ['maxHp', '生命'], ['armor', '護甲'], ['crit', '爆擊率', '%'], ['as', '攻擊速度', '%'], ['ms', '移動速度', '%'], ['leech', '擊中回復'], ['fury', '怒氣獲得', '%']];
function bagUi() {
  $('eq').innerHTML = SLOTS.map(s => cell(P.eq[s], s)).join(''); $('inv').innerHTML = [...Array(24)].map((_, i) => cell(P.bag[i])).join(''); $('st').innerHTML = STATN.map(([k, n, u = '']) => `<div>${n}<b>${P.s[k]}${u}</b></div>`).join('');
  const i = selItem; if (!i) { $('det').innerHTML = '點選裝備查看能力。雙擊或按右鍵可直接穿上。'; return; } const worn = P.eq[i.slot] === i; let h = `<h3 style="color:${RAR[i.rar][1]}">${i.name}</h3>${RAR[i.rar][0]}${SLOTN[i.slot]}，物品等級 ${i.lv}${i.min ? `<br>傷害 ${i.min} 到 ${i.max}` : i.base ? `<br>護甲 ${i.base}` : ''}`;
  for (const k in i.st) h += `<br>${AFF[k][0]} +${i.st[k]}${AFF[k][1]}`; if (i.pow) h += `<br><span class="pw">${LEG[i.slot][1]}</span>`;
  if (!worn) { const n = stats({ ...P.eq, [i.slot]: i }), d = STATN.map(([k, t, u = '']) => [n[k] - P.s[k], t, u]).filter(q => q[0]); h += '<br>換上後：' + (d.map(([v, t, u]) => `<span class="${v > 0 ? 'up' : 'dn'}">${t} ${v > 0 ? '+' : ''}${v}${u}</span>`).join('，') || '沒有變化'); h += `<div class="row"><button id="dE">裝備</button><button id="dS">分解（經驗 +${salv(i)}）</button></div>`; } $('det').innerHTML = h;
}
const salv = i => Math.round((4 + i.lv * 2) * (1 + i.rar));
const byId = id => [...P.bag, ...Object.values(P.eq)].find(i => i && i.id === +id);
function equip(i) { const k = P.bag.indexOf(i); if (k < 0) return; const old = P.eq[i.slot]; P.eq[i.slot] = i; if (old) P.bag[k] = old; else P.bag.splice(k, 1); refresh(); sfx('equip'); selItem = i; ui(); }
$('bag').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'bClose') return toggleBag(); if (b.id === 'dE') return equip(selItem); if (b.id === 'dS') { P.bag = P.bag.filter(q => q !== selItem); const x = salv(selItem); selItem = null; sfx('wood'); gainXp(x); return; } if (!b.dataset.id) return; const i = byId(b.dataset.id); if (e.detail === 2) return equip(i); selItem = i; bagUi(); });
$('bag').addEventListener('contextmenu', e => { e.preventDefault(); const b = e.target.closest('[data-id]'); if (b) equip(byId(b.dataset.id)); });
function toggleBag() { if (!game.on || !$('over').classList.contains('hide')) return; const h = $('bag').classList.toggle('hide'); $('tr').classList.toggle('hide', !h); game.pause = !h; release(); if (!h) bagUi(); }
function panel(t, p, a, fa, b, fb) { const o = $('over'); o.querySelector('h1').textContent = t; o.querySelector('p').textContent = p; if (!$('bag').classList.contains('hide')) toggleBag(); o.classList.remove('hide'); game.pause = true; release(); const go = (id, l, f) => { const e = $(id); e.textContent = l || ''; e.classList.toggle('hide', !l); e.onclick = () => { o.classList.add('hide'); game.pause = false; f(); ui(); }; }; go('bA', a, fa); go('bB', b, fb); $('bA').focus(); }
function togglePause() { if (!game.on) return; if (!$('bag').classList.contains('hide')) return toggleBag(); if ($('over').classList.contains('hide')) panel('暫停', '墓穴會等你回來。', '繼續', () => { }, '重新開始', () => reset()); else if ($('over').querySelector('h1').textContent === '暫停') $('bA').click(); }

/* ================= 輸入 ================= */
function release() { mouse.L = false; for (const k in keys) keys[k] = false; for (const k in held) held[k] = false; }
const KEY = { Digit1: 'whirl', Digit2: 'leap', Digit3: 'nova', Space: 'dash', KeyQ: 'potion' }; let ptr = null;
ov.addEventListener('pointermove', e => { if (ptr !== null && e.pointerId !== ptr) return; mouse.x = e.clientX; mouse.y = e.clientY; });
ov.addEventListener('pointerdown', e => {
  if (!game.on || game.pause) return; audioOn(); mouse.x = e.clientX; mouse.y = e.clientY; mouse.touch = e.pointerType !== 'mouse'; if (e.button === 2) { autoAim = false; held.cleave = true; useSkill('cleave'); return; } if (e.button) return; autoAim = false; ptr = e.pointerId; ov.setPointerCapture(ptr); mouse.L = true;
  const l = labels.find(l => Math.abs(l.x - mouse.x) < l.w / 2 && Math.abs(l.y - mouse.y) < l.h / 2); if (l) { mouse.L = false; P.target = null; l.l.skip = 0; goTo(l.l.x, l.l.z); return; } P.target = hover = findHover(); if (!P.target && P.alive && !e.shiftKey) goTo(...aim());   // 快速輕點也要能移動
});
addEventListener('pointerup', e => { if (e.button === 2) held.cleave = false; else if (e.pointerId === ptr) { mouse.L = false; ptr = null; } }); addEventListener('pointercancel', () => { release(); ptr = null; });
addEventListener('contextmenu', e => e.preventDefault()); addEventListener('blur', release);
ov.addEventListener('wheel', e => { e.preventDefault(); zoom = clamp(zoom * Math.exp(e.deltaY * .001), .65, 1.35); }, { passive: false });
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || !game.on) return; if (e.code === 'Escape') return togglePause(); if (e.code === 'KeyI' || e.code === 'Tab' && !game.pause) { e.preventDefault(); if (!e.repeat) toggleBag(); return; } if (e.code === 'KeyM') return $('bMute').click(); if (game.pause) return;
  keys[e.code] = true; const k = KEY[e.code]; if (k || e.code.startsWith('Arrow')) e.preventDefault(); if (k && !e.repeat) { autoAim = false; held[k] = true; useSkill(k); }
});
addEventListener('keyup', e => { keys[e.code] = false; if (KEY[e.code]) held[KEY[e.code]] = false; });
for (const k in slotEl) { const b = slotEl[k]; b.addEventListener('pointerdown', e => { e.preventDefault(); audioOn(); if (game.pause || !P.alive) return; autoAim = true; if (k === 'atk') { P.target = nearest(12); return; } held[k] = true; useSkill(k); }); for (const n of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(n, () => { held[k] = false; }); }
$('bBag').onclick = toggleBag; $('bMute').onclick = () => { muted = !muted; if (master) master.gain.value = muted ? 0 : .5; $('bMute').textContent = muted ? '聲音 關' : '聲音 開'; };
$('bStart').onclick = () => { audioOn(); begin(); };
function begin() { document.body.classList.add('playing'); game.on = true; document.activeElement.blur(); toast('灰燼墓穴', '摧毀三座靈魂祭壇，打開封印之門'); }

/* ================= 迴圈 ================= */
let last = 0, slow = 0, frames = 0, miniT = 0;
function frame(now) {
  requestAnimationFrame(frame); const raw = Math.min((now - last) / 1000, .1); last = now; const dt = Math.min(raw, .05);
  if (game.on && !game.pause) { if (hitstop > 0) hitstop -= raw; else step(dt); visuals(hitstop > 0 ? dt * .15 : dt); } else if (!game.on) visuals(dt);
  renderer.render(scene, camera); overlay(game.pause ? 0 : dt); if (game.on) { hud(dt); if ((miniT -= dt) <= 0) { miniT = .1; minimap(); } }
  frames++; slow += raw; if (slow > 2) { const fps = frames / slow; if (fps < 42 && quality > .7 && !document.hidden) { quality = Math.max(.7, quality * .82); resize(); } slow = frames = 0; }   // 太慢就自動降解析度
}
function boot(d) { reset(d); resize(); $('load').textContent = '一座地下墓穴，三座祭壇，一位不死的領主'; $('bStart').disabled = false; if (d && d.started) begin(); requestAnimationFrame(frame); }
const hot = window.claude && window.claude.hot; if (hot && hot.snapshot) hot.snapshot(saveData);
if (hot && hot.ready) hot.ready(boot); else boot(hot && hot.data || {});
