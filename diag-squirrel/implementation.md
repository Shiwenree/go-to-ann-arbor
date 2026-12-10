# Diag Squirrel: implementation steps

The step-by-step build plan for [`design.md`](design.md). Each step lists what to change, where, and how to check it. Tick steps off here as they land.

**How to run it:** serve `Web/` with any static server, e.g. `cd Web && python3 -m http.server 8000`, then open <http://localhost:8000>. Click **Squirrel** on the mode bar. Lines tagged `[acorns]` in the browser console show what the game is doing.

**Shared names.** If people work in parallel, agree on these first. They're fields on the walking player, `cm.entities.person`, that `acorn-play.js` sets and `controllers.js` / `cameras.js` read:

| Field | Set by | Read by | Meaning |
|---|---|---|---|
| `speedScale` | `start()` / `quit()` | `controllers.js` `maxSpeed` | squirrel speed multiplier |
| `boost`, `boostScale` | `eat()` | `controllers.js` `maxSpeed` | seconds of speed boost left, and its multiplier |
| `bounds` | `start()` / `quit()` | `controllers.js` on-foot update | `{ minX, maxX, minZ, maxZ }`: the invisible walls |
| `squirrel` | `start()` / `quit()` | `controllers.js` draw branch | hide the human |
| `climbing` | `climb()` / `jumpOff()` | `controllers.js` `climbStep` | `{ tree, angle, y, top }` |
| `actionCam`, `pov` | `start()` / `quit()` | `cameras.js` | squirrel camera overrides |

---

## Status

| # | Step | Owner | Status |
|---|---|---|---|
| 1 | `acorn-play.js` skeleton | Claude | ✅ done, tested |
| 2 | Wire into `main.js` | Claude | ✅ done, tested |
| 3 | Find the Diag's trees | Claude | ✅ done, tested |
| 4 | Spawn acorns: ground and tree, glimmer | Claude | ✅ done, tested (glimmer: check in-game) |
| 5 | Pickup, count, lifetime, blink, respawn | Claude | ✅ done, tested |
| 6 | Invisible walls, out to the four streets | Claude | ✅ done (check in-game) |
| 7 | Squirrel speed and Chase camera | Claude | ✅ done (check in-game) |
| 8 | Action and First-Person cameras | Claude | ✅ done (check in-game) |
| 9 | Squirrel model, hide the human | Claude | ✅ done (check in-game) |
| 10 | Climbing | Claude | ✅ done (check in-game) |
| 10b | Dogs chase the squirrel | Claude | ✅ done (check in-game) |
| 11 | Mode on the mode bar, wins every 10, best time | Claude | ✅ done (check in-game) |
| 12 | Inventory (cheeks), knockdown spill | | ⬜ |
| 13 | Eat (Y): speed boost | | ⬜ |
| 14 | Bury / dig (U) | | ⬜ |
| 15 | Playtest (design §7) | | ⬜ |

---

## 1. `acorn-play.js` skeleton ✅
**File:** `Web/js/acorn-play.js` (new)
- `AcornPlay` class, constructed the way `FishingPlay` is: `{ scene, cm, cameraSystem, notice, soundOn, onChange, trees }`.
- `canStart(x, z)`, `start()`, `update(dt)`, `quit()`, with constants at the top (design §2).
- `update()` calls `quit()` if the player leaves on-foot mode (car, bike and so on).

**Check:** the page loads with no errors in the console.

## 2. Wire into `main.js` ✅
**File:** `Web/js/main.js`
- Import `AcornPlay`, then construct `acorns` right after `fishing`, passing `trees: () => details.made.treeField?.obstacles?.() || []`.
- `getInNow()`: shows `'Stop collecting'` while a round is running, and `'Collect acorns'` within 4 m of the M. That check comes before golf, fishing and vehicles.
- `getInOrOut()`: F stops a running round. Otherwise, at the M, F starts one, **before** the tee, fishing and vehicle checks.
- `acorns.update(dt)` next to `golf.update` / `fishing.update`.
- `resetGame()` quits a running round.

**Check:** at the M, the F hint reads "Collect acorns", and F starts a round. F again shows "Stop collecting" and stops it. A step or two away, F still gets on a bike as normal.

## 3. Find the Diag's trees ✅
**File:** `acorn-play.js` `findTrees()`
- Reads the drawn trees' trunks (`treeField.obstacles()`: `{ x, z, r, kind, trunk, height }`) and keeps those inside the Diag box.
- **Not `REAL_TREES`:** the City's survey has 0 trees on the Diag (design §2b).
- With no trees found, ground acorns fall back to random spots in the box.

**Check:** the console shows `[acorns] N trees on the Diag` with N > 0. Acorns land around trunks you can see. If N is 0, the tree field may not have streamed in yet (on phones). Look at `treeField.obstacles().length` from the console.

