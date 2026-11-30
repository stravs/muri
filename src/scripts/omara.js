import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Electrical cabinet, TN-S, 3/N/PE 400/230 V. 1 unit = 6 cm (one 18 mm module = 0.3), wall at z = 0.
// The checkboxes in `inputs` hold the state. Wiring, top to bottom:
//   5G10 supply -> Q1 main switch (PE straight to the PE terminals, no terminals before Q1)
//   Q1 -> RCD, and a branch Q1 -> F0 (SPD type 2, 4+0) ahead of the RCD; F0 earth -> PE terminals
//   RCD -> N/L1/N/L2/N/L3 comb busbar -> F1..F6 (1P+N); F1,F4 = L1, F2,F5 = L2, F3,F6 = L3
//   F1..F6 -> N and L terminals -> outgoing 3G cables; PE terminals are bonded through the rail
//   PE -> mounting plate and (flexible) door. The cabinet lamp hangs on F2.
const W = 4.8, H = 6.4, D = 1.7;
const DOOR_OPEN = 2.15;
const LIGHTING = 1; // this circuit also turns on the cabinet lamp
const FONT = '"Sofia Sans Semi Condensed Variable", sans-serif';

/* ---------- textures ---------- */

function canvasTexture(w, h, draw, color = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Tiling noise. octaves = [[cells, weight], ...]
function noise(size, octaves, repeat) {
  const t = canvasTexture(size, size, (ctx) => {
    const img = ctx.createImageData(size, size);
    const layers = octaves.map(([n, weight]) => ({ n, weight, v: Float32Array.from({ length: n * n }, Math.random) }));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let sum = 0;
      for (const { n, weight, v } of layers) {
        const fx = (x / size) * n, fy = (y / size) * n;
        const x0 = fx | 0, y0 = fy | 0;
        const s = (f) => f * f * (3 - 2 * f);
        const tx = s(fx - x0), ty = s(fy - y0);
        const at = (a, b) => v[((b % n) * n) + (a % n)];
        sum += weight * ((at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty);
      }
      const k = (y * size + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = sum * 255;
      img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  return t;
}

function labelTexture(text) {
  return canvasTexture(512, 272, (ctx, w, h) => {
    ctx.fillStyle = '#f4f4f0';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#15191c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = text.split('|');
    let size = 112;
    const fits = () => ((ctx.font = `700 ${size}px ${FONT}`), lines.every((l) => ctx.measureText(l).width < w - 24));
    while (!fits()) size -= 2;
    lines.forEach((l, i) => ctx.fillText(l, w / 2, h / 2 + 4 + (i - (lines.length - 1) / 2) * size * 1.02));
  });
}

// Black print on device plastic; lines = [[text, px, weight], ...]
const printTexture = (w, h, lines, bg = '#dddfdb', align = 'left') => canvasTexture(w, h, (ctx) => {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#15191c';
  ctx.textAlign = align;
  let y = 0;
  for (const [text, px, weight] of lines) {
    ctx.font = `${weight} ${px}px ${FONT}`;
    ctx.fillText(text, align === 'center' ? w / 2 : 6, (y += px * 1.05) - px * 0.16);
  }
});

const warningTexture = () => canvasTexture(256, 232, (ctx) => {
  const tri = (inset) => {
    ctx.beginPath();
    ctx.moveTo(128, 8 + inset * 1.9);
    ctx.lineTo(250 - inset * 1.7, 222 - inset);
    ctx.lineTo(6 + inset * 1.7, 222 - inset);
    ctx.closePath();
    ctx.fill();
  };
  ctx.fillStyle = '#111';
  tri(0);
  ctx.fillStyle = '#f6c700';
  tri(13);
  ctx.fillStyle = '#111';
  ctx.beginPath();
  [[138, 74], [98, 146], [126, 142], [110, 182], [100, 176], [108, 206], [134, 188], [122, 186], [152, 124], [124, 129]].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.fill();
});

/* ---------- scene ---------- */

export async function start(canvas, slot, inputs, doorButton) {
  await document.fonts.load(`700 40px ${FONT}`, 'Mščž').catch(() => {});

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#bab5ac');
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.24;
  const camera = new THREE.PerspectiveCamera();

  /* materials */
  const std = (color, roughness, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const orangePeel = noise(256, [[64, 0.6], [128, 0.4]], [5, 5]);
  const mat = {
    wall: std('#c3c2bd', 0.95, 0, { bumpMap: noise(512, [[8, 0.3], [40, 0.25], [170, 0.45]], [16, 12]), bumpScale: 1.3 }),
    paint: std('#c9ccc8', 0.48, 0.05, { bumpMap: orangePeel, bumpScale: 0.6 }),
    zinc: std('#a2a8ac', 0.5, 0.75, { bumpMap: noise(256, [[10, 0.4], [60, 0.6]], [2, 3]), bumpScale: 0.1 }),
    steel: std('#c9cdd0', 0.28, 1),
    duct: std('#8f9599', 0.62),
    slot: std('#54595d', 0.8),
    plastic: std('#e6e7e3', 0.42),
    face: std('#dddfdb', 0.4),
    lever: std('#1c2126', 0.35),
    black: std('#17191b', 0.55),
    l2: std('#1b1b1c', 0.45),
    l3: std('#85898c', 0.45),
    copper: std('#b87446', 0.3, 1),
    green: std('#2f9e44', 0.45),
    yellow: std('#e0b21a', 0.45),
    rubber: std('#26292b', 0.85),
    seal: std('#26292b', 0.85),
    brown: std('#5e3418', 0.45),
    blue: std('#1c62b0', 0.45),
    earth: std('#ffffff', 0.45, 0, {
      map: (() => {
        const t = canvasTexture(8, 64, (ctx) => {
          ctx.fillStyle = '#1f8a3b';
          ctx.fillRect(0, 0, 8, 64);
          ctx.fillStyle = '#f2cf1d';
          for (let y = 0; y < 64; y += 16) ctx.fillRect(0, y, 8, 7);
        });
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
      })(),
    }),
    greyTerm: std('#9aa0a3', 0.5),
    greenTerm: std('#3f9b48', 0.5),
    yellowTerm: std('#e8c92a', 0.5),
    cable: std('#a9adae', 0.6),
  };

  const add = (parent, geo, material, x, y, z) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const box = (parent, w, h, d, material, x, y, z, r = 0.02) => add(parent, new RoundedBoxGeometry(w, h, d, 2, r), material, x, y, z);
  const cyl = (parent, r, len, material, x, y, z, axis = 'y', r2 = r) => {
    const m = add(parent, new THREE.CylinderGeometry(r, r2, len, 24), material, x, y, z);
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    return m;
  };
  const tube = (parent, points, r, material) => add(parent, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.4), 24, r, 10), material, 0, 0, 0);
  const decal = (parent, w, h, map, x, y, z, extra) => {
    const m = add(parent, new THREE.PlaneGeometry(w, h), std('#ffffff', 0.5, 0, { map, ...extra }), x, y, z);
    m.castShadow = false;
    return m;
  };
  const screw = (parent, r, x, y, z) => {
    cyl(parent, r, 0.05, mat.steel, x, y, z, 'z');
    const a = Math.random() * Math.PI;
    for (const turn of [0, Math.PI / 2]) {
      const s = add(parent, new THREE.BoxGeometry(r * 1.3, r * 0.22, 0.012), mat.black, x, y, z + 0.024);
      s.rotation.z = a + turn;
    }
  };

  /* wall */
  add(scene, new THREE.PlaneGeometry(90, 70), mat.wall, 0, 0, 0).castShadow = false;

  /* shell */
  const cab = new THREE.Group();
  scene.add(cab);
  const T = 0.07;
  box(cab, W - 0.04, H - 0.04, T, mat.paint, 0, 0, 0.06, 0.02);
  for (const s of [-1, 1]) {
    box(cab, T, H, D, mat.paint, s * (W / 2 - T / 2), 0, D / 2 + 0.03);
    box(cab, W - 0.03, T, D - 0.01, mat.paint, 0, s * (H / 2 - T / 2 - 0.006), D / 2 + 0.028);
    box(cab, 0.2, H - 0.03, 0.06, mat.paint, s * (W / 2 - 0.112), 0, D + 0.02);
    box(cab, W - 0.4, 0.2, 0.06, mat.paint, 0, s * (H / 2 - 0.112), D + 0.02);
    // rubber seal around the opening
    box(cab, 0.06, H - 0.28, 0.05, mat.seal, s * (W / 2 - 0.17), 0, D + 0.05, 0.02);
    box(cab, W - 0.3, 0.06, 0.05, mat.seal, 0, s * (H / 2 - 0.17), D + 0.05, 0.02);
  }

  /* mounting plate */
  const PZ = 0.3;
  box(cab, W - 0.5, H - 0.5, 0.05, mat.zinc, 0, 0, PZ, 0.02);
  for (const x of [-1, 1]) for (const y of [-1, 1]) screw(cab, 0.07, x * (W / 2 - 0.38), y * (H / 2 - 0.38), PZ + 0.04);

  /* wires: straight runs with rounded corners */
  const route = (points, r, material, bend = 0.07) => {
    const p = points.map((v) => new THREE.Vector3(...v));
    const path = new THREE.CurvePath();
    let from = p[0];
    for (let i = 1; i < p.length; i++) {
      const prev = p[i - 1], here = p[i], next = p[i + 1];
      if (!next) { path.add(new THREE.LineCurve3(from, here)); break; }
      const k = Math.min(bend, prev.distanceTo(here) / 2, here.distanceTo(next) / 2);
      const a = here.clone().lerp(prev, k / prev.distanceTo(here));
      const b = here.clone().lerp(next, k / here.distanceTo(next));
      path.add(new THREE.LineCurve3(from, a));
      path.add(new THREE.QuadraticBezierCurve3(a, here, b));
      from = b;
    }
    return add(cab, new THREE.TubeGeometry(path, Math.ceil(path.getLength() * 30), r, 12), material, 0, 0, 0);
  };
  const MM = { 1.5: 0.025, 2.5: 0.03, 6: 0.039, 10: 0.05 }; // insulated core radius by mm²
  const RZ = PZ + 0.12; // devices sit here
  const WZ = RZ + 0.36; // terminal openings
  const PHASES = [mat.blue, mat.brown, mat.l2, mat.l3]; // N L1 L2 L3

  /* DIN rails */
  const rail = (y) => {
    box(cab, W - 0.55, 0.35, 0.03, mat.steel, 0, y, PZ + 0.09, 0.01);
    for (const s of [-1, 1]) box(cab, W - 0.55, 0.05, 0.08, mat.steel, 0, y + s * 0.15, PZ + 0.1, 0.01);
  };
  const ROW1 = 1.97, ROW2 = 0.38, ROW3 = -1.28, TERM = -2.55;
  [ROW1, ROW2, ROW3, TERM].forEach(rail);

  /* modular devices */
  const M = 0.3, DH = 1.06;
  const print = (g, w, h, lines, x, y, z, bg, align) => decal(g, w, h, printTexture(Math.round(w * 800), Math.round(h * 800), lines, bg, align), x, y, z);
  function device(x, y, poles, { top, bottom, title, lever: lw, leverX = 0 }) {
    const g = new THREE.Group();
    g.position.set(x, y, RZ);
    cab.add(g);
    box(g, poles * M - 0.008, DH, 0.56, mat.plastic, 0, 0, 0.28, 0.015);
    box(g, poles * M - 0.008, 0.56, 0.2, mat.plastic, 0, 0, 0.64, 0.015);
    for (let i = 0; i < poles; i++) {
      const px = (i - (poles - 1) / 2) * M;
      if (i) {
        box(g, 0.008, DH - 0.02, 0.01, mat.slot, px - M / 2, 0, 0.558, 0.002);
        for (const v of [-1, 1]) box(g, 0.008, 0.11, 0.01, mat.slot, px - M / 2, v * 0.222, 0.738, 0.002);
      }
      for (const [v, marks] of [[1, top], [-1, bottom]]) {
        if (!marks[i]) continue;
        cyl(g, 0.078, 0.02, mat.black, px, v * 0.4, 0.556, 'z');
        cyl(g, 0.06, 0.02, mat.steel, px, v * 0.4, 0.562, 'z');
        add(g, new THREE.BoxGeometry(0.1, 0.016, 0.012), mat.black, px, v * 0.4, 0.572).rotation.z = 0.4 + i * 0.7 + v;
        box(g, 0.2, 0.02, 0.2, mat.black, px, v * (DH / 2 - 0.006), 0.36, 0.005);
        print(g, 0.1, 0.06, [[marks[i], 46, 700]], px, v * 0.248, 0.744, '#e6e7e3', 'center');
      }
    }
    if (title) print(g, poles * M - 0.06, 0.085, title, 0, 0.172, 0.746, '#e6e7e3');
    let lever;
    if (lw) {
      box(g, lw + 0.02, 0.2, 0.06, mat.black, leverX, -0.07, 0.72, 0.01);
      lever = new THREE.Group();
      lever.position.set(leverX, -0.07, 0.68);
      lever.rotation.x = -0.36;
      g.add(lever);
      box(lever, lw, 0.12, 0.24, mat.lever, 0, 0, 0.14, 0.03);
    }
    return { g, lever };
  }
  const N4 = { top: ['N', '1', '3', '5'], bottom: ['N', '2', '4', '6'] };
  const pole4 = (x) => [0, 1, 2, 3].map((i) => x + (i - 1.5) * M);

  const QX = -0.75, SX = 0.95;
  device(QX, ROW1, 4, { ...N4, title: [['Q1   40 A   400 V~', 58, 700]], lever: 1.1 });
  const rcd = device(QX, ROW2, 4, { ...N4, title: [['RCD   40 A   30 mA   A', 58, 700]], lever: 0.5, leverX: 0.28 });
  box(rcd.g, 0.14, 0.14, 0.06, mat.yellow, -0.36, -0.04, 0.755, 0.02);
  print(rcd.g, 0.07, 0.08, [['T', 60, 800]], -0.36, -0.04, 0.7865, '#e0b21a', 'center');
  const spd = device(SX, ROW2, 4, { top: ['N', 'L1', 'L2', 'L3'], bottom: ['', '⏚', '', ''], title: [['F0   SPD T2   4+0', 58, 700]] });
  for (const x of pole4(0)) {
    box(spd.g, M - 0.03, 0.2, 0.06, mat.duct, x, -0.04, 0.74, 0.015);
    add(spd.g, new THREE.PlaneGeometry(0.1, 0.06), mat.green, x, -0.04, 0.7715).castShadow = false;
  }

  /* supply 5G10: sheath, four cores into Q1, PE past everything to the PE terminals */
  const PEX = [1.76, 1.9, 2.04]; // PE terminals: SPD, supply, bonding
  cyl(cab, 0.15, 0.24, mat.black, QX, H / 2 - 0.14, 0.55);
  pole4(QX).forEach((x, i) => {
    const sx = QX + (i - 2) * 0.055;
    tube(cab, [[sx, H / 2 - 0.24, 0.55 + (i % 2) * 0.06], [sx + (x - sx) * 0.12, 2.86, 0.62], [x - (x - sx) * 0.08, 2.64, WZ], [x, 2.54, WZ], [x, 2.46, WZ]], MM[10], PHASES[i]);
  });
  route([[QX + 0.12, H / 2 - 0.24, 0.6], [QX + 0.12, 2.82, 0.66], [PEX[1], 2.82, 0.66], [PEX[1], -2.1, 0.66], [PEX[1], -2.22, WZ], [PEX[1], TERM + 0.2, WZ]], MM[10], mat.earth);

  /* Q1 -> RCD straight down; Q1 -> F0 branch in front */
  const q = pole4(QX), sp = pole4(SX);
  q.forEach((x, i) => {
    route([[x - 0.035, ROW1 - DH / 2 + 0.04, WZ], [x - 0.035, ROW1 - DH / 2 - 0.1, WZ], [x, ROW2 + DH / 2 + 0.12, WZ], [x, ROW2 + DH / 2 - 0.04, WZ]], MM[10], PHASES[i]);
    const level = 1.04 + i * 0.1;
    route([[x + 0.06, ROW1 - DH / 2 + 0.04, WZ], [x + 0.06, level, WZ + 0.12], [sp[i], level, WZ + 0.12], [sp[i], ROW2 + DH / 2 - 0.04, WZ]], MM[6], PHASES[i]);
  });
  /* F0 -> PE, shortest way */
  route([[sp[1], ROW2 - DH / 2 + 0.04, WZ], [sp[1], -0.32, WZ], [PEX[0], -0.32, WZ], [PEX[0], TERM + 0.2, WZ]], MM[6], mat.earth);

  /* RCD -> comb busbar (through the first N, L1, L2, L3 terminals) */
  const group = (i) => -1.65 + i * 0.6;
  const feed = [group(0) - 0.15, group(0) + 0.15, group(1) + 0.15, group(2) + 0.15];
  q.forEach((x, i) => {
    const level = -0.27 - i * 0.12;
    const bottom = ROW2 - DH / 2 + 0.04, end = ROW3 + DH / 2 - 0.04;
    route(Math.abs(x - feed[i]) < 0.01 ? [[x, bottom, WZ], [x, end, WZ]] : [[x, bottom, WZ], [x, level, WZ], [feed[i], level, WZ], [feed[i], end, WZ]], MM[10], PHASES[i]);
  });
  const combY = ROW3 + DH / 2 + 0.1;
  box(cab, 12 * M, 0.13, 0.13, mat.greyTerm, -0.15, combY, RZ + 0.2, 0.015);
  for (let i = 0; i < 12; i++) box(cab, 0.07, 0.12, 0.03, mat.copper, -0.15 + (i - 5.5) * M, combY - 0.1, RZ + 0.2, 0.004);

  /* F1..F6, 1P+N, with their terminals and outgoing cables */
  const pickable = [];
  box(cab, 12 * M, 0.33, 0.02, mat.plastic, -0.15, -2.06, RZ + 0.56, 0.008);
  for (const x of [-1.9, 1.6]) box(cab, 0.05, 0.1, 0.56, mat.plastic, x, -2.06, RZ + 0.27, 0.01);

  const terminal = (x, main, stripe) => {
    box(cab, 0.15, 0.46, 0.42, main, x, TERM, PZ + 0.3, 0.015);
    if (stripe) box(cab, 0.153, 0.15, 0.425, stripe, x, TERM, PZ + 0.3, 0.015);
    for (const s of [-1, 1]) {
      cyl(cab, 0.045, 0.02, mat.black, x, TERM + s * 0.15, PZ + 0.51, 'z');
      cyl(cab, 0.034, 0.02, mat.steel, x, TERM + s * 0.15, PZ + 0.515, 'z');
    }
  };
  const TZ = PZ + 0.4;

  const circuits = inputs.map((input, i) => {
    const light = i === LIGHTING || i > 3; // B10 on 3G1.5, the rest B16 on 3G2.5
    const r = MM[light ? 1.5 : 2.5];
    const gx = group(i);
    const { g, lever } = device(gx, ROW3, 2, { top: ['N', '1'], bottom: ['N', '2'], title: [[`F${i + 1}   ${light ? 'B10' : 'B16'}`, 60, 800]], lever: 0.4, leverX: -0.04 });
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.72, 0.1), mat.black);
    proxy.visible = false; // still hit by the raycaster
    proxy.position.set(gx, ROW3 - 0.32, RZ + 0.8);
    proxy.userData.input = input;
    pickable.push(proxy);

    // contact position window: green = off, red = on
    const flag = std('#2f9e44', 0.5);
    const flagMesh = add(g, new THREE.PlaneGeometry(0.07, 0.1), flag, 0.24, -0.04, 0.7445);
    flagMesh.castShadow = false;

    const label = decal(cab, 0.57, 0.3, labelTexture(input.dataset.label), gx, -2.06, RZ + 0.5715);
    label.castShadow = false;

    const cores = [[gx - 0.15, gx - 0.17, mat.blue], [gx + 0.15, gx, mat.brown], [null, gx + 0.17, mat.earth]];
    terminal(cores[0][1], mat.blue);
    terminal(cores[1][1], mat.greyTerm);
    terminal(cores[2][1], mat.greenTerm, mat.yellowTerm);
    cores.forEach(([from, to, m], k) => {
      if (from !== null) route([[from, ROW3 - DH / 2 + 0.04, WZ], [from, -1.95, WZ - 0.02], [to, -2.2, TZ], [to, TERM + 0.2, TZ]], r, m, 0.1);
      tube(cab, [[to, TERM - 0.2, TZ], [to, TERM - 0.29, TZ], [gx + (k - 1) * 0.045, TERM - 0.44, TZ - 0.04], [gx + (k - 1) * 0.03, TERM - 0.56, TZ - 0.04]], r, m);
    });

    if (i < 5) box(cab, 0.08, 0.38, 0.34, mat.plastic, gx + 0.3, TERM, PZ + 0.26, 0.015);

    const cz = TZ - 0.04;
    const cr = light ? 0.075 : 0.088;
    cyl(cab, cr, 0.14, mat.cable, gx, -H / 2 + 0.12, cz);
    cyl(scene, 0.15, 0.16, mat.black, gx, -H / 2 - 0.02, cz);
    cyl(scene, 0.13, 0.16, mat.black, gx, -H / 2 - 0.16, cz, 'y', 0.112);
    tube(scene, [[gx, -H / 2 - 0.1, cz], [gx, -H / 2 - 0.28, cz], [gx, -H / 2 - 0.46, cz - 0.14], [gx, -H / 2 - 0.56, 0.2], [gx, -H / 2 - 0.57, -0.1]], cr, mat.cable);
    cyl(scene, cr + 0.05, 0.03, mat.rubber, gx, -H / 2 - 0.57, 0.01, 'z');

    return { input, lever, flag: flagMesh, angle: 0.36 };
  });

  /* PE terminals and bonding */
  PEX.forEach((x) => terminal(x, mat.greenTerm, mat.yellowTerm));
  box(cab, 0.1, 0.4, 0.36, mat.plastic, -2.02, TERM, PZ + 0.26, 0.02);
  tube(cab, [[PEX[2], TERM - 0.2, TZ], [PEX[2], TERM - 0.32, TZ], [2.0, -2.84, TZ - 0.15], [1.9, -2.84, PZ + 0.08]], MM[6], mat.earth);
  cyl(cab, 0.075, 0.06, mat.steel, 1.9, -2.84, PZ + 0.05, 'z');
  // flexible door bond, redrawn while the door moves
  const doorBond = new THREE.Mesh(new THREE.BufferGeometry(), mat.earth);
  doorBond.castShadow = true;
  cab.add(doorBond);
  function drawDoorBond() {
    const end = door.localToWorld(new THREE.Vector3(-0.42, -2.1, -0.06));
    const near = door.localToWorld(new THREE.Vector3(-0.42, -2.35, -0.25));
    doorBond.geometry.dispose();
    doorBond.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(PEX[2], TERM + 0.2, WZ), new THREE.Vector3(PEX[2], TERM + 0.36, WZ + 0.02),
      new THREE.Vector3(2.16, -2.2, 1.15), new THREE.Vector3(2.2, -2.55, 1.55), near, end,
    ], false, 'catmullrom', 0.5), 48, MM[6], 10);
  }

  /* supply cable on the wall */
  cyl(scene, 0.24, 0.18, mat.black, QX, H / 2 + 0.03, 0.55);
  cyl(scene, 0.17, 0.2, mat.black, QX, H / 2 + 0.2, 0.55, 'y', 0.22);
  tube(scene, [[QX, H / 2 + 0.1, 0.55], [QX, H / 2 + 0.32, 0.55], [QX, H / 2 + 0.52, 0.42], [QX, H / 2 + 0.6, 0.2], [QX, H / 2 + 0.61, -0.1]], 0.16, mat.black);
  cyl(scene, 0.22, 0.03, mat.rubber, QX, H / 2 + 0.61, 0.01, 'z');

  /* lamp cable 3G1.5 from the F2 terminals */
  route([[-1.5, H / 2 - 0.14, D - 0.36], [-2.02, H / 2 - 0.14, D - 0.36], [-2.02, H / 2 - 0.14, 0.62], [-2.06, 2.6, 0.62], [-2.06, -2.12, 0.62]], 0.05, mat.plastic);
  [[-0.17, mat.blue, -2.25], [0, mat.brown, -2.2], [0.17, mat.earth, -2.15]].forEach(([dx, m, level]) => {
    const x = group(LIGHTING) + dx + 0.04;
    route([[-2.06, -2.06, 0.62], [-2.06, level, 0.62], [x, level, 0.62], [x, TERM + 0.2, TZ]], 0.02, m, 0.04);
  });

  /* cabinet lamp */
  const tubeMat = std('#e9ecec', 0.3, 0, { emissive: '#fff1d6', emissiveIntensity: 0 });
  box(cab, 3.2, 0.12, 0.16, mat.plastic, 0, H / 2 - 0.15, D - 0.3, 0.02);
  box(cab, 3, 0.06, 0.1, tubeMat, 0, H / 2 - 0.22, D - 0.3, 0.03);
  const lamps = [-1.1, 0, 1.1].map((x) => {
    const l = new THREE.PointLight('#ffe6bd', 0, 9, 1.6);
    l.position.set(x, H / 2 - 0.42, D - 0.25);
    scene.add(l);
    return l;
  });

  /* door, hinged on the right */
  const door = new THREE.Group();
  door.position.set(W / 2, 0, D + 0.1);
  cab.add(door);
  box(door, W + 0.06, H + 0.06, 0.05, mat.paint, -W / 2, 0, 0.03, 0.02);
  for (const s of [-1, 1]) {
    box(door, 0.025, H + 0.05, 0.1, mat.paint, -W / 2 + s * (W / 2 + 0.015), 0, -0.02, 0.008);
    box(door, W + 0.02, 0.025, 0.1, mat.paint, -W / 2, s * (H / 2 + 0.015), -0.02, 0.008);
    cyl(scene, 0.07, 0.5, mat.steel, W / 2 + 0.05, s * 2.2, D + 0.08);
  }
  decal(door, 0.95, 0.86, warningTexture(), -W / 2, 1.5, 0.058, { transparent: true, alphaTest: 0.5 });
  cyl(door, 0.17, 0.06, mat.steel, -W + 0.36, 0, 0.07, 'z');
  cyl(door, 0.1, 0.05, mat.black, -W + 0.36, 0, 0.09, 'z');
  box(door, 0.16, 0.04, 0.03, mat.steel, -W + 0.36, 0, 0.115, 0.01);
  // outside plate: builder, id, system
  decal(door, 1.9, 0.46, printTexture(1088, 263, [[doorButton.dataset.plate, 68, 700], ['R1     TN-S     3/N/PE ~', 72, 600], ['400/230 V     50 Hz', 72, 600]], '#d4d6d3'), -W / 2, 0.45, 0.0585, { roughness: 0.3, metalness: 0.6 });
  cyl(door, 0.06, 0.05, mat.steel, -0.42, -2.1, -0.03, 'z');
  // document pocket (wiring diagram) on the inside
  box(door, 2.6, 1.9, 0.14, mat.duct, -W / 2, -0.9, -0.1, 0.03);
  box(door, 2.2, 1.5, 0.02, mat.plastic, -W / 2, -0.35, -0.04, 0.005);

  /* light */
  const sun = new THREE.DirectionalLight('#ffeed8', 1.75);
  sun.position.set(-8, 8.5, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.001;
  sun.shadow.normalBias = 0.035;
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 34 });
  scene.add(sun);

  /* ---------- merge everything that never moves on its own: few draw calls ---------- */
  function mergeStatic(root, skip) {
    root.updateWorldMatrix(true, true);
    const inverse = root.matrixWorld.clone().invert();
    const byMaterial = new Map();
    (function walk(o) {
      if (skip.has(o)) return;
      if (o.isMesh) byMaterial.set(o.material, [...(byMaterial.get(o.material) ?? []), o]);
      o.children.forEach(walk);
    })(root);
    for (const [material, meshes] of byMaterial) {
      if (meshes.length < 2) continue;
      const geo = mergeGeometries(meshes.map((m) => {
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        return g.applyMatrix4(inverse.clone().multiply(m.matrixWorld));
      }));
      add(root, geo, material, 0, 0, 0);
      meshes.forEach((m) => { m.removeFromParent(); m.geometry.dispose(); });
    }
  }
  mergeStatic(door, new Set());
  mergeStatic(scene, new Set([door, doorBond, ...circuits.flatMap((c) => [c.lever, c.flag])]));

  /* ---------- layout: the cabinet fills `slot`, the wall fills the canvas ---------- */
  const seal = scene.children.find((o) => o.material === mat.seal);

  const DIST = 19;
  camera.position.set(-0.9, 0.35, DIST);
  camera.lookAt(0, 0, 0.6);
  camera.near = DIST - 8;
  camera.far = DIST + 5;
  function resize() {
    const c = canvas.getBoundingClientRect(), a = slot.getBoundingClientRect();
    const px = Math.min(a.width / (W + 0.55), a.height / (H + 1.5)); // pixels per unit
    renderer.setPixelRatio(Math.min(Math.max(devicePixelRatio, 1.5), 2));
    renderer.setSize(c.width, c.height, false);
    camera.aspect = c.width / c.height;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(c.height / px / 2 / (DIST - D)));
    const dx = a.left + a.width / 2 - c.left - c.width / 2;
    const dy = a.top + a.height / 2 - c.top - c.height / 2;
    camera.setViewOffset(c.width, c.height, -dx, -dy, c.width, c.height);
    camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera); // same frame, so resizing never flashes
  }

  /* ---------- state + loop: draws only while something moves ---------- */
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let open = false, doorAngle = 0, lampLevel = 0, frame = 0, last = 0;

  function invalidate() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    let moving = false;
    const ease = (v, to, speed) => {
      if (calm || Math.abs(to - v) < 0.002) return to;
      moving = true;
      return v + (to - v) * (1 - Math.exp(-speed * dt));
    };
    doorAngle = ease(doorAngle, open ? DOOR_OPEN : 0, 3.2);
    const shadows = door.rotation.y !== doorAngle || circuits.some((c) => c.angle !== (c.input.checked ? -0.36 : 0.36));
    if (door.rotation.y !== doorAngle || !doorBond.geometry.attributes.position) {
      door.rotation.y = doorAngle;
      seal.visible = doorAngle > 0.005; // hidden behind the shut door
      door.updateWorldMatrix(true, false);
      drawDoorBond();
    }
    for (const c of circuits) {
      const on = c.input.checked;
      c.angle = ease(c.angle, on ? -0.36 : 0.36, 22);
      c.lever.rotation.x = c.angle;
      c.flag.material.color.set(on ? '#d0342c' : '#2f9e44');
    }
    lampLevel = ease(lampLevel, inputs[LIGHTING].checked ? 1 : 0, 14);
    lamps.forEach((l) => (l.intensity = lampLevel * 5));
    tubeMat.emissiveIntensity = lampLevel * 4;
    if (shadows) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    frame = moving ? requestAnimationFrame(tick) : 0;
  }

  function setDoor(v) {
    open = v;
    doorButton.textContent = v ? doorButton.dataset.close : doorButton.dataset.open;
    invalidate();
  }
  doorButton.addEventListener('click', () => setDoor(!open));
  inputs.forEach((i) => i.addEventListener('change', () => setDoor(true)));

  /* ---------- pointer ---------- */
  pickable.forEach((m) => m.updateMatrixWorld());
  const ray = new THREE.Raycaster();
  function hit(e) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
    const first = ray.intersectObjects([door, ...pickable], true)[0];
    for (let o = first?.object; o; o = o.parent) {
      if (o === door) return door;
      if (o.userData.input) return o.userData.input;
    }
  }
  canvas.addEventListener('click', (e) => {
    const h = hit(e);
    if (h === door) setDoor(!open);
    else h?.click();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') canvas.style.cursor = hit(e) ? 'pointer' : '';
  });

  drawDoorBond();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  observer.observe(slot);
  invalidate();
  doorButton.hidden = false;
  setTimeout(() => setDoor(true), calm ? 0 : 700);
}
