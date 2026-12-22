'use strict';
// 地圖、材質、模型。遊戲規則在 game.js。

const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const pick = a => a[Math.random() * a.length | 0];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
let seed = 7;                                   // 場景擺設用固定亂數，每次長得一樣
const sr = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };
const lin = hex => new THREE.Color(hex).convertSRGBToLinear();

/* ---------- 地圖 ---------- */
const N = 64;
const floor = new Uint8Array(N * N), block = new Uint8Array(N * N);
// [x0, z0, x1, z1]，鏡頭從 +x+z 方向看，畫面上方是 -x-z
const ROOMS = {
  start: [48, 47, 59, 58], ante: [29, 46, 43, 58], hall: [23, 23, 43, 42],
  east: [48, 23, 60, 37], north: [45, 4, 60, 17], west: [3, 27, 17, 42],
  vault: [4, 47, 14, 57], boss: [19, 2, 40, 17],
};
const HALLS = [[43, 51, 48, 55], [34, 42, 38, 46], [43, 30, 48, 34], [52, 17, 56, 23], [17, 33, 23, 37], [8, 42, 11, 47], [14, 51, 29, 54], [30, 17, 34, 23]];
const GATE = { x0: 30, x1: 34, z: 20 };
for (const [a, b, c, d] of [...Object.values(ROOMS), ...HALLS]) for (let z = b; z < d; z++) for (let x = a; x < c; x++) floor[z * N + x] = 1;
const isFloor = (x, z) => x >= 0 && z >= 0 && x < N && z < N && floor[z * N + x] === 1;
const solid = (x, z) => !isFloor(x, z) || block[z * N + x] > 0;
const TALL = 3.2, STUB = .4;
function wallH(x, z) {
  if (isFloor(x, z)) return 0;
  let near = false;
  for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (isFloor(x + i, z + j)) near = true;
  if (!near) return -1;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if ((i || j) && isFloor(x - i, z - j)) return STUB;  // 會擋住鏡頭的牆做成矮牆
  return TALL;
}

/* ---------- 程序化石材 ---------- */
function stoneTex(rows, cols, base, vary, px = 512) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = px; return c; };
  const c = mk(), b = mk(), g = c.getContext('2d'), h = b.getContext('2d');
  g.fillStyle = '#0c0a0a'; g.fillRect(0, 0, px, px); h.fillStyle = '#000'; h.fillRect(0, 0, px, px);
  const rh = px / rows;
  for (let r = 0; r < rows; r++) {
    const w = px / cols, off = (r % 2) * w / 2;
    for (let i = -1; i <= cols; i++) {
      const x = i * w + off, y = r * rh, gap = px / 170, k = ((i + cols) % cols) * 7 + r * 13;
      const v = Math.sin(k * 12.9) * vary, l = base[2] + v;
      g.fillStyle = `hsl(${base[0] + Math.sin(k) * 10},${base[1]}%,${l}%)`;
      g.fillRect(x + gap, y + gap, w - gap * 2, rh - gap * 2);
      g.fillStyle = 'rgba(255,240,220,.09)'; g.fillRect(x + gap, y + gap, w - gap * 2, gap * 1.5);
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x + gap, y + rh - gap * 3, w - gap * 2, gap * 2);
      const e = 150 + v * 6 | 0;
      h.fillStyle = `rgb(${e},${e},${e})`; h.fillRect(x + gap * 1.4, y + gap * 1.4, w - gap * 2.8, rh - gap * 2.8);
    }
  }
  for (let i = 0; i < 15; i++) {                 // 裂縫
    let x = sr(0, px), y = sr(0, px), a = sr(0, 6.28);
    for (const q of [g, h]) { q.strokeStyle = 'rgba(0,0,0,.55)'; q.lineWidth = px / 400; q.beginPath(); q.moveTo(x, y); }
    for (let j = 0; j < 7; j++) { a += sr(-.7, .7); x += Math.cos(a) * px / 34; y += Math.sin(a) * px / 34; g.lineTo(x, y); h.lineTo(x, y); }
    g.stroke(); h.stroke();
  }
  for (const q of [g, h]) {
    const im = q.getImageData(0, 0, px, px), d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const p = i / 4, X = p % px, Y = p / px | 0;
      const n = (Math.random() - .5) * 22 + 9 * Math.sin(X / px * 12.566 + 2 * Math.sin(Y / px * 12.566)) * Math.cos(Y / px * 18.85);
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    q.putImageData(im, 0, 0);
  }
  const t = new THREE.CanvasTexture(c), u = new THREE.CanvasTexture(b);
  for (const q of [t, u]) { q.wrapS = q.wrapT = THREE.RepeatWrapping; q.anisotropy = 8; }
  t.encoding = THREE.sRGBEncoding;
  return { map: t, bumpMap: u };
}
function radialTex(stops, px = 128) {
  const c = document.createElement('canvas'); c.width = c.height = px;
  const g = c.getContext('2d'), q = g.createRadialGradient(px / 2, px / 2, 0, px / 2, px / 2, px / 2);
  stops.forEach(([o, s]) => q.addColorStop(o, s)); g.fillStyle = q; g.fillRect(0, 0, px, px);
  return new THREE.CanvasTexture(c);
}
function splatTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#fff';
  for (let i = 0; i < 46; i++) {
    const a = rnd(6.28), d = rnd() ** 1.6 * 54, r = lerp(17, 2, d / 54) * rnd(.5, 1.1);
    g.beginPath(); g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, 7); g.fill();
  }
  return new THREE.CanvasTexture(c);
}

