// Diag Squirrel (diag-squirrel/design.md), a mode on the mode bar ("Squirrel", main.js beSquirrel): straight to the
// block M in the middle of the Diag as a squirrel, kept on the Diag by invisible walls, until another mode is chosen. Acorns drop out of the Diag's
// trees and land near their trunks; left on the ground they blink and are gone after a while (another squirrel got
// it) and a fresh one drops somewhere else. More sit up in the trees' branches for the squirrel that climbs, and grow
// back a while after they're taken. Every TARGET acorns is a win: its time, and the best time kept (`acornBest`).
//
// The acorns picked up go into your cheeks (`acornStash`, at most CHEEK_MAX, kept between visits), as a squirrel or a
// person: Y eats one for a few seconds' speed (eat), U buries one at your feet, a little mound (`acornBuried`, kept
// between visits), or digs one up again (buryOrDig). With full cheeks you can't pick up more: bury some. Knocked down,
// or caught by a dog, they spill out on the ground around you, to grab again before they're gone (spill).
//
// The trees are the ones the town draws (street-details.js / trees.js `treeField.obstacles()`: each planted trunk's
// x, z, its radius and height), so the acorns fall from trunks the player can see.
import * as THREE from 'three/webgpu';
import { float, vec3, sin, pow, time, instanceIndex } from 'three/tsl';
import { log, save, load } from '../lamp-game.js';
import { dogChase } from './crowd-props.js';

// the Diag: the block M in the middle of its walks (diag-m.js), and a box around it (tuned in-game: design §4)
const CENTER = { x: 839.5, z: 300.5 };
// the squirrel's ground: out to the four streets around the Diag, a few metres in from each one's middle (the
// curb): S State St on the west (x ≈ 626), Church St on the east (x ≈ 1131), N University Ave on the north side
// (z ≈ 118) and S University Ave on the south (z ≈ 518), from the street survey (city-geodata.js)
const BOX = { minX: 631, maxX: 1126, minZ: 124, maxZ: 512 };
const TARGET = 10;                 // acorns to a win (then on to the next TARGET)
const SPAWN_COUNT = 24;            // ground acorns kept on the ground at once (over the whole box)
const TREE_ACORNS = 3;             // up in each tree's branches (more than fall under it); they don't vanish
const TREE_REGROW = 45;            // s before a taken tree acorn grows back (on another of the trees)
const MAX_ACORN_TREES = 24;        // trees given acorns in their branches (some, not every tree in the box)
const DROP_RADIUS = [1.5, 4];      // a fallen acorn lands this far from its trunk (min, max)
const PICKUP_RADIUS = 1.5;         // m
// where Squirrel on the mode bar sets the player down: just south of the block M, facing north up the walk to the
// Graduate Library (heading 0 faces +z)
export const DIAG_START = { x: CENTER.x, z: CENTER.z - 3, heading: 0 };
const ACORN_LIFE = 25;             // s an acorn lasts on the ground
const BLINK_SECS = 5;              // it blinks this long before it's gone
const RESPAWN_MIN_DIST = 15;       // a fresh one drops from a tree at least this far from the player
const DEFAULT_TREE_H = 12;         // a tree's height when it isn't known
const GRAVITY = 9.81;
// as a squirrel (design §2): faster, and every follow view down at its height (tuned in-game)
const SQUIRREL_SPEED = 0.75;                                  // times walking's top speed (8.2 m/s → ~6 m/s, a real grey squirrel's dash)
const SQUIRREL_MAX = 8;                                       // m/s, its pace capped there: an eaten acorn's boost can't push it past
const SQUIRREL_CHASE = { d: 2.6, h: 1.2, y: -1.0 };           // chaseDistance, chaseHeight, cameraTargetOffset.y (controllers.js p.walkCam)
const SQUIRREL_CLIMB_CAM = { d: 3.4, h: 1.1, y: -0.7 };       // up a trunk: further back, so the trunk doesn't fill the view
const TRUNK_GAP = 0.55;                                       // m from the bark the squirrel's middle stops (its nose just short of it)
const CLIMB_REACH = 0.7;                                      // m past the trunk's side that F climbs it (the trunk stops you ~0.5 m off)
const SQUIRREL_ACTION = { side: 0.5, back: 1.4, y: 0.25, minY: 0.2, lookY: 0.35 }; // Low-Angle Action (cameras.js)
const SQUIRREL_POV = { z: -0.1, y: 0.42 };                    // First-Person: a squirrel's eyes (cameras.js), kept back far
                                                              // enough that the bark it's against is past the camera's near plane (0.35 m)
