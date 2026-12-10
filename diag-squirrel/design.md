# Design: Diag Squirrel (acorn-collecting mini-game)

**Goal:** You're a squirrel on the Diag. Run around, grab acorns, and win once you've collected enough. Invisible walls keep you on the Diag. The acorns you collect go into an inventory you keep after the game. You can eat them for a speed boost, as a human or a squirrel, or bury them and dig them up later. Acorns drop from the Diag's trees and don't last long on the ground, and more of them are up in the trees, so you climb for them and bury what you want to keep.

**Decided (2026-12-10): a mode, not a mini-game, on the mode bar.** A **Squirrel** button sits next to Walk, Drive, Cycle, Fly and Paddle. It takes you straight to the middle of the Diag as a squirrel, and you stay one until you pick another mode. The F-at-the-M start described below was replaced by this. Every 10 acorns is a win with its time, and play carries on. Where this doc says "round", read "while you're a squirrel". See implementation.md step 11.

**Deadline:** today at 4:30 PM. Everything below is split into **Core** (must ship) and **Stretch** (only if there's time left).

---

## 1. How it fits into the existing app

The app already has two mini-games we can copy:

- `Web/js/fishing-play.js` (`FishingPlay` class)
- `Web/js/golf-play.js` (`GolfPlay` class)

Both work the same way, and our game follows that pattern:

| Piece | Where it lives today | What we do |
|---|---|---|
| The game class | `fishing-play.js`, `constructor({ scene, cm, cameraSystem, notice, soundOn, onChange })` | New file `Web/js/acorn-play.js` exporting `AcornPlay` with the same constructor |
| Created in | `main.js` ~line 1238 (`new GolfPlay(...)`, `new FishingPlay(...)`) | Add `const acorns = new AcornPlay({...})` next to them |
| Per-frame update | `main.js` ~line 3509 (`golf.update(dt); fishing.update(dt);`) | Add `acorns.update(dt);`. It runs **before** the player moves (`controllerManager.update` is at ~line 3517), so the walls do **not** go here (see §2, Invisible walls) |
| Start with F | `main.js` `getInOrOut()` ~line 2160–2168 | See §2, Start: the check goes **before** the bike, car and scooter checks |
| F button label | `main.js` ~line 1696 (`if (fishing.active) return 'Stop fishing'`) | Add `'Collect acorns'` near the M, `'Climb'` / `'Jump off'` at a tree while playing (§2b), and `'Stop collecting'` elsewhere while active |
| Key presses | `main.js` keydown `switch` ~line 3025 (`case 'KeyV'`, `'KeyN'`, `'KeyB'`, …) | Add `case 'KeyY'` (eat) and `case 'KeyU'` (bury or dig). Neither key is used anywhere in the app today |
| Control hints | `main.js` `controlHints.person` ~line 1629 | Add Eat and Bury hints, shown only while you hold acorns (§2c) |
| Save/load | `save()` / `load()` from `../lamp-game.js` | `acornBest` (best time), `acornStash` (inventory), `acornBuried` (buried spots) |
| Messages | `notice(text, secs)` | Score updates, inventory changes, the win message |

The on-foot player is `cm.entities.person` (`cm.activeMode === 'person'`).

### Where the Diag is

From `Web/js/diag-m.js` and `Web/js/city-config.js`:

- The block M is at world **x = 839.5, z = 300.5**. That's the center of the Diag.
- World units are **meters**, and **+z is north** (toward the Graduate Library).
- **Height to place things at:** `cm.personFloor(x, z)` (`controllers.js` ~line 4498). That's the height the player stands at, so it includes the paving that's raised over the ground. Don't use plain `groundHeight()` from `terrain.js`: the Diag's walks are laid a little above it (`diag-m.js` adds `LIFT.lawn`), so acorns there would be hidden under the paving.

---

## 2. Core gameplay (MVP)

### Start
1. Walk to the Diag M on foot (it's in the map's landmark list as "The Diag").
2. Within about 4 m of the M, the F hint reads **"Collect acorns"**. Press F to start.
3. Acorns appear around the Diag, and the message reads `Acorns: 0 / 10`.

**Making sure F starts the game.** F also gets you onto bikes, cars and scooters, and there are bike racks and e-bike docks by the Diag. In `getInOrOut()` (`main.js` ~2160), golf and fishing are checked before any vehicle. Put our checks in the same place:

```js
if (was === 'person' && acorns.active) {                                   // next to the golf/fishing quit lines
  if (p.climbing) { acorns.jumpOff(); return; }                            // on a trunk: F jumps off (§2b)
  const t = acorns.treeNear(p.position.x, p.position.z);
  if (t >= 0) { acorns.climb(t); return; }                                 // at a trunk: F climbs
  acorns.quit(); return;                                                   // anywhere else: F stops the game
}
if (was === 'person' && !p.sitting && !p.swing && !p.fallen && !p.chute && !p.onBus) {
  if (acorns.canStart(p.position.x, p.position.z)) { acorns.start(); return; }   // before teeToPlay / spotToFish
  ...
```

Within `START_RADIUS` of the M, F always starts the game, even with a bike nearby. Keep the radius small (4 m) so the bike racks still work from a few steps away. The F label (`main.js` ~1696) has to use the same check so the hint matches what F does.

### Play
- Move with the normal on-foot controls.
- **Invisible walls:** the box is kept in `controllers.js`, not in `AcornPlay.update()`. `acorns.update()` runs before the player moves each frame, so pushing them back there would let them through the wall for a frame and make them jitter at the edge. Instead:
  - `start()` sets `person.bounds = { minX, maxX, minZ, maxZ }`, and `quit()` deletes it.
  - In the on-foot update in `controllers.js` (the same function as `maxSpeed`, ~line 4015), right after the new x/z are worked out and **before** `personFloor` sets the height, add:

    ```js
    if (p.bounds) {
      p.position.x = Math.min(p.bounds.maxX, Math.max(p.bounds.minX, p.position.x));
      p.position.z = Math.min(p.bounds.maxZ, Math.max(p.bounds.minZ, p.position.z));
    }
    ```

  Nothing is drawn. Clamping the position is the whole wall.
- **Pickup:** if the player is within `PICKUP_RADIUS` of an acorn on the ground (x/z distance), remove that acorn, add 1 to the round count **and** 1 to the inventory (§2c). Show `Acorns: n / 10` with `notice()`, and play a sound if `soundOn()`.
  - **Cheeks full:** you can only carry `CHEEK_MAX` (5) acorns. With a full inventory you can't pick up more: `"Cheeks full! Bury some (U)."` Since `TARGET` (10) is more than 5, **every round needs at least one bury**, which teaches burying.
- **Acorns come from the trees** (see §2b for which trees). There are two kinds:
  - **Ground acorns** drop out of a tree and land **near it**, within `DROP_RADIUS` (1.5–4 m) of the trunk, at a random angle. When one spawns, it starts at canopy height and falls to the ground in about half a second (animate y with a little gravity and a small bounce). That way you can see where it came from, and a falling acorn is easy to spot.
  - **Tree acorns** sit up in the branches, and there are **more of them**: `TREE_ACORNS` (2–3) per tree versus about 1 on the ground under each. They're placed on the trunk side at heights from 2 m up to the climb top, and you can only reach them by climbing (§2b). They **don't** vanish. That's the reward for climbing.
- **Ground acorns don't last.** Each acorn on the ground has a lifetime of `ACORN_LIFE` (25 s). In the last `BLINK_SECS` (5 s) it blinks (toggle `visible` a few times a second), then disappears, as if another squirrel got it. A new one drops from a random tree (one not right next to the player), so there are always `SPAWN_COUNT` on the ground. You have to keep moving, and anything you want to keep has to be carried, then buried.
  - Store `{ mesh, x, z, y, vy, life, inTree }` per acorn. Count `life` down in `update(dt)` for ground ones only.
  - Pick a tree at least `RESPAWN_MIN_DIST` (15 m) from the player, so one doesn't drop on your head.
  - Stagger the first lifetimes (random 15–25 s) so they don't all vanish at once.
  - Pickup for tree acorns uses the full 3D distance (x, y and z), so you have to climb to them. Ground acorns only use x/z.

### Win
- At `TARGET` acorns: `notice("Winter's sorted! 10 acorns in 1:23.", 5)`, save the best time to `acornBest`, then end the game (remove leftover acorns, lift the walls). **The inventory is kept.**

### Quit
- Press F again, or switch out of on-foot mode (car, bike and so on): `quit()` removes the acorns and lifts the walls. Acorns already picked up stay in the inventory.

### Squirrel mode: reuse the human walking view
You play with the normal on-foot controller and camera, changed in two ways while the game is running. `quit()` sets both back.

**1. Different speed.** The walking top speed is hard-coded in `Web/js/controllers.js` ~line 4015:

```js
const maxSpeed = swimming ? 2.6 : 8.2;
```

Change it to multiply by two values on the person entity. Both default to 1, so normal walking is unchanged:

```js
const maxSpeed = (swimming ? 2.6 : 8.2) * (p.speedScale || 1) * (p.boost > 0 ? p.boostScale : 1);
```

- `speedScale` is the squirrel's speed. `AcornPlay.start()` sets it to `SQUIRREL_SPEED`, and `quit()` deletes it.
- `boost` is the seconds left on an eaten acorn's boost (§2c). Speed-ups therefore work as a human or a squirrel, and they stack with the squirrel's speed. `eat()` sets `p.boostScale = BOOST_SCALE` along with `p.boost`, so `controllers.js` doesn't have to import `acorn-play.js`.
- Optional: scale `turnRate`, on the next line, the same way so the squirrel turns quickly.

**2. Lower view.** The walking camera reads three fields on the person entity (`controllers.js` ~line 963, from `WALK_CAMERA = { d: 4.8, h: 2.4, y: -0.35 }` at ~line 315). `cameras.js` reads them every frame (~lines 695–708):

| Field | Walking | Squirrel (start here, tune in-game) |
|---|---|---|
| `chaseDistance` | 4.8 | 2.0 |
| `chaseHeight` | 2.4 | 0.5 |
| `cameraTargetOffset.y` | -0.35 | -1.2 |

`start()` saves the current three values and sets the squirrel ones. `quit()` restores the saved values. Chase needs no camera code changes.

### All three follow views as a squirrel
The app has three follow cameras (`CAMERA_PRESETS` in `Web/js/cameras.js` ~line 35), and **V** cycles through them: `chase` (3rd-Person Chase), `action` (Low-Angle Action) and `pov` (First-Person). All three have to work as a squirrel. Only `chase` reads its numbers from the player. The other two use fixed human heights for anyone on foot, so they need a small override each, the same way the kayak already overrides `pov` with `entity.pov`:

| View | Today, on foot (`cameras.js`) | Change | Squirrel values (tune in-game) |
|---|---|---|---|
| **Chase** | reads `chaseDistance`, `chaseHeight`, `cameraTargetOffset` (~695–708) | none: set the fields (above) | d 2.0, h 0.5, y -1.2 |
| **Action** | `case 'action'` ~line 714: side 0.95, back 2.8, camera 0.92 up, never below floor + 0.55, looks at 1.05 up | Read `entity.actionCam` if set: `const a = entity.actionCam;` then `side = a?.side ?? 0.95`, `back = a?.back ?? 2.8`, `lowY = y + (a?.y ?? 0.92)`, floor margin `a?.minY ?? 0.55`, look height `a?.lookY ?? 1.05` | `p.actionCam = { side: 0.35, back: 1.1, y: 0.2, minY: 0.12, lookY: 0.35 }`: a ground-skimming shot from behind and to the side |
| **First-Person** | `case 'pov'` ~line 732: eye 1.68 m up, 0.35 m forward; the kayak uses `entity.pov` | Add `else if (entity.pov) { fwdOffset = entity.pov.z; eyeY = entity.pov.y; }` after the kayak branch, for the person | `p.pov = { z: 0.45, y: 0.35 }`: squirrel's-eye height |

- `start()` sets `p.actionCam` and `p.pov`, and `quit()` deletes them. Plain walking is unchanged because both fall back to today's numbers.
- **First-Person and the model:** in `pov` the camera sits inside the squirrel model. Hide `this.squirrel` while `cameraSystem.activePresetId === 'pov'` (the app sets `cm.viewInside` for this, ~line 682), and show it again in the other two views. That means `AcornPlay` needs `cameraSystem` from its constructor, which the fishing game already gets.
- **Climbing:** see §2b, Cameras while climbing.
- Scenic cameras (the Diag, Burton Tower and so on) and the drone aren't follow views and need no changes.

### Squirrel persona
While the game runs, the walking character is hidden and you see a squirrel in its place.

**Hiding the human.** `controllers.js` draws the walking character in the branch at ~line 3215:

```js
} else if (!p.riding && !p.onBus && (this.activeMode === 'person' || dx * dx + dz * dz <= maxDistSq)) {
```

Add `&& !p.squirrel` to that condition. When it's false, the existing `else if (!p._charHidden)` branch (~line 3234) hides the character. That branch only finishes after a few frames (`p.crowd.updates > 2`), so test that the human really disappears. `start()` sets `person.squirrel = true`, and `quit()` deletes it. The movement, collisions and ground-following stay the same as walking. Only the character drawn changes.

**The squirrel model.** Built in `acorn-play.js` from basic shapes, all `MeshStandardNodeMaterial`, in one `THREE.Group`. It's about 3× real size so it reads well from the low camera:

| Part | Shape | Color |
|---|---|---|
| Body | `SphereGeometry`, stretched front to back | grey-brown `0x8a6a4a` |
| Head | smaller sphere at the front, a little higher | same |
| Ears | two small `ConeGeometry` | same |
| Eyes | two tiny black spheres | `0x111111` |
| Tail | 4–5 spheres that grow along a curve up and over the back (or one `TubeGeometry` along a `CatmullRomCurve3`) | lighter `0xa08060` |
| Legs | four short `CylinderGeometry` | darker `0x5a4530` |

**Following the player.** Each frame in `update(dt)`:

```js
const p = this.cm.entities.person;
this.squirrel.position.copy(p.position);
this.squirrel.rotation.y = p.heading;
// lively, scaled by how fast it's going (|p.speed|):
//   body bobs   y += |sin(t * 14)| * 0.08 * run
//   tail sways  tail.rotation.x = 0.3 * sin(t * 6)
```

Add the group to the scene in `start()`. Remove it and dispose its geometry and materials in `quit()`.

**Persona touches** (cheap):
- Start message: `"You're a Diag squirrel! Grab 10 acorns. Climb trees (F) for more, bury (U) to keep them."`
- Pickup messages rotate through a few lines, e.g. `"Nom! 4 / 10"`, `"Stashed it! 5 / 10"`.
- Win message: `"Winter's sorted! 10 acorns in 1:23."`

---

## 2b. Trees and climbing (Core)

### Which trees
- **Use the trees the app draws:** `details.made.treeField.obstacles()` (`Web/js/trees.js` ~line 1733 and ~1891). It lists every planted trunk as `{ x, z, r, kind: 'tree', trunk, height }`, and those trunks are already solid to the player. `main.js` passes it to `AcornPlay` as `trees: () => …`, and `findTrees()` keeps the ones inside the Diag box. On phones the tree field is streamed, so the list only has trees near the camera, which is fine because the player is on the Diag.
- **Not `REAL_TREES`:** checked on 2026-12-10 by decoding `tree-geodata.bin.gz`. The City's street-tree survey has **0 trees within 90 m of the Diag M**, since it's University land. The Diag's trees come from the canopy fill and park layouts in `street-details.js`.
- **Fallback:** if `findTrees()` finds none, ground acorns appear at random spots in the box, and no acorns go up in trees.
- **Sizes:** trunk radius is `trunk` (or `r`), and height is `height`, otherwise 12 m.

### Climbing
- **Starting:** within `CLIMB_REACH` (1.2 m) of a trunk, on foot and on the ground, the F hint reads **"Climb"**. Press F to start. **F handler order:** while the game is running, "Climb" (and "Jump off" when already climbing) comes **before** "Stop collecting", so F at a tree climbs instead of quitting. Quit is still F anywhere away from a tree, or getting into anything.
- **On the trunk:** set `person.climbing = { tree, angle, y, top }`.
  - Put the player on the side of the trunk they walked up from: `x = tree.x + cos(angle) * TRUNK_R`, `z = tree.z + sin(angle) * TRUNK_R`, facing the trunk.
  - **Forward/back** climb up and down at `CLIMB_SPEED` (3 m/s, times `speedScale` and `boost`), between the ground and `top` (60% of `h`, the canopy's lower edge).
  - **Turn keys** move around the trunk (change `angle`), so you can reach tree acorns on any side.
  - At the bottom, holding back steps off onto the ground.
- **Engine change (`controllers.js`):** the on-foot update snaps the player to the ground each frame (`personFloor`). It needs an early branch, like the existing `p.fallen` one at ~line 4000:

  ```js
  if (p.climbing) { this.climbStep(p, dt); return; }   // climbStep: read the keys, move y/angle, set position and heading
  ```

  Keep `climbStep` small and inside `controllers.js`, because that's where `this.keys` lives. `AcornPlay` only starts and ends the climb. Skip the wall clamp while climbing, since the tree is already inside the box.
- **Jumping off:** F, or Space, ends the climb. The player drops to the ground at the foot of the tree, `1 m` out from the trunk, with a small fall. The existing jump/fall code handles landing if `verticalVel` is set and `grounded` is false. If that's fiddly, just snap them to `personFloor`.
- **Squirrel model while climbing:** rotate it so its belly faces the trunk and its head points up (`rotation.x = -π/2` about its side, then face the trunk), and run the bob animation from the climb speed.
- **Cameras while climbing:** all three follow views have to work on the trunk.
  - **Chase:** pull back out to the walking values (d 4.8, h 2.4) so the trunk doesn't fill the screen.
  - **Action:** keep the squirrel values, which stay low next to the trunk and work well.
  - **First-Person:** look up the trunk by raising `cameraTargetOffset`, or leave it level if that's simpler.
- **Not allowed while climbing:** burying (U). Eating (Y) works, and gives a faster climb.
- **As a human?** Climbing is **squirrel only**, while the game is running. The "Climb" hint doesn't show otherwise.

---

## 2c. Acorn inventory: speed-ups and burying (Core)

Every acorn you pick up during the game also goes into an inventory that you keep after the game ends and after a page reload. It works **any time you're on foot**, as a human (game not running) or a squirrel (game running).

### The loop: grab, carry, bury
Ground acorns disappear (§2), and you can only carry a few. Burying is how you keep acorns:

| Where an acorn is | Safe? |
|---|---|
| On the ground | **No**: it blinks and disappears after ~25 s |
| In your cheeks (inventory) | Mostly: kept between rounds and reloads, but **at most 5**, and you **drop them all if you're knocked down** |
| Buried | **Yes**: kept forever, until you dig it up |

### The inventory ("cheeks")
- `this.stash`: a whole number, loaded with `load('acornStash') || 0`, and saved with `save('acornStash', n)` every time it changes.
- Picking up an acorn in the game adds 1, up to `CHEEK_MAX` (5). The round count (`n / 10`) and the inventory are separate: eating or burying acorns mid-game does **not** lower your progress toward the win.
- **Knocked down:** the app already knocks the walker down when hit by a car or something flying (`p.fallen` in `controllers.js`). In `update(dt)`, when `p.fallen` goes from unset to set and `stash > 0`, the acorns drop out. Put them back on the ground around the player as normal ground acorns with a fresh lifetime, so you can grab them again before they vanish. Set the inventory to 0, and show `"Ow! You dropped your acorns!"`. This works as a human too.
- Each change shows a short message: `"🌰 3 / 5"`.

### Eat → speed boost (Y)
- **Y** on foot with `stash > 0`: `stash -= 1`, and `person.boost = BOOST_SECS`, topping it back up to full if a boost is already running.
- `AcornPlay.update(dt)` counts it down **whether or not the game is running**: `if (p.boost > 0) p.boost -= dt`.
- The speed comes from the `maxSpeed` line in §2. Human: 8.2 → ~12 m/s. Squirrel: ~13 → ~20 m/s.
- Message: `"Crunch! Speed boost (6 s) · 🌰 2 / 5"`. Optional: play a sound.
- Getting into a car, onto a bike and so on cancels it: if `cm.activeMode !== 'person'`, set `p.boost = 0`.

### Bury or dig up (U)
- **U** on foot, standing on the ground (not swimming, sitting, on a swing or climbing):
  - **Next to a buried acorn** (within `PICKUP_RADIUS`) with room in your cheeks: dig it up. Remove the mound and add 1 to the inventory. Message: `"Found one! 🌰 4 / 5"`. With full cheeks: `"Cheeks full!"`, and the acorn stays buried.
  - **Otherwise, with `stash > 0`:** bury one at your feet. Subtract 1 from the inventory, add `{ x, z, when: Date.now() }` to `this.buried`, and save `acornBuried`. Leave a small dirt mound there. Message: `"Buried for winter · 🌰 2 / 5"`.
- **Mound mesh:** a flattened dark-brown half-sphere (`SphereGeometry` with the bottom half cut off, scaled y × 0.3), about 0.5 m across, at `cm.personFloor(x, z)`. All mounds share one geometry and one material. If there end up being lots of them, use one `InstancedMesh`.
- **Where you can bury:** anywhere on foot in the whole city, not just the Diag. Mounds are rebuilt from `acornBuried` when the page loads, in the constructor.
- **Limit:** at most `BURIED_MAX` (e.g. 30) buried at once, to keep phone memory low. Past that: `"Too many hidden stashes. Dig one up first!"`
- **Why bury?** It's the only way to keep more than 5 acorns, and the only way to keep them safe from vanishing or being dropped. You'll need to bury during every round (§2, Cheeks full). Stretch #2 adds a bonus for leaving them buried.
- **Burying mid-game** works inside the walls like anywhere else. Those mounds stay after the round ends.

### Keys and hints
- **Y** = Eat acorn, **U** = Bury / Dig. Both are free today (checked against `main.js`, `controllers.js` and `lamp-game.js`). Add them to the keydown `switch` in `main.js` ~line 3025 as `case 'KeyY': acorns.eat(); break;` and `case 'KeyU': acorns.buryOrDig(); break;`, and only act when `cm.activeMode === 'person'`.
- **Hints:** add `{ keys: ['KeyY'], does: 'Eat acorn', acorn: true }` and `{ keys: ['KeyU'], does: 'Bury acorn', acorn: true }` to `controlHints.person`. Show them only when `stash > 0` (or when standing on a mound: "Dig up"), filtered the way the existing `boat: true` and `siren: true` hints are. Call `onChange()` when the inventory changes so the hints update.
- **Gamepad and touch:** not in Core. Keyboard only (see §5).

---

### Tunable constants (top of `acorn-play.js`)

```js
const CENTER = { x: 839.5, z: 300.5 };   // the Diag M
const HALF_X = 70, HALF_Z = 70;          // Diag box half-size in meters; TUNE IN-GAME (see §4)
const TARGET = 10;                       // acorns needed to win
const SPAWN_COUNT = 12;                  // ground acorns kept on the ground at once (dropped near trees)
const TREE_ACORNS = 3;                   // acorns up in each tree (more than drop to the ground); don't vanish
const DROP_RADIUS = [1.5, 4];            // ground acorns land this far from the trunk (min, max)
const PICKUP_RADIUS = 1.5;               // meters
const START_RADIUS = 4;                  // how close to the M you must be to start (small, so nearby bike racks still work)
const SQUIRREL_SPEED = 1.6;              // times normal walking top speed (8.2 m/s → ~13 m/s)
const SQUIRREL_CAM = { d: 2.0, h: 0.5, y: -1.2 };  // low chase camera; TUNE IN-GAME
const SQUIRREL_ACTION = { side: 0.35, back: 1.1, y: 0.2, minY: 0.12, lookY: 0.35 };  // Low-Angle Action view; TUNE
const SQUIRREL_POV = { z: 0.45, y: 0.35 };                // First-Person eye; TUNE
const BOOST_SCALE = 1.5;                 // speed times this while a boost runs (put on p.boostScale)
const BOOST_SECS = 6;                    // how long one eaten acorn lasts
const CHEEK_MAX = 5;                     // most acorns you can carry; less than TARGET so every round needs a bury
const ACORN_LIFE = 25;                   // seconds an acorn lasts on the ground
const BLINK_SECS = 5;                    // it blinks for this long before vanishing
const RESPAWN_MIN_DIST = 15;             // new acorns appear at least this far from the player
const BURIED_MAX = 30;
const TRUNK_R = 0.4;                     // trunk radius the squirrel clings at
const CLIMB_REACH = 1.2;                 // how close to a trunk "Climb" shows
const CLIMB_SPEED = 3;                   // m/s up and down the trunk
const DEFAULT_TREE_H = 12;               // when the tree's height isn't known; climb top = 60% of it
```

---

## 3. `AcornPlay` class sketch

```js
// Web/js/acorn-play.js
import * as THREE from 'three/webgpu';
import { save, load } from '../lamp-game.js';

export class AcornPlay {
  constructor({ scene, cm, cameraSystem, notice, soundOn, onChange, trees }) {
    this.scene = scene; this.cm = cm; this.cameraSystem = cameraSystem;
    this.notice = notice; this.soundOn = soundOn; this.onChange = onChange;
    this.active = false;
    this.trees = [];                          // [{ x, z, r, h }] on the Diag (§2b): the drawn trees' trunks in the box
    this.acorns = [];                         // { mesh, x, y, z, vy, life, inTree } for this round
    this.count = 0;                           // this round's pickups
    this.t = 0;                               // seconds since start
    this.best = load('acornBest') || null;
    this.stash = load('acornStash') || 0;     // inventory ("cheeks"), at most CHEEK_MAX, kept between rounds and reloads
    this.buried = load('acornBuried') || [];  // [{ x, z, when }]
    this.wasFallen = false;
    // build one mound mesh per buried spot (shared geometry + material)
  }

  canStart(x, z) { return Math.hypot(x - CENTER.x, z - CENTER.z) < START_RADIUS; }
  treeNear(x, z) { /* index of a tree within CLIMB_REACH + TRUNK_R, or -1; only while active */ }

  start() {
    // TREE_ACORNS per tree up in the branches (inTree, no lifetime);
    // SPAWN_COUNT ground acorns dropped near random trees, first lifetimes staggered 15–25 s;
    // ground y = this.cm.personFloor(x, z) + a small lift; one geometry and one material for all of them
    const p = this.cm.entities.person;
    this.savedCam = { d: p.chaseDistance, h: p.chaseHeight, y: p.cameraTargetOffset.y };
    p.chaseDistance = SQUIRREL_CAM.d; p.chaseHeight = SQUIRREL_CAM.h; p.cameraTargetOffset.y = SQUIRREL_CAM.y;
    p.actionCam = SQUIRREL_ACTION;            // Low-Angle Action view (cameras.js reads it)
    p.pov = SQUIRREL_POV;                     // First-Person eye (cameras.js reads it)
    p.speedScale = SQUIRREL_SPEED;
    p.squirrel = true;                        // hides the human (controllers.js); this.squirrel model shown instead
    p.bounds = { minX: CENTER.x - HALF_X, maxX: CENTER.x + HALF_X, minZ: CENTER.z - HALF_Z, maxZ: CENTER.z + HALF_Z };
    this.active = true; this.count = 0; this.t = 0;
    this.notice(`You're a Diag squirrel! Grab ${TARGET} acorns. Climb trees (F) for more, bury (U) to keep them.`, 4);
    this.onChange();
  }

  update(dt) {
    const p = this.cm.entities.person;
    // boost runs down always, as a human or a squirrel
    if (p.boost > 0) p.boost = this.cm.activeMode === 'person' ? p.boost - dt : 0;
    // knocked down (human or squirrel) → the acorns spill out
    if (p.fallen && !this.wasFallen && this.stash > 0) { /* drop them around p as ground acorns, stash = 0, notice */ }
    this.wasFallen = !!p.fallen;
    if (!this.active) return;
    if (this.cm.activeMode !== 'person') return this.quit();
    this.t += dt;
    // walls are kept in controllers.js (p.bounds), not here
    // squirrel model follows p.position / p.heading (tilted up the trunk while p.climbing), bob + tail sway;
    //   hidden while this.cameraSystem.activePresetId === 'pov'
    // ground acorns: falling ones drop to the floor; life -= dt, blink in the last BLINK_SECS, at 0 → remove
    //   and drop a new one near a tree at least RESPAWN_MIN_DIST from the player
    // pickups: ground ones by x/z distance, tree ones by 3D distance; if stash >= CHEEK_MAX → "Cheeks full!"
    //   else count += 1, this.addToStash(1)
    // ...if count reaches TARGET → this.win()
  }

  addToStash(n) { this.stash = Math.max(0, Math.min(CHEEK_MAX, this.stash + n)); save('acornStash', this.stash); this.onChange(); }

  eat() {
    if (this.cm.activeMode !== 'person' || this.stash <= 0) return;
    this.addToStash(-1);
    const p = this.cm.entities.person;
    p.boost = BOOST_SECS; p.boostScale = BOOST_SCALE;
    this.notice(`Crunch! Speed boost · 🌰 ${this.stash} / ${CHEEK_MAX}`, 2);
  }

  buryOrDig() {
    // on foot and on the ground only (not climbing, swimming, sitting, on a swing)
    // near a mound → dig if stash < CHEEK_MAX: remove it, addToStash(1), save('acornBuried', ...)
    // else if stash > 0 and buried.length < BURIED_MAX → bury: addToStash(-1), push { x, z, when }, add mound, save
  }

  climb(i)  { /* p.climbing = { tree: this.trees[i], angle: from the player's side, y: floor, top: 0.6 * h };
                 Chase camera back to the walking values while climbing */ }
  jumpOff() { /* delete p.climbing, drop at the foot of the tree, squirrel Chase camera back */ }

  win()  { /* notice the time, save acornBest if faster, then quit(): the stash is kept */ }
  quit() {
    // restore the walking view and speed; the inventory and buried acorns are NOT touched
    const p = this.cm.entities.person;
    if (p.climbing) this.jumpOff();           // never leave them up a tree
    if (this.savedCam) { p.chaseDistance = this.savedCam.d; p.chaseHeight = this.savedCam.h; p.cameraTargetOffset.y = this.savedCam.y; }
    delete p.speedScale; delete p.squirrel; delete p.bounds; delete p.actionCam; delete p.pov;
    /* remove the squirrel model and this round's acorn meshes, dispose their geometry, active = false, onChange() */
  }
}
```

**Acorn mesh (no assets needed):** a brown `SphereGeometry(0.15)` slightly stretched on y, plus a darker `CylinderGeometry` cap on top, in a `THREE.Group`. Use `MeshStandardNodeMaterial`, as `diag-m.js` does. Make them about 3× real size so they're visible from the walking camera.

---

## 4. Tuning the invisible walls

`HALF_X`/`HALF_Z = 70` is a placeholder. To fit the real Diag:

1. Walk to each edge of the Diag lawn (State St side, East U side, the Graduate Library to the north, the Union/Fishbowl side to the south).
2. Log `cm.entities.person.position` at each edge, with `log()` from `lamp-game.js` or the console.
3. Set `CENTER`/`HALF_X`/`HALF_Z` from those numbers.

Core stays an **axis-aligned box** because it's the fastest. The real Diag is ringed by buildings, so a box will either include some building corners or cut off some lawn. Pick the box that keeps the lawn and let the buildings' own collisions handle their corners. If that looks bad, see Stretch #4.

---

## 5. Stretch goals (only after Core works)

Roughly in order of value for time spent:

1. **Timer on screen.** Show elapsed time in the notice and "Best: 1:23" at the start.
2. **A bonus for burying.** A buried acorn left for a real day (`Date.now() - when > 24 h`) digs up as **2**: "it grew". Or a forgotten acorn grows into a little sapling mesh where it was buried, as real squirrels' forgotten acorns do.
3. **Golden acorns.** One rare acorn at the very top of a random tree, worth 3.
4. **Polygon walls.** Replace the box with a hand-traced polygon of the Diag. Use a point-in-polygon test, and push back to the nearest edge when outside.
5. **Gamepad and touch for eat and bury.** Gamepad: pick two buttons not used on foot. Touch: two small buttons in `TouchControls`, shown when `stash > 0`.
6. **Inventory on screen.** A small permanent acorn counter in the corner while on foot, instead of only messages.
7. **Map marker.** Push an entry into `LANDMARKS`, the way fishing spots do in `main.js` ~line 1246, so the map shows where to start. Optionally do the same for your buried acorns.
8. **Shake a tree.** Jumping off a tree knocks 1–2 extra acorns down to the ground under it.

---

## 6. Build order and timeline (until 4:30)

| # | Task | Est. |
|---|---|---|
| 1 | Create `acorn-play.js` with the constructor, `start`, `quit`, and an empty `update` | 15 min |
| 2 | Wire into `main.js`: construct, `update(dt)`, F to start/stop **before the vehicle checks**, F label | 20 min |
| 3 | Trees: the Diag's trunks from `treeField.obstacles()`, check them in-game | 15 min |
| 4 | Spawn acorns: ground ones dropped near trees (falling animation), tree ones in the branches, at `cm.personFloor()` | 25 min |
| 5 | Pickup and count with `notice`; ground acorns' lifetime, blink and respawn | 20 min |
| 6 | Invisible walls: `p.bounds` clamp in `controllers.js`, then tune the box in-game | 20 min |
| 7 | Squirrel mode: `speedScale` × `boost` in `maxSpeed`, Chase camera fields in `start()`/`quit()` | 15 min |
| 8 | Action and First-Person views: `entity.actionCam` and `entity.pov` in `cameras.js`; hide the model in First-Person; tune all three with V | 20 min |
| 9 | Squirrel persona: hide the human (`!p.squirrel`), build the squirrel model, make it follow the player, bob and tail sway, squirrel messages | 30 min |
| 10 | Climbing: F "Climb" at a trunk, `climbStep` in `controllers.js`, around the trunk, jump off, model tilt, cameras | 45 min |
| 11 | Win message, best time saved | 10 min |
| 12 | Inventory: `stash` saved, +1 per pickup, cheeks full at 5, spill on knockdown | 15 min |
| 13 | Eat (Y): boost countdown, works as human and squirrel, hints | 15 min |
| 14 | Bury / dig (U): mounds, `acornBuried` saved and rebuilt on load, limit | 25 min |
| 15 | Playtest end to end (checklist §7) | 15 min |
| — | **Core done: about 5 h of work.** | |

**⚠ This doesn't fit before 4:30 for one person.** It's about 5 hours of focused work, and probably more with debugging. Options:
- **Split it across the team.** These parts barely touch each other:
  - **A:** steps 1–6 (game, trees, acorns, walls) in `acorn-play.js` and `main.js`
  - **B:** steps 7–10 (squirrel speed, cameras, model, climbing) in `controllers.js` and `cameras.js`, plus the model in `acorn-play.js`
  - **C:** steps 12–14 (inventory, eat, bury)

  Agree on the entity fields first (`speedScale`, `boost`, `bounds`, `squirrel`, `climbing`, `actionCam`, `pov`) so everyone codes against the same names. Then step 11 and the playtest come together at the end.
- **Or cut, in this order,** keeping the game playable at each step:
  1. Squirrel model → just body, head and tail spheres (saves ~20 min).
  2. Climbing → no moving around the trunk, no model tilt, Chase camera only (saves ~20 min).
  3. Knockdown spill → skip (saves ~5 min).
  4. Bury/dig → bury only: mounds are decoration and aren't saved, and there's no digging (saves ~15 min).
  5. Eat hints → skip the conditional hints, and just mention Y/U in the start message (saves ~5 min).

**Cut line:** if it's 4:00 and steps 1–6 and 11 aren't done, stop adding things and make sure F-to-start, pickup, walls and win work.

---

## 7. Test checklist

**Game**
- [ ] F near the M shows "Collect acorns" and starts the game, even with a bike rack nearby. F away from it does not
- [ ] A few steps away from the M, F still gets on a nearby bike as normal
- [ ] Acorns sit on the ground (not floating, not hidden under the paving) on both the lawn and the walks
- [ ] Walking into a wall stops you smoothly (no jitter), and you can't get out in any direction, at walking, squirrel or boosted speed
- [ ] The count goes up by exactly 1 per acorn, and a collected acorn disappears
- [ ] The win message shows at 10, and the game ends
- [ ] F mid-game quits cleanly: acorns gone, walls lifted
- [ ] Getting on a bike or scooter mid-game quits cleanly
- [ ] Reloading the page keeps the best time

**Acorns and trees**
- [ ] The Diag's trees are found (`this.trees.length` > 0) and line up with the trunks drawn on screen
- [ ] Ground acorns fall from canopy height and land near a tree, not in the open or inside a trunk
- [ ] Ground acorns blink, then vanish after ~25 s, and a new one drops somewhere else (never right on the player)
- [ ] Tree acorns stay put, and can only be picked up by climbing to them
- [ ] With 5 in your cheeks you can't pick up more until you bury or eat one, and a round still finishes at 10

**Squirrel**
- [ ] While playing, the camera is low and close, and you move faster than walking
- [ ] V cycles Chase, Low-Angle Action and First-Person, and all three sit at squirrel height. In First-Person the squirrel model isn't in the way
- [ ] Out of the game, all three views are exactly as before
- [ ] While playing, you see a squirrel, not the human (wait a second: hiding takes a few frames), and it turns and moves with you
- [ ] After winning or quitting, the squirrel is gone, and the human, walking speed and camera are back to normal
- [ ] Normal walking (never started the game) is unchanged

**Climbing**
- [ ] At a trunk, F shows "Climb" and climbs instead of quitting the game
- [ ] Forward/back go up and down, you can't go above the top or below the ground, and the turn keys go around the trunk
- [ ] F or Space jumps off and lands you at the foot of the tree
- [ ] Quitting or getting knocked down mid-climb leaves you on the ground, not floating
- [ ] All three camera views work on the trunk

**Inventory**
- [ ] After a win, the inventory shows the acorns collected, and it survives a page reload
- [ ] Y as a human: you're faster for ~6 s, and the inventory drops by 1
- [ ] Y as a squirrel mid-game: you're faster than squirrel speed, and the round count doesn't drop
- [ ] Y with 0 acorns does nothing. Y in a car does nothing, and a running boost ends when you get in
- [ ] U buries: a mound appears, and the inventory drops by 1. U on a mound digs it up: the mound goes, and the inventory goes up by 1
- [ ] Buried mounds are still there after a reload, and can be dug up
- [ ] The bury limit (30) shows its message and doesn't bury more
- [ ] Knocked down while carrying acorns: they spill on the ground around you and can be picked up again before they vanish. Buried ones are untouched
- [ ] Works on a phone (touch controls), and the game still plays without Y/U: the app cares about phone memory, so reuse one geometry and one material for acorns and for mounds