## 4. Spawn acorns ✅
- **Glimmer:** the nut material is polished (roughness 0.28, metalness 0.25), with a faint warm glow plus a bright golden glint now and then. Each acorn gets its own timing from its instance number, so they twinkle one at a time, not all together.
**File:** `acorn-play.js` `start()`, `drop()`, `draw()`
- Two `InstancedMesh`es, one for the nut and one for the cap, sharing one geometry and one material each, with capacity `SPAWN_COUNT + TREE_ACORNS × MAX_ACORN_TREES` (12 + 48). They're built once and reused between rounds.
- **Ground acorns:** `SPAWN_COUNT` (12) land 1.5–4 m from a random trunk, at `cm.getGroundHeight(x, z, 'person')`, the height the player stands at. That avoids the paving hiding them.
- **Tree acorns:** 3 each on up to 16 random Diag trees, around the trunk, from 2 m up to 60% of the tree's height. They don't vanish.
- Each acorn turns slowly so it catches the light.

**Check:** acorns sit on the ground (lawn **and** walks), not floating, not buried. Acorns are visible up on trunks.

## 5. Pickup, count, lifetime, blink, respawn ✅
**File:** `acorn-play.js` `update()`, `pickUp()`
- **Ground pickup:** within 1.5 m across, and less than 2 m up or down. **Tree pickup:** within 1.5 m in 3D, so only reachable by climbing (step 10).
- Messages: `"Nom! 3 / 10"` and so on.
- **Ground acorns:** 25 s lifetime (the first ones are staggered 15–25 s). They blink for the last 5 s, then vanish. A replacement **falls from the canopy** of a tree at least 15 m from the player, with gravity and a small bounce.
- A picked-up ground acorn is replaced the same way. Picked-up tree acorns aren't restocked this round.

**Check:** walking over an acorn picks it up, and the count goes up by exactly 1. Wait 20 s without moving: acorns blink and vanish, and new ones fall from trees elsewhere. There are always 12 on the ground. Tree acorns can't be grabbed from the ground.

**Not yet:** reaching 10 doesn't do anything yet (step 11). Pickups don't go into the inventory yet (step 12).

---

## 6. Invisible walls
**Files:** `acorn-play.js` `start()` / `quit()`; `controllers.js` on-foot update (~line 4015)
- `start()`: `p.bounds = { minX: CENTER.x - HALF_X, maxX: CENTER.x + HALF_X, minZ: …, maxZ: … }`. `quit()`: `delete p.bounds`.
- `controllers.js`: right after the new x/z are worked out, and before `personFloor` sets the height, clamp `p.position.x/z` into `p.bounds` (design §2, Invisible walls).
- Tune `CENTER` / `HALF_X` / `HALF_Z`: walk to each edge of the Diag lawn, log the position (design §4).

**Check:** you can't leave in any direction, with no jitter at the wall. Out of the game, walking is unchanged.

## 7. Squirrel speed and Chase camera
**Files:** `controllers.js` ~4015; `acorn-play.js`
- `const maxSpeed = (swimming ? 2.6 : 8.2) * (p.speedScale || 1) * (p.boost > 0 ? p.boostScale : 1);`
- `start()`: save `chaseDistance`, `chaseHeight` and `cameraTargetOffset.y`, then set `SQUIRREL_CAM` (d 2.0, h 0.5, y -1.2) and `p.speedScale = 1.6`. `quit()`: restore them and delete `speedScale`.

**Check:** faster and lower while playing, and back to normal after.

## 8. Action and First-Person cameras
**File:** `cameras.js` `case 'action'` (~714) and `case 'pov'` (~732)
- Action: read `entity.actionCam` for `side`, `back`, `y`, `minY` and `lookY`, falling back to today's numbers.
- First-Person: `else if (entity.pov) { fwdOffset = entity.pov.z; eyeY = entity.pov.y; }` after the kayak branch.
- `acorn-play.js`: set and delete `p.actionCam` / `p.pov`. Hide the squirrel model while `cameraSystem.activePresetId === 'pov'`.

**Check:** V cycles all three follow views at squirrel height, and all three are unchanged out of the game.

## 9. Squirrel model, hide the human
**Files:** `controllers.js` ~3215; `acorn-play.js`
- Add `&& !p.squirrel` to the walking character's draw condition.
- Build the squirrel from basic shapes (design §2, Squirrel persona). Each frame, follow `p.position` / `p.heading`, with bob and tail sway.

**Check:** a squirrel, not a person, while playing (allow a second for the hiding to take effect). The human is back after.

## 10. Climbing
**Files:** `controllers.js` (new `climbStep`, early branch in the on-foot update); `acorn-play.js` (`treeNear`, `climb`, `jumpOff`); `main.js` F handler and label
- Design §2b, Climbing. The F order while playing: jump off (if climbing) → climb (at a trunk) → stop.

**Check:** design §7, Climbing.

## 11. Mode, wins every 10, best time ✅
**Update: on the mode bar.** Squirrel is now a 6th button on the mode bar, next to Walk, Drive, Cycle, Fly and Paddle, and in the touch bar's list. Clicking it takes you straight to the block M as a squirrel (`main.js` `beSquirrel()`, `DIAG_START` in `acorn-play.js`). Clicking any other mode turns you back into a person: Walk leaves you on the Diag on foot, and the others go as normal. F no longer starts or stops it, and as a squirrel F does nothing (it'll climb, step 10). The gamepad bumpers cycle through Squirrel too. Being teleported away (the map, a landmark) also ends it.

