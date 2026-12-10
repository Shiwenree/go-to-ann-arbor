// Diag Squirrel (diag-squirrel/design.md), a mode on the mode bar ("Squirrel", main.js beSquirrel): straight to the
// block M in the middle of the Diag as a squirrel, kept on the Diag by invisible walls, until another mode is chosen. Acorns drop out of the Diag's
// trees and land near their trunks; left on the ground they blink and are gone after a while (another squirrel got
// it) and a fresh one drops somewhere else. More sit up in the trees' branches for the squirrel that climbs, and grow
// back a while after they're taken. Every TARGET acorns is a win: its time, and the best time kept (`acornBest`).
//
// The trees are the ones the town draws (street-details.js / trees.js `treeField.obstacles()`: each planted trunk's
// x, z, its radius and height), so the acorns fall from trunks the player can see.
import * as THREE from 'three/webgpu';
import { float, vec3, sin, pow, time, instanceIndex } from 'three/tsl';
import { log, save, load } from '../lamp-game.js';

// the Diag: the block M in the middle of its walks (diag-m.js), and a box around it (tuned in-game: design §4)
const CENTER = { x: 839.5, z: 300.5 };
const HALF_X = 70, HALF_Z = 70;
const TARGET = 10;                 // acorns to a win (then on to the next TARGET)
const SPAWN_COUNT = 12;            // ground acorns kept on the ground at once
const TREE_ACORNS = 3;             // up in each tree's branches (more than fall under it); they don't vanish
const TREE_REGROW = 45;            // s before a taken tree acorn grows back (on another of the trees)
const MAX_ACORN_TREES = 16;        // trees given acorns in their branches (a few, not every tree on the Diag)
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
const SQUIRREL_SPEED = 1.6;                                   // times walking's top speed (8.2 m/s → ~13 m/s)
const SQUIRREL_CHASE = { d: 2.2, h: 0.75, y: -1.05 };         // chaseDistance, chaseHeight, cameraTargetOffset.y
const SQUIRREL_ACTION = { side: 0.5, back: 1.4, y: 0.25, minY: 0.2, lookY: 0.35 }; // Low-Angle Action (cameras.js)
const SQUIRREL_POV = { z: 0.35, y: 0.42 };                    // First-Person: a squirrel's eyes (cameras.js)