/* ---------- 幾何工具：把多個基本形合成一個帶頂點色的網格 ---------- */
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (a, b, h, s = 7) => new THREE.CylinderGeometry(a, b, h, s);
const ball = (r, d = 1) => new THREE.IcosahedronGeometry(r, d);
const cone = (r, h, s = 6) => new THREE.ConeGeometry(r, h, s);
const tor = (r, t, a = 6.283) => new THREE.TorusGeometry(r, t, 5, 12, a);
function build(parts) {
  const pos = [], nor = [], col = [], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler();
  for (const [geo, color, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    M.compose(new THREE.Vector3(...p), Q.setFromEuler(E.set(...r)), new THREE.Vector3(...s));
    g.applyMatrix4(M); g.computeVertexNormals();
    const c = lin(color), a = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < a.length; i++) { pos.push(a[i]); nor.push(n[i]); }
    for (let i = 0; i < a.length; i += 3) col.push(c.r, c.g, c.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85, metalness: .05 });
const charMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .62, metalness: .22 });

/* ---------- 角色模型。面向 +z，右手在 -x ---------- */
const BONE = 0xcfc09c, BONE2 = 0x9c8c6a, STEEL = 0x9aa2ab, DARK = 0x3b3a40, RUST = 0x7a5138, LEATH = 0x553522, SKIN = 0xb9835a, GOLD = 0xc99a3f, RED = 0x86181a;
const boneArm = (sign, extra = []) => [[cyl(.05, .04, .36), BONE, [0, -.17, 0]], [ball(.065, 0), BONE2, [0, -.35, 0]], [cyl(.04, .05, .34), BONE, [0, -.42, .15], [1.3, 0, 0]], [box(.1, .06, .1), BONE2, [0, -.46, .33]], ...extra];
const boneLeg = [[cyl(.06, .05, .4), BONE, [0, -.2, 0]], [ball(.07, 0), BONE2, [0, -.4, 0]], [cyl(.05, .04, .38), BONE, [0, -.6, 0]], [box(.11, .07, .24), BONE2, [0, -.8, .05]]];
const ribs = [[cyl(.05, .05, .56), BONE2, [0, .28, -.06]], [box(.34, .13, .2), BONE2, [0, 0, 0]], ...[.2, .31, .42, .52].map((y, i) => [tor(.19 + i * .016, .027, 5.2), BONE, [0, y, 0], [1.57, 0, 2.1], [1, .74, 1]])];
const skull = [[ball(.17), BONE, [0, .17, 0], [0, 0, 0], [1, 1.05, 1.1]], [box(.17, .1, .15), BONE, [0, .04, .08]], [box(.075, .075, .05), 0x120c0a, [-.065, .17, .16]], [box(.075, .075, .05), 0x120c0a, [.065, .17, .16]], [box(.15, .018, .02), 0x241a12, [0, .035, .158]]];
const eyes = (x, y, z, r) => [[ball(r, 0), 0xffffff, [-x, y, z]], [ball(r, 0), 0xffffff, [x, y, z]]];
const blade = (len, w, color, y = -.46, z = .34) => [[cyl(.03, .03, .3), LEATH, [0, y, z], [1.35, 0, 0]], [box(.26, .05, .06), GOLD, [0, y + .03, z + .16]], [box(w, .035, len), color, [0, y + .12 + len * .1, z + .17 + len / 2], [-.22, 0, 0]], [cone(w * .5, .2, 4), color, [0, y + .12 + len * .215, z + .24 + len], [1.35, 0, 0], [1, 1, .4]]];