**Decided: a mode, not a mini-game.** F at the M reads **"Be a squirrel"**. You stay a squirrel, inside the walls, until F again (**"Be a person"**) or until you get into something.
- Every `TARGET` (10) acorns is a win: `"Winter's sorted! 10 acorns in 1:23 (new best!)"`. The best time is saved as `acornBest`, then the count starts toward the next 10.
- Tree acorns grow back 45 s after they're taken, up another acorn tree, so the trees never run dry.

**Check:** the 10th acorn shows the win and you stay a squirrel. The 20th shows another win, with the best time compared.

## Changes since steps 1–11 (2026-12-10)
- **Bigger area:** the walls now run out to the four streets around the Diag: S State St (west, x 631), Church St (east, x 1126), N University (z 124) and S University (z 512), a few metres in from each street's centre line (from `city-geodata.js`). There are 24 ground acorns over the whole area, and up to 24 acorn trees.
- **Speed capped:** the squirrel runs at 0.75× walking speed (about 6 m/s), with a hard cap of 8 m/s (`p.speedCap`) that even a boost can't pass. Climbing goes 3 m/s.
- **Squirrel drawn by `controllers.js`:** `poseCharacters()` calls `p.squirrelBody.place()` after the player has moved, right where the person would be drawn. The console logs `[acorns] squirrel drawn at …` once.
- **Chase camera fix:** the walking code eased the camera back to the walking framing every frame, which undid the squirrel's low camera. It now eases toward `p.walkCam` when that's set.
- **Climbing (step 10):** F at a trunk (within 0.7 m of its side) climbs (`acorns.pressF()`). Forward goes up, back goes down, ←/→ go round the trunk, and F or Space jumps off. Coming all the way down steps you off. This is handled by `controllers.js` `climbStep()` and `leaveTrunk()`. The squirrel turns head-up on the trunk, and the Chase camera pulls back to `SQUIRREL_CLIMB_CAM`.
- **Dogs (10b):** walkers' dogs (`crowd-props.js` `dogChase`) chase a running squirrel within 9 m, at 6.8 m/s, for up to 7 s, and at most 35 m from their owner. Up a tree you're safe, and the dog waits at the foot. If it catches you, you lose an acorn from the count toward the next win. Then it goes back to its owner and rests for 20 s. While you're a squirrel, more walkers near the Diag have dogs (`pedestrian-system.js` `dressFor`).

- **Squirrel visible (fix):** the town's scene stops working out world matrices on its own once it's built (`main.js`: `scene.matrixWorldAutoUpdate = false`). Every moving model updates its own each frame, and the squirrel didn't, so it was drawn at the world origin. `placeSquirrel()` now calls `root.updateMatrixWorld(true)`.
- **Solid trees (fix):** tree colliders are a thin fixed box whatever the trunk's girth, so a squirrel could end up inside a thick trunk, and First-Person could see through it. Trunks now push the squirrel out to the bark plus 0.55 m (`p.solidTrunks`, `p.trunkGap` in `controllers.js`). The First-Person eye sits back (z -0.1, or -0.8 on a trunk), so the bark stays beyond the camera's 0.35 m near plane. The Chase camera is higher (d 2.6, h 1.2), so the tail doesn't fill the view.
- **Dogs** ease to a stop where they're heading, so one waiting under a tree stops 1.3 m off instead of sliding into it.

## Functional test
`node diag-squirrel/test-squirrel.mjs` (with `Web/` served on :8000) opens the app in headless Chrome with `?squirreltest` and plays through: mode bar, walls, pace cap, pickups, an acorn expiring, climbing up and down, a win, dogs chasing and waiting under a tree, being caught, Walk, and Drive. It checks the game's state, not how it looks. **34 / 34 pass** (2026-12-10).

- **Steps 12–14 done (2026-12-10):** cheeks hold 5 (`acornStash`, saved); full cheeks leave acorns where they are; a knockdown spills them all, and a dog catch spills one (grab it back before it's gone). Y eats one (6 s, ×1.5, still capped at 8 m/s as a squirrel); U buries one as a mound (`acornBuried`, saved, at most 30) or digs one up. Y/U hints show only when they'd do something. Works as a person too.
- **Tail:** one bushy, spiky tube (`fluffyTail`), not balls. **Key hints:** moved to a column on the right, above the gauge.
- Functional test: **47 / 47 pass**.

## 12. Inventory (cheeks), knockdown spill
- `stash` (max 5), saved as `acornStash`. Full cheeks block pickup. Getting knocked down spills them as ground acorns (design §2c).

## 13. Eat (Y): speed boost
- `main.js` keydown: `case 'KeyY'`. `eat()` sets `p.boost` / `p.boostScale`. `update()` counts it down even when the game isn't running.

## 14. Bury / dig (U)
- `main.js` keydown: `case 'KeyU'`. Mounds share one geometry, are saved as `acornBuried` and rebuilt on load, up to 30 of them.

## 15. Playtest
- Go through design §7.
