# كورنيش — Corniche

A 3D night-driving arcade game that runs in the browser. Dodge traffic on a
lit city corniche, collect coins, hit checkpoint gates before the timer runs
out, and chain near misses to build your combo. The interface is Arabic (RTL).

The car and traffic models, the city, the sky, most textures and the sound
(Web Audio) are generated in code. Two small CC0 photo textures (asphalt and
paving) and the Google Fonts stylesheet are bundled.

## Run it

```sh
bun install
bun run dev        # http://localhost:3001 (Vite + the Worker in workerd)
bun run build      # dist/client (assets) + dist/fintech_landing/index.js (Worker)
bun run typecheck
bun test tests     # Worker API tests
```

## How to play

Your car accelerates by itself. Steer to avoid traffic, grab coins and pass
through the glowing checkpoint gate before the clock reaches zero.

- Checkpoint: +10 seconds.
- Crash: −4 seconds.
- Near miss: combo up to ×5.
- Nitro: drains while held; refills from coins, near misses and checkpoints.
- Coins: +25 points, +1.5 seconds.
- Game over: the result screen shows score, distance, top speed, coins and
  checkpoints. Your best score is saved in `localStorage` (`corniche-best-v1`).

### Controls

| Action | Keyboard | Touch |
|---|---|---|
| Steer left | `←` or `A` | Left arrow button |
| Steer right | `→` or `D` | Right arrow button |
| Brake | `↓` or `S` | Brake button |
| Nitro | `Shift` | Nitro button |
| Pause / resume | `P` or `Esc` | Pause button in the HUD |

The game pauses by itself when the browser tab goes to the background.

## Visuals and performance

The game is built to stay light: one direct render pass (no bloom or other
post-processing), three scene lights, no shadow maps (soft blob shadows
instead), and scenery drawn with cheap Lambert / unlit materials.

- **Photo textures** – CC0 photographs of asphalt and pavement from Poly Haven,
  compressed to 27 KB and 23 KB WebP, tinted for the night scene.
- **Clearcoat flake paint** – the orange hero car uses a physical clearcoat
  material with a procedural metallic-flake normal map.
- **Reflections** – a small baked night-city environment map (moon, horizon
  glow, neon blobs) gives the paint, glass and chrome glossy reflections at no
  per-frame cost.
- **Parallax occlusion mapping** – building facades use a custom shader with a
  height map in the texture alpha channel (wall high, windows recessed). Only
  near facades run the five-step loop; far ones sample once.
- **Leaf translucency** – palm fronds use an unlit shader that adds a warm
  backlight glow when the moon sits behind them.
- **Smoke** – a pool of soft sprites for tyre smoke (braking), nitro exhaust
  and crash bursts, drawn as a cheap fake-volumetric effect.
- **God rays** – additive light cones under every street lamp (one instanced
  draw call) plus the beacons on the checkpoint gate and the moon halo.
- **Not used, to keep it light** – cascaded shadow maps, heat-haze distortion
  and per-object motion blur all need extra passes or buffers; the game uses
  blob shadows and nitro speed streaks instead.
- **Adaptive resolution** – if the frame rate stays low, the render scale steps
  down (100% → 85% → 72% → 60%), and phones start without MSAA at 1× DPR.

Credits: `asphalt_03` and `concrete_pavement` textures by Poly Haven (CC0).

## Project layout

- `src/App.tsx` — app state machine (menu, playing, paused, over), keyboard
  input, best score and mute persistence.
- `src/game/engine.ts` — Three.js renderer, environment lighting, adaptive
  resolution, physics, collisions, checkpoints, camera, smoke pool, game
  loop.
- `src/game/world.ts` — sky, sea, road, buildings (parallax facade shader),
  neon signs, streetlights with light shafts, palms (translucent fronds),
  skyline and the checkpoint gate.
- `src/game/vehicles.ts` — procedural player coupe and traffic templates.
- `src/game/textures.ts` — canvas-drawn textures (facades with height map,
  signs, glow, smoke, light shaft, flake normal map, night environment) and
  the photo-texture loader.
- `src/assets/` — bundled CC0 asphalt and paving photos (Poly Haven).
- `src/game/audio.ts` — synthesized engine, tyre, wind and SFX.
- `src/game/types.ts` — shared game types.
- `src/ui/*` — menu, HUD, touch controls and overlays.
- `src/styles.css` — design tokens and all screen styles (responsive, plus a
  reduced-motion mode).
- `src/worker/index.ts` — Cloudflare Worker in front of the built assets. It
  also keeps small starter API routes (`/api/health`, `/api/subscribe`,
  `/api/contact`) shared with `src/lib/validate.ts` and covered by
  `tests/api.test.ts`.
- `deploy.json`, `wrangler.jsonc`, `scripts/postbuild.mjs` — Sites/Workers
  build setup. After `bun run build`, deploy `dist/` with the Sites tool.
  Internal names such as `fintech-landing` in `wrangler.jsonc` and
  `deploy.json` are kept so the existing deployment config stays valid.