const MODELS = {
  hero: {
    hip: .92, sh: [.37, .56], neck: .68,
    torso: [[box(.44, .22, .3), LEATH, [0, .03, 0]], [cyl(.34, .24, .5, 8), SKIN, [0, .36, 0], [0, .39, 0], [1, 1, .72]], [box(.46, .07, .33), GOLD, [0, .13, 0]], [box(.12, .13, .05), STEEL, [0, .13, .17]],
      [box(.1, .62, .04), LEATH, [0, .38, .225], [0, 0, .75]], [box(.1, .62, .04), LEATH, [0, .38, -.225], [0, 0, .75]], [cyl(.4, .33, .16, 9), 0x6d5a48, [0, .61, 0], [0, 0, 0], [1, 1, .8]],
      [box(.24, .42, .05), RED, [0, -.2, .17], [-.1, 0, 0]], [box(.24, .4, .05), RED, [0, -.2, -.17], [.1, 0, 0]], [box(.12, .3, .26), DARK, [-.24, -.1, 0], [0, 0, -.16]], [box(.12, .3, .26), DARK, [.24, -.1, 0], [0, 0, .16]]],
    head: [[ball(.17), SKIN, [0, .16, .01]], [box(.2, .15, .1), 0x4b2a17, [0, .06, .12]], [cone(.09, .2, 5), 0x4b2a17, [0, -.05, .14], [3.1, 0, 0]], [new THREE.SphereGeometry(.2, 9, 5, 0, 6.3, 0, 1.6), DARK, [0, .19, 0]], [cyl(.205, .205, .05, 9), GOLD, [0, .2, 0]], [box(.045, .15, .05), GOLD, [0, .14, .19]],
      [cone(.065, .3, 6), BONE, [-.27, .3, 0], [0, 0, .85]], [cone(.065, .3, 6), BONE, [.27, .3, 0], [0, 0, -.85]], [cone(.045, .22, 6), BONE, [-.38, .47, 0], [0, 0, .1]], [cone(.045, .22, 6), BONE, [.38, .47, 0], [0, 0, -.1]]],
    armL: [[ball(.17), DARK, [.03, .02, 0], [0, 0, 0], [1.1, .8, 1.1]], [cone(.05, .2, 5), STEEL, [.12, .17, 0], [0, 0, -.5]], [cyl(.1, .08, .36), SKIN, [0, -.17, 0]], [cyl(.075, .095, .32), LEATH, [0, -.4, .14], [1.2, 0, 0]], [ball(.085, 0), SKIN, [0, -.46, .31]]],
    armR: [[ball(.17), DARK, [-.03, .02, 0], [0, 0, 0], [1.1, .8, 1.1]], [cone(.05, .2, 5), STEEL, [-.12, .17, 0], [0, 0, .5]], [cyl(.1, .08, .36), SKIN, [0, -.17, 0]], [cyl(.075, .095, .32), LEATH, [0, -.4, .14], [1.2, 0, 0]], [ball(.085, 0), SKIN, [0, -.46, .31]]],
    weapon: [[cyl(.032, .032, 1.35), LEATH, [0, -.36, .72], [1.36, 0, 0]], [cyl(.05, .05, .1), GOLD, [0, -.22, 1.34], [1.36, 0, 0]], [cyl(.36, .36, .05, 12), STEEL, [0, -.02, 1.2], [0, 0, 1.57], [.8, 1, 1]], [cyl(.24, .24, .075, 10), DARK, [0, -.1, 1.2], [0, 0, 1.57]], [cone(.09, .34, 5), STEEL, [0, -.55, 1.2], [3.14, 0, 0]], [cone(.05, .22, 5), STEEL, [0, -.2, 1.5], [1.36, 0, 0]]],
    leg: .15, legs: [[cyl(.13, .1, .42), LEATH, [0, -.2, 0]], [cyl(.1, .09, .38), DARK, [0, -.58, 0]], [cyl(.125, .11, .1), 0x6d5a48, [0, -.44, 0]], [box(.17, .12, .32), DARK, [0, -.84, .05]]],
    cape: [[box(.62, .95, .04), 0x6a1214, [0, -.48, 0]], [box(.5, .2, .04), 0x540d10, [.03, -1, 0], [0, 0, .08]]],
  },
  skel: {
    hip: .84, sh: [.25, .5], neck: .6, leg: .1, legs: boneLeg, torso: [...ribs, [box(.3, .3, .03), 0x3d2b22, [0, -.17, .1], [-.1, 0, .05]]], head: [...skull, [new THREE.SphereGeometry(.195, 8, 4, 0, 6.3, 0, 1.35), RUST, [0, .2, -.01]]],
    armL: boneArm(1, [[cyl(.3, .3, .05, 8), RUST, [.06, -.4, .3], [1.45, 0, 0]], [ball(.09, 0), DARK, [.06, -.39, .35]]]), armR: boneArm(-1, blade(.75, .1, 0x8d7a68)), eyes: eyes(.065, .17, .18, .032), ec: 0xff5a28,
  },
  archer: {
    hip: .84, sh: [.25, .5], neck: .6, leg: .1, legs: boneLeg, torso: [...ribs, [cyl(.08, .06, .5), LEATH, [.12, .4, -.2], [0, 0, -.4]], [box(.4, .22, .3), 0x3a4338, [0, .52, -.02]]], head: [...skull, [cone(.25, .34, 7), 0x3a4338, [0, .27, -.05], [-.25, 0, 0]]],
    armL: boneArm(1, [[tor(.42, .025, 2.6), LEATH, [0, -.46, .2], [0, -1.57, -1.3]], [cyl(.006, .006, .8, 3), BONE, [0, -.46, .3]]]), armR: boneArm(-1), eyes: eyes(.065, .17, .18, .032), ec: 0x7dff5a,
  },
  ghoul: {
    hip: .56, sh: [.27, .4], neck: .42, leg: .15, lean: .55, torso: [[ball(.29), 0x7d3f46, [0, .26, -.04], [0, 0, 0], [1.05, .95, 1]], [ball(.2), 0x67323b, [0, .02, 0]], ...[0, 1, 2].map(i => [cone(.045, .18, 4), BONE2, [0, .16 + i * .16, -.31 + i * .02], [-1.2, 0, 0]])],
    head: [[ball(.17), 0x8d4a4d, [0, .08, .1], [0, 0, 0], [1, .9, 1.2]], [box(.2, .06, .16), 0x35110f, [0, -.02, .22]], [cone(.05, .26, 5), BONE2, [-.13, .27, .05], [0, 0, .4]], [cone(.05, .26, 5), BONE2, [.13, .27, .05], [0, 0, -.4]], ...[-.06, 0, .06].map(x => [cone(.018, .08, 4), BONE, [x, .0, .3], [3.14, 0, 0]])],
    armL: null, armR: [[cyl(.08, .06, .36), 0x7d3f46, [0, -.16, .03]], [cyl(.06, .05, .34), 0x67323b, [0, -.36, .18], [.9, 0, 0]], ...[-.05, 0, .05].map(x => [cone(.022, .2, 4), BONE, [x, -.5, .38], [1.9, 0, 0]])],
    legs: [[cyl(.1, .07, .3), 0x67323b, [0, -.13, .04], [-.4, 0, 0]], [cyl(.06, .05, .3), 0x5c2c34, [0, -.37, .05], [.35, 0, 0]], [box(.13, .06, .24), 0x5c2c34, [0, -.52, .06]]], eyes: eyes(.075, .12, .27, .03), ec: 0xffd23c,
  },
  brute: {
    hip: .9, sh: [.56, .72], neck: .82, leg: .25, torso: [[ball(.5), 0x68705a, [0, .5, -.03], [0, 0, 0], [1.12, 1, .9]], [ball(.44), 0x7c8068, [0, .16, .06], [0, 0, 0], [1.05, .85, 1]], [box(.8, .14, .7), LEATH, [0, -.05, .02]], [box(.04, .6, .04), 0x35110f, [.08, .4, .47], [-.15, 0, .3]], ...[.25, .4, .55].map(y => [box(.18, .03, .04), 0x1c1512, [.08 - (y - .4) * .3, y, .475 - (y - .4) * .16], [0, 0, .3]]), [box(.5, .5, .05), 0x4b3a2c, [0, -.24, .35], [-.1, 0, 0]]],
    head: [[ball(.2), 0x7c8068, [0, .1, .08]], [box(.26, .1, .2), 0x5b614c, [0, 0, .15]], [box(.3, .2, .06), DARK, [0, .16, .25]]],
    armL: [[ball(.24), 0x68705a, [.03, 0, 0]], [cyl(.18, .14, .5), 0x7c8068, [.04, -.28, 0]], [cyl(.14, .19, .44), 0x68705a, [.04, -.6, .16], [.9, 0, 0]], [ball(.2, 0), 0x7c8068, [.04, -.74, .36]]],
    armR: [[ball(.24), 0x68705a, [-.03, 0, 0]], [cyl(.18, .14, .5), 0x7c8068, [-.04, -.28, 0]], [cyl(.14, .19, .44), 0x68705a, [-.04, -.6, .16], [.9, 0, 0]], [cyl(.045, .045, 1), LEATH, [-.04, -.66, .7], [1.4, 0, 0]], [box(.4, .5, .34), 0x5e5b5c, [-.04, -.56, 1.2], [-.17, 0, 0]], [box(.44, .1, .38), RUST, [-.04, -.56, 1.2], [-.17, 0, 0]]],
    legs: [[cyl(.21, .16, .46), 0x5b614c, [0, -.2, 0]], [cyl(.15, .17, .4), 0x4b3a2c, [0, -.6, 0]], [box(.27, .14, .42), 0x2e241c, [0, -.83, .07]]], eyes: eyes(.07, .18, .29, .03), ec: 0xff3020,
  },
  boss: {
    hip: .84, sh: [.36, .54], neck: .62, leg: .13, legs: [...boneLeg, [cyl(.1, .08, .34), DARK, [0, -.62, .02]], [ball(.1, 0), GOLD, [0, -.42, .04]]],
    torso: [...ribs, [cyl(.3, .2, .3, 8), DARK, [0, .46, 0], [0, 0, 0], [1, 1, .75]], [box(.1, .3, .05), GOLD, [0, .45, .22]], [box(.42, .1, .3), GOLD, [0, .02, 0]], [box(.26, .62, .04), 0x41204d, [0, -.32, .15], [-.08, 0, 0]], [ball(.09, 0), 0x74dbe2, [0, .36, .2]]],
    head: [...skull, [cyl(.2, .18, .1, 8), GOLD, [0, .3, 0]], ...[0, 1, 2, 3, 4, 5].map(i => [cone(.045, i % 2 ? .18 : .28, 4), GOLD, [Math.sin(i * 1.047) * .18, .44, Math.cos(i * 1.047) * .18]])],
    armL: boneArm(1, [[ball(.2), DARK, [.04, .04, 0], [0, 0, 0], [1.1, .8, 1.1]], [cone(.06, .3, 5), GOLD, [.12, .23, 0], [0, 0, -.4]], [cone(.05, .22, 5), GOLD, [.22, .12, 0], [0, 0, -.9]]]),
    armR: boneArm(-1, [[ball(.2), DARK, [-.04, .04, 0], [0, 0, 0], [1.1, .8, 1.1]], [cone(.06, .3, 5), GOLD, [-.12, .23, 0], [0, 0, .4]], [cone(.05, .22, 5), GOLD, [-.22, .12, 0], [0, 0, .9]], [cyl(.035, .035, 1.2), DARK, [0, -.34, .75], [1.4, 0, 0]], [ball(.2), DARK, [0, -.23, 1.34]], ...[[0, .3, 0, 0], [0, -.3, 0, 3.14], [.3, 0, 0, -1.57], [-.3, 0, 0, 1.57]].map(([x, y, z, r]) => [cone(.07, .26, 4), STEEL, [x, -.23 + y, 1.34], [0, 0, r]]), [cone(.07, .26, 4), STEEL, [0, -.2, 1.63], [1.57, 0, 0]]]),
    cape: [[box(.8, 1.05, .04), 0x35183f, [0, -.52, 0]], [box(.2, .3, .04), 0x35183f, [-.24, -1.12, 0], [0, 0, .1]], [box(.18, .22, .04), 0x35183f, [.2, -1.1, 0], [0, 0, -.12]]], eyes: eyes(.065, .17, .185, .042), ec: 0x5cf0ff,
  },
};
MODELS.ghoul.armL = MODELS.ghoul.armR;
const geoCache = {};
function makeRig(type, scale = 1) {
  const m = MODELS[type];
  const G = geoCache[type] || (geoCache[type] = Object.fromEntries(['torso', 'head', 'armL', 'armR', 'legs', 'cape', 'eyes', 'weapon'].filter(k => m[k]).map(k => [k, build(m[k])])));
  const g = new THREE.Group(), body = new THREE.Group(), mat = charMat.clone();
  const mesh = (geo, parent, x, y, z, mt = mat) => { const o = new THREE.Mesh(geo, mt); o.position.set(x, y, z); o.castShadow = mt === mat; parent.add(o); return o; };
  body.position.y = m.hip; g.add(body);
  const r = { g, body, mat, hip: m.hip, lean: m.lean || 0 };
  r.torso = mesh(G.torso, body, 0, 0, 0);
  r.head = mesh(G.head, body, 0, m.neck, m.lean ? .12 : 0);
  r.armL = mesh(G.armL, body, m.sh[0], m.sh[1], 0); r.armR = mesh(G.armR, body, -m.sh[0], m.sh[1], 0);
  r.legL = mesh(G.legs, g, m.leg, m.hip, 0); r.legR = mesh(G.legs, g, -m.leg, m.hip, 0);
  if (G.cape) r.cape = mesh(G.cape, body, 0, m.neck - .06, -.25);
  if (G.weapon) { r.wmat = charMat.clone(); r.weapon = mesh(G.weapon, r.armR, 0, 0, 0, r.wmat); r.weapon.castShadow = true; }
  if (G.eyes) mesh(G.eyes, r.head, 0, 0, 0, new THREE.MeshBasicMaterial({ color: m.ec }));
  g.scale.setScalar(scale);
  return r;
}