const SQUIRREL_POV_CLIMB = { z: -0.8, y: 0.35 };              // up a trunk: the eye back off the bark, not inside the trunk

// the acorn, a little bigger than life so it reads from the walking camera: a nut and its cap
const NUT_R = 0.09;
// the inventory (design §2c)
const CHEEK_MAX = 5;               // acorns you can carry; fewer than TARGET, so you bury along the way
const BOOST_SECS = 6;              // s of speed from one eaten acorn
const BOOST_SCALE = 1.5;           // times your top speed while it lasts (a squirrel's still capped at SQUIRREL_MAX)
const BURIED_MAX = 30;             // buried at once (each a mound, kept between visits)
const SPILL0 = SPAWN_COUNT + TREE_ACORNS * MAX_ACORN_TREES; // the slots after the trees': acorns spilled from your cheeks
const CAP = SPILL0 + CHEEK_MAX;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

function buildAcornMeshes() {
  const nutGeo = new THREE.SphereGeometry(NUT_R, 12, 8);
  nutGeo.scale(1, 1.3, 1);
  nutGeo.translate(0, NUT_R * 1.3, 0); // its bottom at the instance's origin: it sits on the ground
  const capGeo = new THREE.SphereGeometry(NUT_R * 1.12, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  capGeo.scale(1, 0.55, 1);
  capGeo.translate(0, NUT_R * 1.3 * 1.55, 0);
  // the nut glimmers so it's easy to spot in the grass: a polished shell (low roughness, a touch of metal) catching the
  // light, a faint warm glow always, and now and then a bright golden glint, each acorn on its own beat (its instance
  // number sets its phase), so they twinkle one after another across the Diag rather than all at once
  const nutMat = new THREE.MeshStandardNodeMaterial({ color: 0x9a6a2e, roughness: 0.28, metalness: 0.25 });
  const beat = sin(time.mul(2.6).add(instanceIndex.toFloat().mul(2.39))).mul(0.5).add(0.5);
  nutMat.emissiveNode = vec3(1.0, 0.72, 0.28).mul(float(0.07).add(pow(beat, float(10)).mul(0.85)));
  const nut = new THREE.InstancedMesh(nutGeo, nutMat, CAP);
  const cap = new THREE.InstancedMesh(capGeo, new THREE.MeshStandardNodeMaterial({ color: 0x5b4126, roughness: 0.9 }), CAP);
  for (const m of [nut, cap]) {
    m.name = 'DiagAcorns';
    m.frustumCulled = false; // the instances move about the Diag; the bounds of the first frame don't hold
    m.castShadow = true;
    for (let i = 0; i < CAP; i++) m.setMatrixAt(i, HIDDEN);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  return { nut, cap };
}

// A squirrel's tail in one piece: a tube along an S-curve from the rump up behind it and curling forward over its
// back, thin at the root, bushiest two-thirds of the way along and coming to a soft point; its surface pulled in and
// out ring by ring and around each ring (fixed random tufts), flat-shaded, so it reads as spiky fur, not a smooth sausage
function fluffyTail() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.02, -0.02), new THREE.Vector3(0, 0.12, -0.15), new THREE.Vector3(0, 0.3, -0.19),
    new THREE.Vector3(0, 0.46, -0.11), new THREE.Vector3(0, 0.55, 0.03), new THREE.Vector3(0, 0.52, 0.15)
  ]);
  const SEG = 56, RAD = 22;
  const geo = new THREE.TubeGeometry(curve, SEG, 1, RAD, false);
  const pos = geo.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const tuft = [];
  for (let i = 0; i <= SEG; i++) { tuft.push([]); for (let j = 0; j < RAD; j++) tuft[i].push(0.8 + rnd() * 0.35 + (j % 2 ? 0.1 : -0.04)); }
  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG;
    curve.getPointAt(t, c);
    // its girth along it: thin at the root, full past the middle, a soft tip
    const r = 0.025 + 0.068 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.95)) * (1 - Math.pow(t, 8));
    for (let j = 0; j <= RAD; j++) {
      const k = i * (RAD + 1) + j;
      v.fromBufferAttribute(pos, k).sub(c);
      v.multiplyScalar(r * (i === 0 || i === SEG ? 0.6 : tuft[i][j % RAD])).add(c);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

// The squirrel the player is while playing, from simple shapes, its nose along +z (the way the player faces) and its
// feet at the origin: a grey-brown body, a head with ears and eyes, four legs and a big bushy tail curled up over its
// back. About twice a real one's size, so it reads from the low cameras.
function buildSquirrel() {
  const fur = new THREE.MeshStandardNodeMaterial({ color: 0x8a6a4a, roughness: 0.95 });
  const light = new THREE.MeshStandardNodeMaterial({ color: 0xa8865f, roughness: 1 });
  const dark = new THREE.MeshStandardNodeMaterial({ color: 0x5a4530, roughness: 0.95 });
  const belly = new THREE.MeshStandardNodeMaterial({ color: 0xd8c4a4, roughness: 1 });
  const eye = new THREE.MeshStandardNodeMaterial({ color: 0x111111, roughness: 0.2 });
  const ball = new THREE.SphereGeometry(1, 14, 10);
  const part = (mat, x, y, z, sx, sy = sx, sz = sx) => {
    const m = new THREE.Mesh(ball, mat);
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true;
    return m;
  };
  const root = new THREE.Group();
  root.name = 'DiagSquirrel';
  const body = new THREE.Group(); // what bobs as it runs
  root.add(body);
  body.add(part(fur, 0, 0.22, 0, 0.16, 0.15, 0.26));             // body
  body.add(part(belly, 0, 0.18, 0.06, 0.11, 0.1, 0.17));         // pale belly
  body.add(part(fur, 0, 0.36, 0.24, 0.11, 0.1, 0.12));           // head
  body.add(part(light, 0, 0.33, 0.35, 0.05, 0.045, 0.06));       // snout
  body.add(part(eye, 0, 0.35, 0.405, 0.014));                    // nose
  for (const sx of [-1, 1]) {
    body.add(part(eye, sx * 0.07, 0.39, 0.32, 0.018));           // eyes
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.08, 8), fur);
    ear.position.set(sx * 0.055, 0.47, 0.22); ear.rotation.z = -sx * 0.25;
    body.add(ear);
  }
  // legs: each on a pivot at the hip, so it can swing
  const legGeo = new THREE.CylinderGeometry(0.03, 0.025, 0.14, 8);
  legGeo.translate(0, -0.07, 0);
  const legs = [];
  for (const [x, z] of [[-0.09, 0.14], [0.09, 0.14], [-0.1, -0.12], [0.1, -0.12]]) {
    const hip = new THREE.Group();
    hip.position.set(x, 0.14, z);
    const leg = new THREE.Mesh(legGeo, dark);
    leg.castShadow = true;
    hip.add(leg);
    body.add(hip);
    legs.push(hip);
  }
  // the tail: one bushy piece, up from the rump behind it and curling forward over the back (fluffyTail)
  const tail = new THREE.Group();
  tail.position.set(0, 0.22, -0.24);
  const tailMesh = new THREE.Mesh(fluffyTail(), new THREE.MeshStandardNodeMaterial({ color: 0x9c7a55, roughness: 1, flatShading: true }));
  tailMesh.castShadow = true;
  tail.add(tailMesh);
  body.add(tail);
  return { root, body, legs, tail };
}

