import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Modern insulated (class II) plastic distribution board, 2 x 12 modules, wiring behind the cover.
// 1 unit = 6 cm (one 18 mm module = 0.3), wall at z = 0. The checkboxes in `inputs` hold the state.
//   top row:    Q1 main switch, RCD, F0 surge protection (4 modules each)
//   bottom row: F1..F6, 1P+N (2 modules each)
// Q1 off = no power: room light and box lamp go out, the page switches to night.
const W = 4.5, H = 3.9, D = 1;
const DOOR_OPEN = 2.15;
const LIGHTING = 1; // this circuit also turns on the box lamp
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

function labelTexture(text, size, bg) {
  return canvasTexture(512, 272, (ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#15191c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = text.split('|');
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

// Double square: class II, protective insulation
const classTwoTexture = () => canvasTexture(128, 128, (ctx) => {
  ctx.fillStyle = '#f3f3f0';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#15191c';
  ctx.lineWidth = 9;
  ctx.strokeRect(10, 10, 108, 108);
  ctx.strokeRect(36, 36, 56, 56);
});

/* ---------- scene ---------- */

export async function start(canvas, slot, inputs, doorButton, nightButton, power) {
  await document.fonts.load(`700 40px ${FONT}`, 'Mščž').catch(() => {});

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#bab5ac');
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.03).texture;
  room.dispose();
  pmrem.dispose();
  scene.environmentIntensity = 0.24;
  const camera = new THREE.PerspectiveCamera();

  /* materials */
  const std = (color, roughness, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const mat = {
    wall: std('#c3c2bd', 0.95, 0, { bumpMap: noise(512, [[8, 0.3], [40, 0.25], [170, 0.45]], [16, 12]), bumpScale: 1.3 }),
    shell: std('#f3f3f0', 0.38),
    cover: std('#e9eae7', 0.5),
    device: std('#d5d8d8', 0.42),
    inside: std('#3a3f43', 0.8),
    lever: std('#22282d', 0.32),
    grey: std('#8d9498', 0.45),
    green: std('#2f9e44', 0.45),
    yellow: std('#e0b21a', 0.45),
  };

  const add = (parent, geo, material, x, y, z) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const box = (parent, w, h, d, material, x, y, z, r = 0.02) => add(parent, new RoundedBoxGeometry(w, h, d, 2, r), material, x, y, z);
  const decal = (parent, w, h, map, x, y, z, extra) => {
    const m = add(parent, new THREE.PlaneGeometry(w, h), std('#ffffff', 0.5, 0, { map, ...extra }), x, y, z);
    m.castShadow = false;
    return m;
  };
  const print = (parent, w, h, lines, x, y, z, bg, align) => decal(parent, w, h, printTexture(Math.round(w * 800), Math.round(h * 800), lines, bg, align), x, y, z);

  /* moulded parts: rounded rectangle with optional cut-outs, soft edges */
  const roundRect = (path, w, h, r, x = 0, y = 0) => {
    path.moveTo(x - w / 2 + r, y - h / 2);
    path.lineTo(x + w / 2 - r, y - h / 2);
    path.absarc(x + w / 2 - r, y - h / 2 + r, r, -Math.PI / 2, 0);
    path.lineTo(x + w / 2, y + h / 2 - r);
    path.absarc(x + w / 2 - r, y + h / 2 - r, r, 0, Math.PI / 2);
    path.lineTo(x - w / 2 + r, y + h / 2);
    path.absarc(x - w / 2 + r, y + h / 2 - r, r, Math.PI / 2, Math.PI);
    path.lineTo(x - w / 2, y - h / 2 + r);
    path.absarc(x - w / 2 + r, y - h / 2 + r, r, Math.PI, Math.PI * 1.5);
    return path;
  };
  const moulded = (parent, w, h, r, z0, z1, material, { holes = [], bevel = 0.03, x = 0 } = {}) => {
    const shape = roundRect(new THREE.Shape(), w, h, r);
    shape.holes = holes.map(([hw, hh, hr, hy]) => roundRect(new THREE.Path(), hw, hh, hr, 0, hy));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0 - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 4, curveSegments: 12 });
    return add(parent, toCreasedNormals(geo, 0.3), material, x, 0, z0 + bevel);
  };

  /* wall */
  add(scene, new THREE.PlaneGeometry(90, 70), mat.wall, 0, 0, 0).castShadow = false;

  /* box: back, cover with two windows, rim */
  const ROW1 = 0.8, ROW2 = -0.75;
  const M = 0.3, WINDOW = 12 * M + 0.04;
  const COVER = 0.6; // front face of the cover
  const R = 0.2;
  moulded(scene, W - 0.1, H - 0.1, R, 0, 0.3, mat.inside, { bevel: 0.01 });
  moulded(scene, W, H, R, 0, D, mat.shell, { holes: [[W - 0.24, H - 0.24, R - 0.08, 0]] });
  moulded(scene, W - 0.22, H - 0.22, R - 0.08, 0.5, COVER, mat.cover, { holes: [[WINDOW, 0.62, 0.03, ROW1], [WINDOW, 0.62, 0.03, ROW2]], bevel: 0.015 });

  /* device fronts in the windows */
  function device(x, y, poles, { title, lever: lw, leverX = 0, width = poles * M }) {
    const g = new THREE.Group();
    g.position.set(x, y, 0);
    scene.add(g);
    box(g, width - 0.012, 0.58, 0.5, mat.device, 0, 0, 0.48, 0.02);
    print(g, width - 0.08, 0.085, title, 0, 0.2, 0.732, '#d5d8d8');
    let lever;
    if (lw) {
      box(g, lw + 0.04, 0.26, 0.03, mat.inside, leverX, -0.07, 0.722, 0.012);
      lever = new THREE.Group();
      lever.position.set(leverX, -0.07, 0.66);
      lever.rotation.x = -0.36;
      g.add(lever);
      box(lever, lw, 0.12, 0.22, mat.lever, 0, 0, 0.12, 0.035);
    }
    return { g, lever };
  }
  const tag = (x, y, w, map) => decal(scene, w, 0.3, map, x, y - 0.53, COVER + 0.003);

  const q1 = device(-1.2, ROW1, 4, { title: [['Q1   40 A   400 V~', 58, 700]], lever: 1 });
  const rcd = device(0, ROW1, 4, { title: [['RCD   40 A   30 mA   A', 58, 700]], lever: 0.5, leverX: 0.26 });
  box(rcd.g, 0.15, 0.15, 0.05, mat.yellow, -0.34, -0.07, 0.74, 0.02);
  print(rcd.g, 0.07, 0.08, [['T', 60, 800]], -0.34, -0.07, 0.767, '#e0b21a', 'center');
  const spd = device(1.2, ROW1, 4, { title: [['F0   SPD T2', 58, 700]] });
  for (const x of [-0.45, -0.15, 0.15, 0.45]) {
    box(spd.g, M - 0.04, 0.24, 0.04, mat.grey, x, -0.07, 0.732, 0.015);
    add(spd.g, new THREE.PlaneGeometry(0.11, 0.06), mat.green, x, -0.07, 0.754).castShadow = false;
  }
  [['Q1', -1.2], ['RCD', 0], ['F0', 1.2]].forEach(([text, x]) => (tag(x, ROW1, 0.57, labelTexture(text, 120, '#e9eae7')).castShadow = false));

  /* boxes the pointer can hit */
  const pickable = [];
  const pick = (x, y, w, input) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.05, 0.1), mat.inside);
    m.position.set(x, y - 0.2, 0.85);
    m.userData.input = input;
    pickable.push(m); // never added to the scene, so never drawn
  };
  pick(-1.2, ROW1, 4 * M, nightButton);

  const circuits = inputs.map((input, i) => {
    const x = -1.5 + i * 0.6;
    const rating = i === LIGHTING || i > 3 ? 'B10' : 'B16';
    const { g, lever } = device(x, ROW2, 2, { title: [[`F${i + 1}   ${rating}`, 62, 800]], lever: 0.36, leverX: -0.05 });
    pick(x, ROW2, 2 * M, input);

    // contact position window: green = off, red = on
    const flag = add(g, new THREE.PlaneGeometry(0.07, 0.12), std('#2f9e44', 0.5), 0.225, -0.07, 0.734);
    flag.castShadow = false;

    const label = tag(x, ROW2, 0.57, null);
    const names = labelTexture(input.dataset.label, 112, '#e9eae7');
    const number = labelTexture(`F${i + 1}`, 230, '#e9eae7');
    return { input, lever, flag, angle: 0.36, setLabel: (wide) => { label.material.map = wide ? names : number; label.material.needsUpdate = true; } };
  });

  /* box lamp: LED strip under the top edge */
  const tubeMat = std('#eef0ef', 0.3, 0, { emissive: '#fff1d6', emissiveIntensity: 0 });
  box(scene, 3.4, 0.05, 0.1, tubeMat, 0, H / 2 - 0.16, 0.78, 0.02);
  const lamps = [-1.2, 0, 1.2].map((x) => {
    const l = new THREE.PointLight('#ffe6bd', 0, 8, 1.6);
    l.position.set(x, H / 2 - 0.32, 1.05);
    scene.add(l);
    return l;
  });

  /* door, hinged on the right; plastic, nothing to earth */
  const door = new THREE.Group();
  door.position.set(W / 2 - 0.02, 0, D + 0.015);
  scene.add(door);
  moulded(door, W, H, R, 0, 0.09, mat.shell, { x: -W / 2 + 0.02, bevel: 0.035 });
  box(door, 0.07, 0.7, 0.03, mat.grey, -W + 0.2, 0, 0.085, 0.015);
  decal(door, 0.4, 0.3625, warningTexture(), -W + 0.5, -H / 2 + 0.42, 0.093, { transparent: true, alphaTest: 0.5 });
  decal(door, 1.8, 0.36, printTexture(1088, 218, [[doorButton.dataset.plate, 68, 700], ['R1    TN-S    3/N/PE ~    400/230 V    50 Hz', 52, 600]], '#f3f3f0'), -W + 1.75, -H / 2 + 0.4, 0.0925);
  decal(door, 0.26, 0.26, classTwoTexture(), -0.42, -H / 2 + 0.42, 0.0925);

  /* light */
  const sun = new THREE.DirectionalLight('#ffeed8', 1.75);
  sun.position.set(-8, 8.5, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.001;
  sun.shadow.normalBias = 0.035;
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 34 });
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
  mergeStatic(scene, new Set([door, q1.lever, ...circuits.flatMap((c) => [c.lever, c.flag])]));

  /* ---------- layout: the box fills `slot`, the wall fills the canvas ---------- */
  const DIST = 19;
  camera.position.set(-0.9, 0.35, DIST);
  camera.lookAt(0, 0, 0.5);
  camera.near = DIST - 8;
  camera.far = DIST + 5;
  let layout;
  function resize() {
    const wide = matchMedia('(min-width: 64rem)').matches;
    const c = canvas.getBoundingClientRect(), a = slot.getBoundingClientRect();
    const next = [c.width, c.height, a.width, a.height, a.left - c.left, a.top - c.top, devicePixelRatio, wide];
    if (layout?.every((value, i) => value === next[i])) return false;
    layout = next;
    const px = Math.min(a.width / (W + (wide ? 0.9 : 0.3)), a.height / (H + 0.6)); // pixels per unit
    circuits.forEach((x) => x.setLabel(wide));
    renderer.setPixelRatio(Math.min(devicePixelRatio, wide ? 2 : 1.5, renderer.capabilities.maxTextureSize / Math.max(c.width, c.height)));
    renderer.setSize(c.width, c.height, false);
    camera.aspect = c.width / c.height;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(c.height / px / 2 / (DIST - D)));
    const dx = a.left + a.width / 2 - c.left - c.width / 2;
    const dy = a.top + a.height / 2 - c.top - c.height / 2;
    camera.setViewOffset(c.width, c.height, -dx, -dy, c.width, c.height);
    camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    return true;
  }

  /* ---------- state + loop: draws only while something moves ---------- */
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (calm && !power.manual) power.set(true);
  let open = false, doorAngle = 0, lampLevel = 0, day = Number(power.on), q1Angle = power.on ? -0.36 : 0.36, frame = 0, last = 0;
  let intro = !calm && !power.manual;

  const SUN = new THREE.Color('#ffeed8'), MOON = new THREE.Color('#8ea6d6');
  const WALL_DAY = new THREE.Color('#bab5ac'), WALL_NIGHT = new THREE.Color('#2b2f37');

  function invalidate() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    const dt = Math.max(0, (now - last) / 1000);
    last = now;
    let moving = false;
    const ease = (v, to, speed) => {
      if (calm || Math.abs(to - v) < 0.002) return to;
      moving = true;
      return v + (to - v) * (1 - Math.exp(-speed * dt));
    };
    if (intro && DOOR_OPEN - doorAngle < 0.05) {
      intro = false;
      power.set(true);
    }
    const night = !power.on;
    doorAngle = ease(doorAngle, open ? DOOR_OPEN : 0, 3.2);
    const shadows = door.rotation.y !== doorAngle || q1Angle !== (night ? 0.36 : -0.36) || circuits.some((c) => c.angle !== (c.input.checked ? -0.36 : 0.36));
    door.rotation.y = doorAngle;
    for (const c of circuits) {
      const on = c.input.checked;
      c.angle = ease(c.angle, on ? -0.36 : 0.36, 22);
      c.lever.rotation.x = c.angle;
      c.flag.material.color.set(on ? '#d0342c' : '#2f9e44');
    }
    q1Angle = ease(q1Angle, night ? 0.36 : -0.36, 22);
    q1.lever.rotation.x = q1Angle;
    day = ease(day, night ? 0 : 1, 16);
    sun.intensity = 0.5 + 1.25 * day;
    sun.color.lerpColors(MOON, SUN, day);
    scene.environmentIntensity = 0.06 + 0.18 * day;
    scene.background.lerpColors(WALL_NIGHT, WALL_DAY, day);
    lampLevel = ease(lampLevel, inputs[LIGHTING].checked && power.on ? 1 : 0, 14);
    lamps.forEach((l) => (l.intensity = lampLevel * 2.2));
    tubeMat.emissiveIntensity = lampLevel * 4;
    if (shadows) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    frame = moving ? requestAnimationFrame(tick) : 0;
  }

  function setDoor(v) {
    open = v;
    doorButton.textContent = v ? doorButton.dataset.close : doorButton.dataset.open;
  }
  doorButton.addEventListener('click', () => {
    if (open) intro = false;
    setDoor(!open);
    invalidate();
  });
  inputs.forEach((i) => i.addEventListener('change', () => {
    setDoor(true);
    invalidate();
  }));
  nightButton.addEventListener('click', () => {
    intro = false;
    invalidate();
  });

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
    if (h === door) doorButton.click();
    else h?.click();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') canvas.style.cursor = hit(e) ? 'pointer' : '';
  });

  const observer = new ResizeObserver(() => {
    if (resize()) renderer.render(scene, camera); // same frame, so resizing never flashes
  });
  resize();
  setDoor(calm);
  last = performance.now();
  tick(last); // paint the first frame before revealing the canvas
  observer.observe(canvas);
  observer.observe(slot);

  return () => {
    doorButton.hidden = false;
    if (!intro || open) return;
    setDoor(true);
    invalidate();
  };
}
