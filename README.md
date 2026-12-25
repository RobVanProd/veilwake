# VEILWAKE

You pilot a small, fragile ship through an endless ocean of living cloud, and
the things in it are enormous.

There is no combat. You survive by managing what you emit — sound, heat, light,
EM, the wake you leave — and everything that helps you survive makes you easier
to find. Speed writes a trail. Sight costs light, and light is what the Lantern
eats. Knowing where you are means telling everything else where you are.

**[Gallery — what it looks like](docs/gallery/README.md)**
· **[What is built and what is not](docs/STATUS.md)**

---

## Running it

No build step, no npm, no bundler. Serve the folder and open it.

```bash
python -m http.server 8182
```

Then `http://127.0.0.1:8182`. Tests are at `/tests/`.

Three.js is vendored in `vendor/`. The game must run from a folder, offline,
forever — that constraint is why there is no toolchain.

---

## Controls

| | |
|---|---|
| **W / S** | pitch down / up (flight-stick sense) |
| **A / D** | yaw left / right |
| **Q / E** | roll |
| **Shift / Ctrl** | throttle |
| **Space** | boost — loud, hot, and the decision you regret |
| **Z** | cut engines |
| **L** | lamps |
| **F** | scan — charges visibly before it fires |
| **G** | sound buoy — three of them, and each is the loudest thing in the sky |

A gamepad works: left stick flies, right stick rolls, RT is throttle as an
absolute position, and the rumble is a readout of your own signature rather than
an effect.

On a phone or a tablet, held sideways: the left thumb steers from wherever it
lands, the right one has the power slider and the switches. There is no roll; she
banks into a turn by herself.

---

## How it is built

Each of these can be read on its own.

- **`src/render/clouds.js`** — a GPU ray-marched volumetric field. The CPU and
  the GPU sample the *same* function, and `verifyAgreement()` proves it to within
  0.0004, because navigation, concealment and every creature sense ask where the
  cloud is and the game would be lying if their answer differed from the picture.
- **`src/render/quality.js`** — how much picture this machine is asked for. Five
  levels, and an automatic one that only ever steps down. A phone begins at `low`.
- **`src/ui/lifeline.js`** — what happens when the browser takes the graphics
  away: the clock stops, and the flight goes on from there at a lighter level.
- **`src/render/sky.js`** — the luminaries. There is no sun; three coloured
  sources rise and set on long cycles and the entire palette is derived from
  whichever are up.
- **`src/game/flight.js`** — forces, not velocities. Control authority falls away
  below stall speed.
- **`src/game/signature.js`** + **`systems.js`** — six emission channels with
  deliberately different clocks. Fields die the frame you switch them off,
  acoustic decays over about fifteen seconds, thermal is a ninety-second
  integrator. A boost is still warm minutes later.
- **`src/game/creatures/`** — four archetypes against a written behaviour
  contract. They sense the real signature through real propagation delay: a
  creature hearing you is hearing a place you have already left.
- **`src/render/carve.js`** — holes. A volume that travels with the camera, which
  the ship and the creatures push cloud out of and which the march, the shadows
  and the CPU density all read. A tunnel you fly down is a tunnel to everything.
- **`src/game/creatures/strike.js`** + **`src/game/encounter.js`** — how they
  attack and what it costs. Every strike is aimed at what the creature sensed,
  so every answer to one is a thing you did about being sensed.
- **`src/game/cockpit.js`** + **`cockpit/`** — the cabin. Its light is traced
  offline by `tools/bake_cockpit.mjs`, one layer per strip, screen and direction
  of sky, and mixed live. Three screens are drawn from the ship's real state, and
  the right-hand one turns to a heat camera when something is behind you.
- **`src/game/director.js`** — the vertical slice. Beats advance on measurements
  of the simulation, and stage a scare only when there is air to see it through.

The design documents are not decoration. `CREATURE_BEHAVIOR_CONTRACT.md`
publishes anchor values that the implementation reproduces within 1%, and
`docs/ART_DIRECTION.md` is asserted by a regression suite — the frame is checked
for not being grey, and for the light actually changing over a run.

---

## The discipline

Everything visual in this project is measured before it is believed.

`tools/mood.js` reports luminance percentiles, the p99/p50 ratio, how much of the
frame is genuinely blazing, and how much colour is in it. It exists because
"looks too bright" is a checkable claim, and because this project has repeatedly
found that the thing that looked wrong was not the thing that was wrong:

- The frame that read as "too perky" was already **cold**. The fault was that
  65% of pixels were blazing with the bright end a *plateau*.
- The god rays were absent because the medium was too thin to cast a shadow —
  you could see straight through a cloud into the light.
- A regression suite reported 21/21 green while the game failed its own art
  direction at 10 of 14 sampled moments, because it pinned one camera at one
  instant.

`GAME.capture()` steps the fixed-step simulation to an exact tick and renders
explicitly, so any image in the gallery can be shot again. The page runs a few
live ticks before a script takes hold of it, so what matches is the content and
not every byte.

---

## Status

328 checks passing across fifteen suites — including the art direction and the
whole vertical slice, both as regressions. **One real GPU has
run this build, a phone's, and it lost**: 83 ms a frame at `high`, and then no
graphics at all. What came of that is the phone support above, which has been
tested on an emulated phone and not yet on that one. No desktop card has been
measured; the budget is 7 ms for the volumetric pass. If a machine cannot keep up the picture steps itself
down, and *picture quality* in Options overrides it.

It has a title screen, a pause, options, a score of 46 authored tracks chosen by
threat model, four creatures with bodies, and an ending you can lose.

[`docs/STATUS.md`](docs/STATUS.md) is the honest inventory — what a player can
reach, what is still only written down, and the known defects with the
measurements behind them.
