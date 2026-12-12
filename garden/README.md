# Rainstorm at One Millimeter

A maximum-ambition Three.js experience: the familiar garden, seen from ant-high on a leaf
during a glorious bombardment. Everything is procedural — no external assets — rendered with
instanced water systems, springy vertex-flex terrain, macro-wildlife rigs, and a standing
depth-of-field/bloom post chain that sells the scale.

**three.js r0.187.0**, vendored under `vendor/three/` and pinned by an import map:

```html
<script type="importmap">
{ "imports": {
    "three": "./vendor/three/build/three.module.js",
    "three/addons/": "./vendor/three/examples/jsm/"
} }
</script>
```

All imports use only those two specifiers.

## Run

```bash
python3 -m http.server 8123 --directory garden
# open http://localhost:8123
```

(Any static file server works — there is no build step.)

## Controls

| input | action |
|---|---|
| click | pointer-lock look |
| WASD / arrows | walk the flexing leaf (ground-following, springy) |
| F | toggle free flight (Space rise, C sink) — fly the canyon up to the poppy canopy |
| R | reset to the plateau vantage |
| 1–7 | shot presets: plateau · nose-to-drop · crown-splash orbit · dew necklace · petal pavilion · puddle sea · sun break |
| P | photo mode (hides HUD; click re-arms autofocus, wheel pulls focus) |
| wheel | manual focus |
| bottom bar | storm-phase scrubber, time dilation (macro ⅒× / real time), creature activity, quality |

## The storm cycle (scrubbable, ~4 min)

steady bombardment → cloudburst crescendo (rivulets, roaring leaf-edge waterfall) →
the break (traveling sunline sweeps the terrain, everything ignites) → sun-break sparkle
with rainbow and rising mist → the long drips (bead released from every tip) →
sky closes and the next round begins.

Time dilation is the core scale rendering: at macro speed every drop's fall, crown bloom and
splash arc is trackable. Quality (high/med/low) reduces drop counts, splash complexity and
bokeh sampling — never dilation, surface tension, or the storm cycle.

## Architecture (`src/`)

- `state.js` — shared uniforms, quality presets, storm curves, impact event bus
- `glsl.js` — noise/worley/fbm + fog snippets shared by world shaders
- `sky.js` — pearl storm dome, sun shafts, rainbow arc, mist billboards
- `leaf.js` — parametric leaf terrain (vein ridges, curled edge, cell shader), `groundAt()`,
  springy impact flex (GLSL + mirrored JS), trichomes with riding micro-dew
- `flora.js` — grass-blade canyon (instanced bend/turbulence shader), soil + grain boulders,
  cliff pebble, furred stem → stained-glass poppy canopy, fallen-petal pavilion
- `rain.js` — instanced refractive drops (transmission + wobble + backlight), impact detection,
  morphing crystal-crown pool, ballistic splash droplets, hero drop for the nose-to-shot
- `water.js` — trembling dome-boulders (merge/roll/breach → rivulet floods), bead pool,
  dew-necklace lenses, puddle-sea with ring systems, leaf-edge waterfall
- `creatures.js` — bee (shell-fur, shimmer wings, downdraft uniform), ant convoy that flinches
  at every thud, snail barge, jeweled ladybird, catapulting springtail, tending spider
- `post.js` — HDR render → bright/blur bloom → golden-spiral bokeh DOF with depth CoC,
  sun flare, ACES grade, vignette, grain (FXAA in sharp regions)
- `controls.js` — walk/flight, shake, autofocus, the seven presets with eased transitions
- `ui.js` / `index.html` — compact glass HUD

## Headless verification

```bash
node garden/scripts/smoke.mjs        # builds the whole world, runs sim + presets + controls
```

plus the shader audits used during development (GLSL parse of every material including
composed `onBeforeCompile` injections, and a uniform/attribute cross-check).