/* ---------- 場景 ---------- */
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030203); scene.fog = new THREE.Fog(0x030203, 23, 40);
scene.add(new THREE.HemisphereLight(0x53659a, 0x2a1a14, .5));
const moon = new THREE.DirectionalLight(0x7f9ce0, .55);
moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048); moon.shadow.bias = -.0012; moon.shadow.normalBias = .03;
Object.assign(moon.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 45 });
scene.add(moon, moon.target);
const heroLight = new THREE.PointLight(0xffb778, 1.5, 12, 1.6); scene.add(heroLight);
const torchLights = [...Array(5)].map(() => { const l = new THREE.PointLight(0xff7f35, 0, 11, 1.7); scene.add(l); return l; });
const fxLights = [...Array(2)].map(() => { const l = new THREE.PointLight(0xff9a40, 0, 11, 1.6); l.t = 0; scene.add(l); return l; });
const glowTex = radialTex([[0, 'rgba(255,255,255,1)'], [.3, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]);
function halo(color, x, y, z, s, op = .5) {
  const o = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: op, fog: false }));
  o.position.set(x, y, z); o.scale.setScalar(s); return o;
}

const torches = [];       // {x,y,z,color}
let gateMesh;
function buildDungeon() {
  const quad = (o, a, b, c, d, n, uv) => { o.p.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) o.n.push(...n); for (const i of [0, 1, 2, 0, 2, 3]) o.u.push(...uv[i]); };
  const F = { p: [], n: [], u: [] }, W = { p: [], n: [], u: [] }, C = { p: [], n: [], u: [] };
  for (let z = -1; z <= N; z++) for (let x = -1; x <= N; x++) {
    if (isFloor(x, z)) { quad(F, [x, 0, z], [x, 0, z + 1], [x + 1, 0, z + 1], [x + 1, 0, z], [0, 1, 0], [[x / 6, z / 6], [x / 6, (z + 1) / 6], [(x + 1) / 6, (z + 1) / 6], [(x + 1) / 6, z / 6]]); continue; }
    const h = wallH(x, z); if (h < 0) continue;
    quad(C, [x, h, z], [x, h, z + 1], [x + 1, h, z + 1], [x + 1, h, z], [0, 1, 0], [[x / 3, z / 3], [x / 3, (z + 1) / 3], [(x + 1) / 3, (z + 1) / 3], [(x + 1) / 3, z / 3]]);
    const side = (nx, nz, a, b, n, u) => { let l = wallH(nx, nz); if (l < 0) l = -2; if (l >= h) return; quad(W, [a[0], h, a[1]], [a[0], l, a[1]], [b[0], l, b[1]], [b[0], h, b[1]], n, [[u / 3, h / 3], [u / 3, l / 3], [(u + 1) / 3, l / 3], [(u + 1) / 3, h / 3]]); };
    side(x, z + 1, [x, z + 1], [x + 1, z + 1], [0, 0, 1], x); side(x + 1, z, [x + 1, z + 1], [x + 1, z], [1, 0, 0], -z);
    side(x, z - 1, [x + 1, z], [x, z], [0, 0, -1], -x); side(x - 1, z, [x, z], [x, z + 1], [-1, 0, 0], z);
  }
  const mesh = (o, m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(o.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(o.u, 2));
    const q = new THREE.Mesh(g, m); q.receiveShadow = true; scene.add(q); return q;
  };
  mesh(F, new THREE.MeshStandardMaterial({ ...stoneTex(7, 5, [22, 8, 23], 5, 1024), bumpScale: .05, roughness: .74, metalness: .08 }));
  const brick = stoneTex(8, 4, [16, 11, 24], 6);
  mesh(W, new THREE.MeshStandardMaterial({ ...brick, bumpScale: .06, roughness: .85 })).castShadow = true;
  mesh(C, new THREE.MeshStandardMaterial({ ...brick, color: lin(0x6b6263), bumpScale: .04, roughness: .95 })).castShadow = true;

  const P = [];                                   // 靜態擺設全部合併成一個網格
  const add = (x, z, parts, ry = 0, s = 1) => { const e = new THREE.Euler(0, ry, 0); for (const [g, c, p = [0, 0, 0], r = [0, 0, 0], k = [1, 1, 1]] of parts) { const v = new THREE.Vector3(...p).multiplyScalar(s).applyEuler(e), q = new THREE.Quaternion().setFromEuler(e).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...r))), o = new THREE.Euler().setFromQuaternion(q); P.push([g, c, [x + v.x, v.y, z + v.z], [o.x, o.y, o.z], k.map(i => i * s)]); } };
  const ST = 0x6a615c, ST2 = 0x4e4745;
  // 牆上火把與旗幟
  const wallDeco = (x, z, ry, i) => {
    const s = Math.sin(ry), c = Math.cos(ry);
    if (i % 2 === 0) {
      add(x, z, [[box(.16, .4, .08), DARK, [0, 1.7, .05]], [cyl(.05, .04, .5), LEATH, [0, 1.85, .22], [.35, 0, 0]], [cyl(.13, .07, .16), DARK, [0, 2.08, .3]]], ry);
      torches.push({ x: x + s * .32, y: 2.25, z: z + c * .32, c: 0xff7f35 });
    } else add(x, z, [[cyl(.03, .03, 1.1), GOLD, [0, 2.75, .1], [0, 0, 1.57]], [box(.86, 1.5, .03), 0x5d1115, [0, 1.98, .1]], [box(.2, .85, .02), 0x9c7a3c, [0, 2.05, .125]], [box(.52, .18, .02), 0x9c7a3c, [0, 2.2, .125]], [cone(.6, .35, 4), 0x5d1115, [0, 1.07, .1], [3.14, .785, 0], [1, 1, .035]]], ry);
  };
  for (const [a, b, c, d] of [...Object.values(ROOMS), ...HALLS]) {
    let i = 0; for (let x = a + 1; x < c; x += 3) if (wallH(x, b - 1) === TALL) wallDeco(x + .5, b, 0, i++);
    i = 0; for (let z = b + 1; z < d; z += 3) if (wallH(a - 1, z) === TALL) wallDeco(a, z + .5, Math.PI / 2, i++);
  }
  // 石柱：擋路
  const pillar = (x, z, h) => {
    block[z * N + x] = 1;
    add(x + .5, z + .5, [[box(1, .3, 1), ST2, [0, .15, 0]], [cyl(.36, .4, h, 10), ST, [0, .3 + h / 2, 0]], [cyl(.42, .42, .1, 10), ST2, [0, .6, 0]], ...(h > 2 ? [[box(.96, .28, .96), ST2, [0, .42 + h, 0]]] : [[cone(.34, .5, 5), ST, [.05, h + .4, 0], [0, 0, .5]], [ball(.3, 0), ST2, [.85, .2, .5]], [ball(.2, 0), ST, [.6, .13, -.7]]])], 0);
  };
  for (const [x, z, h] of [[27, 27, 2.7], [33, 26, .7], [38, 27, 2.7], [27, 32, 1.1], [38, 32, 2.7], [27, 38, 2.7], [33, 38, 2.7], [38, 38, .8], [33, 49, 2.6], [38, 49, 2.6], [33, 54, .8], [38, 54, 2.6], [23, 6, 2.7], [35, 6, 2.7], [23, 12, 2.7], [35, 12, 1], [48, 8, 2.6], [56, 8, .9], [48, 13, 1], [56, 13, 2.6]]) pillar(x, z, h);
  // 石棺
  const tomb = (x, z, ry, open) => {
    const w = Math.abs(Math.sin(ry)) > .5 ? 2 : 1, d = 3 - w;
    for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) block[(z + j) * N + x + i] = 1;
    add(x + w / 2, z + d / 2, [[box(1.05, .2, 2.1), ST2, [0, .1, 0]], [box(.9, .55, 1.9), ST, [0, .45, 0]], ...(open ? [[box(.64, .1, 1.6), 0x0c0908, [0, .7, 0]], [box(.92, .14, 1.95), ST2, [.62, .42, .1], [0, .15, -1.05]], [ball(.13, 0), BONE, [0, .78, -.5]]] : [[box(.98, .15, 2), ST2, [0, .79, 0]], [box(.4, .14, 1.4), ST, [0, .91, .05]], [ball(.17), ST, [0, .94, -.7]]])], ry);
  };
  tomb(50, 26, 0, 1); tomb(56, 26, 0, 0); tomb(50, 33, 0, 0); tomb(6, 30, 0, 0); tomb(12, 30, 0, 1); tomb(6, 37, 0, 1); tomb(12, 38, 0, 0); tomb(51, 5, Math.PI / 2, 0); tomb(5, 53, 0, 0); tomb(57, 33, 0, 1);
  // 火盆
  const brazier = (x, z, c = 0xff7f35) => { block[z * N + x] = 1; add(x + .5, z + .5, [[cyl(.09, .28, .8), DARK, [0, .4, 0]], [cyl(.4, .2, .3, 8), DARK, [0, .92, 0]], [cyl(.34, .34, .06, 8), 0x2a0d06, [0, 1.06, 0]], [tor(.4, .035), GOLD, [0, 1.06, 0], [1.57, 0, 0]]]); torches.push({ x: x + .5, y: 1.2, z: z + .5, c, big: 1 }); };
  brazier(30, 30); brazier(35, 35); brazier(29, 24, 0x49cfe0); brazier(35, 24, 0x49cfe0); brazier(26, 4, 0x49cfe0); brazier(33, 4, 0x49cfe0); brazier(20, 15); brazier(38, 15); brazier(57, 56); brazier(49, 56);
  // 王座
  for (let x = 28; x < 31; x++) for (let z = 2; z < 4; z++) block[z * N + x] = 1;
  add(29.5, 3, [[box(3, .3, 2.2), ST2, [0, .15, 0]], [box(1.5, .5, 1.2), ST, [0, .55, 0]], [box(1.6, 2.6, .3), ST2, [0, 1.6, -.6]], [cone(.35, .9, 4), ST, [-.65, 3.2, -.6]], [cone(.35, .9, 4), ST, [.65, 3.2, -.6]], [cone(.4, 1.3, 4), ST, [0, 3.4, -.6]], [box(.3, .8, 1.1), ST, [-.8, .9, .05]], [box(.3, .8, 1.1), ST, [.8, .9, .05]], [ball(.2), BONE, [-.8, 1.42, .5]], [ball(.2), BONE, [.8, 1.42, .5]], [box(1.1, .1, 1), 0x5d1115, [0, .84, .1]]]);
  // 地面碎骨、石塊、蠟燭
  for (let i = 0; i < 260; i++) {
    const x = sr(1, N - 1), z = sr(1, N - 1); if (solid(x | 0, z | 0)) continue;
    const k = sr(), ry = sr(0, 6.28);
    if (k < .4) add(x, z, [[ball(.11, 0), ST, [0, .05, 0]], [ball(.07, 0), ST2, [.2, .03, .1]], [ball(.06, 0), ST, [-.12, .03, .18]]], ry, sr(.7, 1.6));
    else if (k < .8) add(x, z, [[ball(.12), BONE2, [0, .1, 0]], [cyl(.025, .025, .5), BONE2, [.25, .03, .1], [1.57, 0, .5]], [cyl(.025, .025, .4), BONE2, [-.1, .03, .28], [1.57, 0, 1.6]], [tor(.13, .018, 3), BONE2, [-.25, .02, -.1], [.3, 0, 0]]], ry);
    else if (solid(x - 1 | 0, z | 0) || solid(x | 0, z - 1 | 0)) { add(x, z, [[cyl(.05, .06, .24), 0xd8c9a0, [0, .12, 0]], [cyl(.045, .055, .14), 0xd8c9a0, [.14, .07, .05]], [cyl(.04, .05, .34), 0xd8c9a0, [.02, .17, .15]]], ry); for (const [a, h] of [[0, .3], [.15, .4]]) scene.add(halo(0xffa040, x + a * Math.sin(ry), h, z + a * Math.cos(ry), .32, .9)); }
  }
  const pm = new THREE.Mesh(build(P), propMat); pm.castShadow = pm.receiveShadow = true; scene.add(pm);
  for (const t of torches) scene.add(halo(t.c, t.x, t.y + .1, t.z, t.big ? 3 : 2.2, .42));
  // 封印之門
  const bars = [[box(4, .24, .24), DARK, [0, 2.3, 0]], [box(4, .16, .2), DARK, [0, 1.1, 0]], [ball(.26, 0), 0x74dbe2, [0, 1.15, .1]]];
  for (let i = 0; i < 9; i++) bars.push([cyl(.06, .06, 2.7, 6), 0x55525a, [-1.8 + i * .45, 1.35, 0]], [cone(.09, .25, 5), 0x55525a, [-1.8 + i * .45, 2.8, 0]]);
  gateMesh = new THREE.Mesh(build(bars), propMat); gateMesh.castShadow = true; gateMesh.position.set(32, 0, GATE.z + .5); gateMesh.add(halo(0x49cfe0, 0, 1.15, .3, 2, .6)); scene.add(gateMesh);
}