// a buried acorn's mound: a low dome of turned earth, a bit over a palm across
function buildMounds() {
  const geo = new THREE.SphereGeometry(0.22, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  geo.scale(1, 0.4, 1);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardNodeMaterial({ color: 0x4a3524, roughness: 1 }), BURIED_MAX);
  mesh.name = 'BuriedAcorns';
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

export class AcornPlay {
  // trees: () => the town's planted trunks now ({ x, z, r, trunk, height }), streamed on phones
  constructor({ scene, cm, cameraSystem, notice, soundOn, onChange, trees }) {
    this.scene = scene; this.cm = cm; this.cameraSystem = cameraSystem;
    this.notice = notice; this.soundOn = soundOn; this.onChange = onChange;
    this.treesNow = trees || (() => []);
    this.active = false;
    this.trees = [];       // [{ x, z, r, h }] on the Diag, this round
    this.slots = [];       // one per instance: null, or { x, y, z, floor, vy, life, inTree }
    this.count = 0;        // acorns picked up since becoming a squirrel
    this.lap = 0;          // acorns toward the next win (of TARGET)
    this.lapStart = 0;     // when the run toward this win began (s, on this.t)
    this.t = 0;            // s since becoming a squirrel
    this.best = load('acornBest') || null; // the fastest TARGET acorns, in s
    this.meshes = null;
    this.squirrel = null;  // the squirrel the player is while playing (buildSquirrel)
    // the inventory: in your cheeks, and buried about town as mounds (design §2c)
    this.stash = Math.max(0, Math.min(CHEEK_MAX, load('acornStash') || 0));
    this.buried = (load('acornBuried') || []).filter((b) => Number.isFinite(b?.x) && Number.isFinite(b?.z)).slice(0, BURIED_MAX);
    this.mounds = buildMounds();
    scene.add(this.mounds);
    this.drawMounds();
    this.wasFallen = false;
    this.hintAt = 0; this.hintKey = '';
  }

  // ---- the inventory: cheeks, eating, burying (design §2c) ----

  setStash(n) {
    this.stash = Math.max(0, Math.min(CHEEK_MAX, n));
    save('acornStash', this.stash);
    this.onChange();
  }

  // on foot, on the ground: where you can eat, bury and dig (not up a tree, swimming, sat down, on a swing or the bus)
  onFoot(ground) {
    const p = this.cm.entities.person;
    if (this.cm.activeMode !== 'person' || p.fallen || p.onBus || p.chute) return false;
    return !ground || !(p.climbing || p.swimming || p.sitting || p.swing || p.jumping);
  }

  // Y: one acorn eaten, for BOOST_SECS of speed (controllers.js maxSpeed reads p.boost, p.boostScale)
  eat() {
    if (!this.onFoot(false)) return;
    if (this.stash <= 0) { this.notice('No acorns in your cheeks', 1.5); return; }
    const p = this.cm.entities.person;
    p.boost = BOOST_SECS; p.boostScale = BOOST_SCALE;
    this.setStash(this.stash - 1);
    this.notice(`Crunch! Speed boost · 🌰 ${this.stash} / ${CHEEK_MAX}`, 2);
    log(`[acorns] ate one: a ${BOOST_SECS} s boost, ${this.stash} left`);
  }

  // the buried acorn within reach, or -1
  moundNear(x, z) {
    let best = -1, bestD = PICKUP_RADIUS;
    for (let i = 0; i < this.buried.length; i++) {
      const d = Math.hypot(this.buried[i].x - x, this.buried[i].z - z);
      if (d < bestD) { best = i; bestD = d; }
    }
    return best;
  }

  // U: dig up the acorn buried here, or bury one from your cheeks at your feet
  buryOrDig() {
    if (!this.onFoot(true)) return;
    const pp = this.cm.entities.person.position;
    const m = this.moundNear(pp.x, pp.z);
    if (m >= 0) {
      if (this.stash >= CHEEK_MAX) { this.notice('Cheeks full! Eat or bury one first', 1.5); return; }
      this.buried.splice(m, 1);
      save('acornBuried', this.buried);
      this.drawMounds();
      this.setStash(this.stash + 1);
      this.notice(`Found one! 🌰 ${this.stash} / ${CHEEK_MAX}`, 2);
      log(`[acorns] dug one up: ${this.buried.length} still buried`);
      return;
    }
    if (this.stash <= 0) { this.notice('No acorns to bury', 1.5); return; }
    if (this.buried.length >= BURIED_MAX) { this.notice('Too many hidden stashes. Dig one up first!', 2); return; }
    this.buried.push({ x: +pp.x.toFixed(2), z: +pp.z.toFixed(2), y: +this.floor(pp.x, pp.z).toFixed(2), when: Date.now() });
    save('acornBuried', this.buried);
    this.drawMounds();
    this.setStash(this.stash - 1);
    this.notice(`Buried for winter · 🌰 ${this.stash} / ${CHEEK_MAX}`, 2);
    log(`[acorns] buried one: ${this.buried.length} buried`);
  }

  // what Y and U do now, for the hints under the mode bar ('' hides it: main.js controlHints)
  hintFor(kind) {
    if (!this.onFoot(kind === 'bury')) return '';
    if (kind === 'eat') return this.stash > 0 ? `Eat acorn (${this.stash})` : '';
    const pp = this.cm.entities.person.position;
    if (this.moundNear(pp.x, pp.z) >= 0) return this.stash < CHEEK_MAX ? 'Dig up' : '';
    return this.stash > 0 && this.buried.length < BURIED_MAX ? 'Bury acorn' : '';
  }

  // the buried acorns' mounds, where they are (one instanced draw)
  drawMounds() {
    const m = this.mounds;
    for (let i = 0; i < BURIED_MAX; i++) {
      const b = this.buried[i];
      if (!b) { m.setMatrixAt(i, HIDDEN); continue; }
      const y = Number.isFinite(b.y) ? b.y : this.floor(b.x, b.z);
      _q.setFromAxisAngle(_up, (b.when || i) % 6.28);
      _m.compose(_p.set(b.x, y, b.z), _q, _s.set(1, 1, 1));
      m.setMatrixAt(i, _m);
    }
    m.count = BURIED_MAX;
    m.instanceMatrix.needsUpdate = true;
  }

  // n acorns from your cheeks tossed out on the ground around you (a squirrel: grab them again before they go; a person
  // just loses them)
  spill(n) {
    n = Math.min(n, this.stash);
    if (n <= 0) return 0;
    this.setStash(this.stash - n);
    if (!this.active) return n;
    const pp = this.cm.entities.person.position;
    let placed = 0;
    for (let i = SPILL0; i < CAP && placed < n; i++) {
      if (this.slots[i]) continue;
      const a = Math.random() * Math.PI * 2, d = 0.9 + Math.random() * 0.9;
      const x = pp.x + Math.cos(a) * d, z = pp.z + Math.sin(a) * d, floor = this.floor(x, z);
      this.slots[i] = { x, z, floor, y: floor + 0.5, vy: 2.5, life: ACORN_LIFE, inTree: false, spill: true, fresh: 0.8 };
      placed++;
    }
    return n;
  }

  // every frame, a squirrel or not: the boost running down, a knockdown spilling your acorns, the Y / U hints
  always(dt) {
    const p = this.cm.entities.person;
    if (p.boost > 0) p.boost = this.cm.activeMode === 'person' ? p.boost - dt : 0;
    const fallen = !!p.fallen;
    if (fallen && !this.wasFallen && this.stash > 0) {
      const n = this.spill(this.stash);
      this.notice(this.active ? `Ow! You dropped ${n} acorn${n > 1 ? 's' : ''}. Grab them!` : `Ow! You dropped your acorn${n > 1 ? 's' : ''}`, 2.5);
      log(`[acorns] knocked down: ${n} spilled`);
    }
    this.wasFallen = fallen;
    if ((this.hintAt -= dt) <= 0) {
      this.hintAt = 0.25;
      const key = this.hintFor('eat') + '|' + this.hintFor('bury');
      if (key !== this.hintKey) { this.hintKey = key; this.onChange(); }
    }
  }

  inBox(x, z) { return x >= BOX.minX && x <= BOX.maxX && z >= BOX.minZ && z <= BOX.maxZ; }

  floor(x, z) { return this.cm.getGroundHeight(x, z, 'person'); }

  // the Diag's trees from the town's planted trunks (design §2b)
  findTrees() {
    const out = [];
    for (const o of this.treesNow() || []) {
      if (o.kind && o.kind !== 'tree') continue;
      if (!this.inBox(o.x, o.z)) continue;
      out.push({ x: o.x, z: o.z, r: o.trunk || o.r || 0.25, h: o.height > 1 ? o.height : DEFAULT_TREE_H });
    }
    return out;
  }

  start() {
    if (this.active) return;
    const p = this.cm.entities.person;
    this.trees = this.findTrees();
    log(`[acorns] ${this.trees.length} trees on the Diag`);
    if (!this.meshes) {
      this.meshes = buildAcornMeshes();
    }
    this.scene.add(this.meshes.nut, this.meshes.cap);
    this.becomeSquirrel(p);
    this.slots = new Array(CAP).fill(null);
    // up in the branches: a few trees, TREE_ACORNS each, on every side of the trunk
    this.acornTrees = [...this.trees].sort(() => Math.random() - 0.5).slice(0, MAX_ACORN_TREES);
    let slot = SPAWN_COUNT;
    for (const tr of this.acornTrees) for (let k = 0; k < TREE_ACORNS; k++) this.growInTree(slot++, tr);
    // on the ground: under the trees already, their first lifetimes staggered so they don't all go at once
    for (let i = 0; i < SPAWN_COUNT; i++) this.drop(i, p.position, false);
    this.count = 0; this.lap = 0; this.t = 0; this.lapStart = 0;
    this.active = true;
    this.notice(`You're a Diag squirrel! Every ${TARGET} acorns wins.`, 4);
    this.onChange();
    log(`[acorns] a squirrel now: ${SPAWN_COUNT} acorns on the ground, ${slot - SPAWN_COUNT} up in ${this.acornTrees.length} trees`);
  }

  // an acorn up in a tree's branches into slot i: on some side of the trunk, from 2 m up to its canopy's lower edge
  growInTree(i, tr) {
    const g = this.floor(tr.x, tr.z), top = tr.h * 0.6;
    const a = Math.random() * Math.PI * 2, out = tr.r + 0.12;
    const x = tr.x + Math.cos(a) * out, z = tr.z + Math.sin(a) * out;
    const y = g + 2 + Math.random() * Math.max(0.5, top - 2);
    this.slots[i] = { x, y, z, floor: y, vy: 0, life: Infinity, inTree: true };
  }

  // a ground acorn into slot i: dropped from a tree at least RESPAWN_MIN_DIST from the player (falling from its
  // canopy when `falling`), or, with no trees found, at a random spot in the box
  drop(i, near, falling) {
    let x, z, from;
    const far = this.trees.filter((t) => Math.hypot(t.x - near.x, t.z - near.z) >= RESPAWN_MIN_DIST);
    const pool = far.length ? far : this.trees;
    if (pool.length) {
      const tr = pool[Math.floor(Math.random() * pool.length)];
      const a = Math.random() * Math.PI * 2, d = tr.r + DROP_RADIUS[0] + Math.random() * (DROP_RADIUS[1] - DROP_RADIUS[0]);
      x = tr.x + Math.cos(a) * d; z = tr.z + Math.sin(a) * d;
      from = tr.h * 0.6;
    } else {
      for (let k = 0; k < 8; k++) {
        x = BOX.minX + Math.random() * (BOX.maxX - BOX.minX); z = BOX.minZ + Math.random() * (BOX.maxZ - BOX.minZ);
        if (Math.hypot(x - near.x, z - near.z) >= RESPAWN_MIN_DIST) break;
      }
      from = 6;
    }
    const floor = this.floor(x, z);
    this.slots[i] = {
      x, z, floor, y: falling ? floor + from : floor, vy: 0,
      life: falling ? ACORN_LIFE : ACORN_LIFE * (0.6 + Math.random() * 0.4), inTree: false
    };
  }

  // the player as a squirrel (design §2): the person hidden (controllers.js, p.squirrel), faster (p.speedScale), kept
  // on the Diag (p.bounds), every follow view down at its height (chase fields, p.actionCam, p.pov), and the squirrel
  // drawn in their place
  // (the Chase framing is the walking camera's target, eased to each frame by controllers.js: p.walkCam; the squirrel
  // is drawn by controllers.js too, once the player has moved: p.squirrelBody)
  becomeSquirrel(p) {
    p.walkCam = SQUIRREL_CHASE;
    p.chaseDistance = SQUIRREL_CHASE.d; p.chaseHeight = SQUIRREL_CHASE.h; p.cameraTargetOffset.y = SQUIRREL_CHASE.y;
    p.actionCam = SQUIRREL_ACTION;
    p.pov = SQUIRREL_POV;
    p.speedScale = SQUIRREL_SPEED;
    p.speedCap = SQUIRREL_MAX;
    p.squirrel = true;
    p.bounds = { ...BOX };
    if (!this.squirrel) this.squirrel = buildSquirrel();
    this.scene.add(this.squirrel.root);
    p.squirrelBody = { place: (pl, dt) => this.placeSquirrel(pl, dt) };
    // the trunks solid at their real girth (controllers.js): the squirrel stops at the bark, not inside it
    p.solidTrunks = this.trees;
    p.trunkGap = TRUNK_GAP;
    // the walkers' dogs chase it (crowd-props.js)
    this.chaseTarget = { x: p.position.x, z: p.position.z, speed: 0, up: false };
    dogChase.target = this.chaseTarget;
    dogChase.onCatch = () => this.caught();
    this.placeSquirrel(p, 0);
    this.shownOnce = false;
  }

  // back to a person: everything becomeSquirrel changed put back (the walking camera eases back on its own)
  becomePerson(p) {
    if (p.climbing) this.cm.leaveTrunk(p, false); // never left up a tree
    delete p.walkCam; delete p.actionCam; delete p.pov; delete p.speedScale; delete p.speedCap;
    delete p.squirrel; delete p.bounds; delete p.squirrelBody; delete p.solidTrunks; delete p.trunkGap;
    dogChase.target = null; dogChase.onCatch = null;
    this.squirrel?.root.removeFromParent();
  }

  // the Diag tree whose trunk the player is up against, or -1
  treeNear(x, z) {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < this.trees.length; i++) {
      const t = this.trees[i], d = Math.hypot(t.x - x, t.z - z) - t.r;
      if (d < CLIMB_REACH && d < bestD) { best = i; bestD = d; }
    }
    return best;
  }

  // what F does as a squirrel now: up the trunk it's against, or off the one it's on (main.js getInNow / getInOrOut)
  fWord() {
    const p = this.cm.entities.person;
    if (p.climbing) return 'Jump off';
    return this.treeNear(p.position.x, p.position.z) >= 0 ? 'Climb' : '';
  }
  pressF() {
    const p = this.cm.entities.person;
    if (p.climbing) { this.cm.leaveTrunk(p, true); return; }
    const i = this.treeNear(p.position.x, p.position.z);
    if (i < 0) return;
    const t = this.trees[i];
    p.climbing = { x: t.x, z: t.z, r: t.r, angle: Math.atan2(p.position.z - t.z, p.position.x - t.x), y: p.position.y, top: this.floor(t.x, t.z) + t.h * 0.6 };
    this.notice('Climbing! Forward up, back down, ←/→ round the trunk, F or Space to jump off', 3);
    log(`[acorns] climbing a ${t.h.toFixed(0)} m tree`);
  }

  // the squirrel where the player is, facing their way: the body bobbing, the legs running and the tail swaying, all
  // with how fast they go; out of sight in the First-Person view (the camera is in its head)
  placeSquirrel(p, dt) {
    const sq = this.squirrel;
    sq.root.visible = this.cameraSystem?.activePresetId !== 'pov';
    sq.root.position.copy(p.position);
    // up a trunk: turned head-up, belly to the bark (heading faces the trunk; then pitched back a quarter turn)
    sq.root.rotation.order = 'YXZ';
    sq.root.rotation.y = p.heading;
    sq.root.rotation.x = p.climbing ? -Math.PI / 2 : 0;
    if (!this.shownOnce) { this.shownOnce = true; log(`[acorns] squirrel drawn at ${p.position.x.toFixed(1)}, ${p.position.y.toFixed(1)}, ${p.position.z.toFixed(1)}, visible: ${sq.root.visible}, in the scene: ${!!sq.root.parent}`); }
    const run = Math.min(1, Math.abs(p.speed || 0) / 8);
    this.gait = (this.gait || 0) + dt * (4 + 14 * run);
    const g = this.gait;
    sq.body.position.y = Math.abs(Math.sin(g)) * 0.07 * run;
    sq.body.rotation.x = Math.sin(g) * 0.12 * run; // rocking nose-down, tail-down as it bounds
    for (let i = 0; i < 4; i++) sq.legs[i].rotation.x = Math.sin(g + (i < 2 ? 0 : Math.PI)) * 0.9 * run;
    // the tail sways when still, and streams out behind (lower, further back) when running
    sq.tail.rotation.x = -0.15 * Math.sin(this.t * 2.5) * (1 - run) - 0.55 * run;
    sq.tail.rotation.z = 0.12 * Math.sin(this.t * 1.7) * (1 - run);
    // the town's scene doesn't work out its objects' world matrices each frame (main.js: matrixWorldAutoUpdate off
    // once it's built), so what moves updates its own, as the player's car, bike and boat do (controllers.js)
    sq.root.updateMatrixWorld(true);
  }

  update(dt) {
    this.always(dt);
    if (!this.active) return;
    if (this.cm.activeMode !== 'person') { this.quit(); return; }
    // taken somewhere else (the map, a landmark's teleport): a person again there, not pulled back to the Diag
    const at = this.cm.entities.person.position;
    if (at.x < BOX.minX - 30 || at.x > BOX.maxX + 30 || at.z < BOX.minZ - 30 || at.z > BOX.maxZ + 30) { this.quit(); return; }
    this.t += dt;
    const p = this.cm.entities.person, pp = p.position;
    p.walkCam = p.climbing ? SQUIRREL_CLIMB_CAM : SQUIRREL_CHASE;
    p.pov = p.climbing ? SQUIRREL_POV_CLIMB : SQUIRREL_POV;
    const ct = this.chaseTarget;
    ct.x = pp.x; ct.z = pp.z; ct.speed = Math.abs(p.speed || 0); ct.up = !!p.climbing;
    if (this.caughtCool > 0) this.caughtCool -= dt;
    const { nut, cap } = this.meshes;
    for (let i = 0; i < CAP; i++) {
      const s = this.slots[i];
      if (!s) continue;
      // a taken tree acorn: grows back after a while, up another of the trees
      if (s.regrow != null) {
        if ((s.regrow -= dt) <= 0) this.growInTree(i, this.acornTrees[Math.floor(Math.random() * this.acornTrees.length)]);
        continue;
      }
      if (s.fresh > 0) s.fresh -= dt; // (just spilled: not grabbed back the moment it leaves your cheeks)
      if (!s.inTree) {
        // falling out of the tree: down with gravity, a small bounce, then still
        if (s.y > s.floor || s.vy !== 0) {
          s.vy -= GRAVITY * dt;
          s.y += s.vy * dt;
          if (s.y <= s.floor) { s.y = s.floor; s.vy = s.vy < -2 ? -s.vy * 0.3 : 0; }
        }
        s.life -= dt;
        // gone: another drops somewhere else (one spilled from your cheeks is just gone)
        if (s.life <= 0) { if (s.spill) this.slots[i] = null; else this.drop(i, pp, true); continue; }
      }
      // picked up: on the ground by how far across, up a tree by how far in every direction (climb to reach it)
      const dx = s.x - pp.x, dz = s.z - pp.z;
      const reach = s.inTree
        ? Math.hypot(dx, s.y - (pp.y + 0.4), dz) < PICKUP_RADIUS
        : dx * dx + dz * dz < PICKUP_RADIUS * PICKUP_RADIUS && Math.abs(s.y - pp.y) < 2;
      if (reach && !(s.fresh > 0)) { this.pickUp(i); continue; }
    }
    this.draw(nut, cap);
  }

  pickUp(i) {
    const s = this.slots[i];
    // cheeks full: left where it is (now and then a reminder)
    if (this.stash >= CHEEK_MAX) {
      if (!(this.fullSaid > this.t - 4)) { this.fullSaid = this.t; this.notice(`Cheeks full! Bury some (U) or eat one (Y)`, 2); }
      return;
    }
    this.count++; this.lap++;
    log(`[acorns] picked up ${this.lap} / ${TARGET} (${this.count} in all)${s.inTree ? ' (from a tree)' : ''}${s.spill ? ' (spilled)' : ''}`);
    if (s.inTree) this.slots[i] = { regrow: TREE_REGROW }; // grows back a while later
    else if (s.spill) this.slots[i] = null;
    else this.drop(i, this.cm.entities.person.position, true);
    this.setStash(this.stash + 1);
    if (this.lap >= TARGET) { this.win(); return; }
    const lines = ['Nom!', 'Got one!', 'Stashed it!', 'Acorn!'];
    this.notice(`${lines[this.count % lines.length]} ${this.lap} / ${TARGET} · 🌰 ${this.stash} / ${CHEEK_MAX}`, 2);
  }

  // a dog got to the squirrel (crowd-props.js): an acorn spills from its cheeks (grab it back), or, with none in
  // them, one comes off the count toward the next win
  caught() {
    if (!this.active || this.caughtCool > 0) return;
    this.caughtCool = 3;
    if (this.stash > 0) {
      this.spill(1);
      this.notice(`Woof! A dog caught you and an acorn fell out. Grab it! 🌰 ${this.stash} / ${CHEEK_MAX}`, 2.5);
      log('[acorns] caught by a dog: one spilled');
      return;
    }
    const lost = this.lap > 0;
    if (lost) this.lap--;
    this.notice(lost ? `Woof! A dog caught you and you dropped an acorn. ${this.lap} / ${TARGET}` : 'Woof! A dog caught you!', 2.5);
    log(`[acorns] caught by a dog${lost ? ', an acorn off the count' : ''}`);
  }

  // every TARGET acorns: its time, and the best kept; then on to the next TARGET, still a squirrel
  win() {
    const secs = this.t - this.lapStart;
    const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const record = this.best == null || secs < this.best;
    if (record) { this.best = secs; save('acornBest', secs); }
    this.notice(`Winter's sorted! ${TARGET} acorns in ${clock(secs)}` + (record ? ' (new best!)' : ` (best ${clock(this.best)})`) + '. Keep going!', 5);
    log(`[acorns] ${TARGET} acorns in ${secs.toFixed(1)} s${record ? ', a new best' : ''}`);
    this.lap = 0; this.lapStart = this.t;
  }

  draw(nut, cap) {
    for (let i = 0; i < CAP; i++) {
      const s = this.slots[i];
      // blinking out in its last seconds: shown and hidden about 6 times a second
      const blinkOff = s && !s.inTree && s.life < BLINK_SECS && Math.floor(s.life * 6) % 2 === 1;
      if (!s || s.regrow != null || blinkOff) { nut.setMatrixAt(i, HIDDEN); cap.setMatrixAt(i, HIDDEN); continue; }
      _q.setFromAxisAngle(_up, this.t * 1.5 + i); // a slow turn, so it catches the light
      _m.compose(_p.set(s.x, s.y, s.z), _q, _s.set(1, 1, 1));
      nut.setMatrixAt(i, _m); cap.setMatrixAt(i, _m);
    }
    nut.instanceMatrix.needsUpdate = true; cap.instanceMatrix.needsUpdate = true;
  }

  quit() {
    if (!this.active) return;
    this.active = false;
    this.becomePerson(this.cm.entities.person);
    if (this.meshes) { this.meshes.nut.removeFromParent(); this.meshes.cap.removeFromParent(); }
    this.slots = [];
    log(`[acorns] a person again: ${this.count} acorns picked up in ${Math.round(this.t)} s`);
    this.onChange();
  }
}