// the acorn, a little bigger than life so it reads from the walking camera: a nut and its cap
const NUT_R = 0.09;
const CAP = SPAWN_COUNT + TREE_ACORNS * MAX_ACORN_TREES;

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
  // the tail: balls along a curve from the rump, up behind it and curling forward over the back
  const tail = new THREE.Group();
  tail.position.set(0, 0.22, -0.24);
  for (const [y, z, r] of [[0.03, -0.06, 0.07], [0.14, -0.13, 0.095], [0.28, -0.13, 0.11], [0.41, -0.07, 0.11], [0.49, 0.03, 0.09], [0.51, 0.12, 0.065]]) {
    tail.add(part(light, 0, y, z, r, r, r * 1.1));
  }
  body.add(tail);
  return { root, body, legs, tail };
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
  }

  inBox(x, z) { return Math.abs(x - CENTER.x) <= HALF_X && Math.abs(z - CENTER.z) <= HALF_Z; }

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
        x = CENTER.x + (Math.random() * 2 - 1) * HALF_X; z = CENTER.z + (Math.random() * 2 - 1) * HALF_Z;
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
  becomeSquirrel(p) {
    this.savedCam = { d: p.chaseDistance, h: p.chaseHeight, y: p.cameraTargetOffset.y };
    p.chaseDistance = SQUIRREL_CHASE.d; p.chaseHeight = SQUIRREL_CHASE.h; p.cameraTargetOffset.y = SQUIRREL_CHASE.y;
    p.actionCam = SQUIRREL_ACTION;
    p.pov = SQUIRREL_POV;
    p.speedScale = SQUIRREL_SPEED;
    p.squirrel = true;
    p.bounds = { minX: CENTER.x - HALF_X, maxX: CENTER.x + HALF_X, minZ: CENTER.z - HALF_Z, maxZ: CENTER.z + HALF_Z };
    if (!this.squirrel) this.squirrel = buildSquirrel();
    this.scene.add(this.squirrel.root);
    this.placeSquirrel(p, 0);
  }

  // back to a person: everything becomeSquirrel changed put back
  becomePerson(p) {
    if (this.savedCam) { p.chaseDistance = this.savedCam.d; p.chaseHeight = this.savedCam.h; p.cameraTargetOffset.y = this.savedCam.y; }
    this.savedCam = null;
    delete p.actionCam; delete p.pov; delete p.speedScale; delete p.squirrel; delete p.bounds;
    this.squirrel?.root.removeFromParent();
  }

  // the squirrel where the player is, facing their way: the body bobbing, the legs running and the tail swaying, all
  // with how fast they go; out of sight in the First-Person view (the camera is in its head)
  placeSquirrel(p, dt) {
    const sq = this.squirrel;
    sq.root.visible = this.cameraSystem?.activePresetId !== 'pov';
    sq.root.position.copy(p.position);
    sq.root.rotation.y = p.heading;
    const run = Math.min(1, Math.abs(p.speed || 0) / 8);
    this.gait = (this.gait || 0) + dt * (4 + 14 * run);
    const g = this.gait;
    sq.body.position.y = Math.abs(Math.sin(g)) * 0.07 * run;
    sq.body.rotation.x = Math.sin(g) * 0.12 * run; // rocking nose-down, tail-down as it bounds
    for (let i = 0; i < 4; i++) sq.legs[i].rotation.x = Math.sin(g + (i < 2 ? 0 : Math.PI)) * 0.9 * run;
    // the tail sways when still, and streams out behind (lower, further back) when running
    sq.tail.rotation.x = -0.15 * Math.sin(this.t * 2.5) * (1 - run) - 0.55 * run;
    sq.tail.rotation.z = 0.12 * Math.sin(this.t * 1.7) * (1 - run);
  }

  update(dt) {
    if (!this.active) return;
    if (this.cm.activeMode !== 'person') { this.quit(); return; }
    // taken somewhere else (the map, a landmark's teleport): a person again there, not pulled back to the Diag
    const at = this.cm.entities.person.position;
    if (Math.abs(at.x - CENTER.x) > HALF_X + 30 || Math.abs(at.z - CENTER.z) > HALF_Z + 30) { this.quit(); return; }
    this.t += dt;
    const p = this.cm.entities.person, pp = p.position;
    this.placeSquirrel(p, dt);
    const { nut, cap } = this.meshes;
    for (let i = 0; i < CAP; i++) {
      const s = this.slots[i];
      if (!s) continue;
      // a taken tree acorn: grows back after a while, up another of the trees
      if (s.regrow != null) {
        if ((s.regrow -= dt) <= 0) this.growInTree(i, this.acornTrees[Math.floor(Math.random() * this.acornTrees.length)]);
        continue;
      }
      if (!s.inTree) {
        // falling out of the tree: down with gravity, a small bounce, then still
        if (s.y > s.floor || s.vy !== 0) {
          s.vy -= GRAVITY * dt;
          s.y += s.vy * dt;
          if (s.y <= s.floor) { s.y = s.floor; s.vy = s.vy < -2 ? -s.vy * 0.3 : 0; }
        }
        s.life -= dt;
        if (s.life <= 0) { this.drop(i, pp, true); continue; } // gone: another drops somewhere else
      }
      // picked up: on the ground by how far across, up a tree by how far in every direction (climb to reach it)
      const dx = s.x - pp.x, dz = s.z - pp.z;
      const reach = s.inTree
        ? Math.hypot(dx, s.y - (pp.y + 0.4), dz) < PICKUP_RADIUS
        : dx * dx + dz * dz < PICKUP_RADIUS * PICKUP_RADIUS && Math.abs(s.y - pp.y) < 2;
      if (reach) { this.pickUp(i); continue; }
    }
    this.draw(nut, cap);
  }

  pickUp(i) {
    const s = this.slots[i];
    this.count++; this.lap++;
    log(`[acorns] picked up ${this.lap} / ${TARGET} (${this.count} in all)${s.inTree ? ' (from a tree)' : ''}`);
    if (s.inTree) this.slots[i] = { regrow: TREE_REGROW }; // grows back a while later
    else this.drop(i, this.cm.entities.person.position, true);
    // TODO (step 12): into the inventory
    if (this.lap >= TARGET) { this.win(); return; }
    const lines = ['Nom!', 'Got one!', 'Stashed it!', 'Acorn!'];
    this.notice(`${lines[this.count % lines.length]} ${this.lap} / ${TARGET}`, 2);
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
      if (!s || blinkOff) { nut.setMatrixAt(i, HIDDEN); cap.setMatrixAt(i, HIDDEN); continue; }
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