/* ---------- 可破壞物件 ---------- */
const PROPS = {
  barrel: { r: .38, hp: 1, geo: () => build([[cyl(.3, .27, .45, 9), 0x6d4526, [0, .67, 0], [0, .35, 0]], [cyl(.27, .3, .45, 9).rotateX(Math.PI), 0x6d4526, [0, .225, 0], [0, .35, 0]], [cyl(.32, .32, .07, 9), DARK, [0, .45, 0]], [cyl(.3, .3, .05, 9), DARK, [0, .82, 0]], [cyl(.3, .3, .05, 9), DARK, [0, .1, 0]]]) },
  urn: { r: .3, hp: 1, geo: () => build([[ball(.26), 0x7a4a34, [0, .32, 0], [0, 0, 0], [1, 1.1, 1]], [cyl(.18, .1, .2, 8), 0x8d5a40, [0, .64, 0]], [cyl(.17, .2, .1, 8), 0x5c3626, [0, .05, 0]], [tor(.25, .02), GOLD, [0, .38, 0], [1.57, 0, 0]]]) },
  chest: { r: .6, hp: 1, geo: () => build([[box(1.1, .5, .7), 0x5b3519, [0, .25, 0]], [cyl(.35, .35, 1.1, 10), 0x6d4120, [0, .5, 0], [0, 0, 1.57]], [box(.1, .56, .74), GOLD, [-.4, .28, 0]], [box(.1, .56, .74), GOLD, [.4, .28, 0]], [cyl(.37, .37, .1, 10), GOLD, [-.4, .5, 0], [0, 0, 1.57]], [cyl(.37, .37, .1, 10), GOLD, [.4, .5, 0], [0, 0, 1.57]], [box(.2, .24, .08), GOLD, [0, .5, .37]]]) },
  altar: { r: .8, hp: 6, geo: () => build([[cyl(.85, 1, .25, 8), 0x3f3a40, [0, .12, 0]], [cyl(.5, .7, .6, 8), 0x55505a, [0, .5, 0]], [cyl(.72, .5, .18, 8), 0x3f3a40, [0, .88, 0]], ...[0, 1, 2, 3].map(i => [cone(.1, .7, 4), BONE2, [Math.sin(i * 1.57 + .78) * .68, 1.2, Math.cos(i * 1.57 + .78) * .68], [Math.cos(i * 1.57 + .78) * -.3, 0, Math.sin(i * 1.57 + .78) * .3]])]) },
};
const crystalGeo = new THREE.OctahedronGeometry(.34, 0).scale(.8, 1.5, .8);
