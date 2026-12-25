# What is built, and what is not

The honest inventory. Written because "is that done?" was becoming hard to answer
from the commit log, and because several things in this repo are *written,
tested, and connected to nothing* — which is the worst state to lose track of.

**The test of "built" used here is: can a player reach it by playing?** A module
that exists, exports cleanly, and is imported by nothing is listed as NOT BUILT,
however good it is. That distinction has already cost this project real time
twice — the cockpit and all four creature bodies were each reported finished
while being unreachable from the running game.

Last updated: after holes, strikes, the frame pipeline and the weather re-layout.

---

## Reachable by a player

| Thing | State | Notes |
|---|---|---|
| **Volumetric clouds** | ✅ | The best thing in the project. GPU ray-march, multi-scatter, aerial perspective, 2.1 ms of a 7 ms budget. CPU and GPU sample the same field, proven to 0.0003. The weather map is normalised locally: at cruise altitude the median cloudless gap went from 2.8 to 1.2 km and the longest from 22 to 8 km. The 2.1 ms predates the current field, the carve volume and the extra passes; it has **not** been re-measured on a real GPU. |
| **Holes** | ✅ | Anything that moves through the cloud pushes it aside, in one 3D texture the march, the shadows and the CPU density all read. It can also push up cloud where there was none. The ship leaves a tunnel you can turn round and fly back down; the Listener leaves one you could lose a town in. |
| **Being attacked** | ✅ | Three attacks, each aimed at what the creature sensed and each with an answer. Hull, cracked glass, blackout, sound buoys, and being swallowed from the pilot's seat. See §10.1a of the contract for the measured odds. |
| **Frame pipeline** | ✅ | Sky probe reduced to nine harmonics, wet / frosted / cracked canopy glass, a multisampled interior with its own near plane, bloom, and a rear view. |
| **Luminaries** | ✅ | Three coloured sources rise and set on long cycles. No sun. The whole palette derives from whichever are up. The director can call the ember up, and does for the hunt; light changes hands in the dark instead of jumping. |
| **Flight model** | ✅ | Forces not velocities, anisotropic drag, commanded-bank servo, stall. 12 control-polarity tests. |
| **Ship camera** | ✅ | Spring-mounted with velocity feed-forward, a bound on how far a blow throws the eye, hard self-turn cap, seven comfort options, all adjustable from Options. |
| **Xbox controller** | ✅ | Radial deadzone, response curve, absolute-position trigger throttle, dual-rumble driven from hull state. |
| **Cockpit** | ✅ | Real geometry, lit by the luminaries, occludes the view. Sealed — zero uncovered corner pixels at eleven attitudes and four aspect ratios. |
| **Ship lamps + plume** | ✅ | Registered with the cloud light registry, so they light the vapour. Cast real beams. |
| **Signature system** | ✅ | Six channels with different clocks. Every action that helps you survive makes you louder. Anchors reproduce within 1%. |
| **ShipSystems** | ✅ | Reactor, engine, lights, and the scan — charge tell then pulse. |
| **The Listener** | ✅ | Hunts by sound with real propagation delay. Has a body. |
| **Creature bodies** | ✅ | All four render, lit by the luminaries, occluded by cloud. |
| **The vertical slice** | ✅ | Nine beats, three playstyles verified end to end: competent → ESCAPED 5.2 min with near misses, stealthy → ESCAPED 5.1 min, reckless → TAKEN 3.0 min on its third strike. These are bots; no person has played this build. |
| **Captions** | ✅ | Two registers. The game's only text. |
| **Music** | ✅ | 46 authored tracks. A director picks 8-second windows by threat model, including deliberate near-silence while hiding. Bed layers, creature voices, ducking. |
| **Title / pause / options** | ✅ | The seven comfort settings, gamepad sensitivity and pitch-invert are adjustable now. Keyboard and pad navigable. |
| **HUD** | ✅ | Control legend that fades, and swaps for the active device. |
| **Signature instruments** | ✅ | Six live columns in the centre of the console, reading the real channels. |
| **All four creatures in the slice** | ✅ | Lantern at TRACE, Listener through the middle, a Wake Hunter pack at HUNTED, a Choir on the way out. |
| **Corridor carving** | ✅ | The Listener's 300 m corridor is cut out of the volume the player is looking at. On the axis 92% of the density is gone, softening to nothing by the wall; segments refill over 240 s. The shader's `vw_carve` and the CPU's `_carve` read the same packed segments, so `clearance()` and the picture are one number — CPU/GPU agreement holds at 0.0012 with corridors live. |
| **Hiding** | ✅ | Concealment along a played route went from 0.00 at five of six sampled moments to a mean of 0.23, usable (>0.2) 28% of the time. Before the coverage fix the game's central survival verb had nowhere to happen. |
| **Test suite** | ✅ | 173 passing across 9 suites, including the art direction, corridor carving and the whole vertical slice as regressions. |

---

## NOT reachable by a player

Everything here exists in the repo and is unreachable from the running game.

*Empty.* Corridor carving was the last entry and shipped; see the note below for
why it sat here so long.

> **Worth remembering**, because this table exists to catch it: corridor carving
> sat here for weeks with every individual piece green. The note at the end of
> Known defects has the whole story and the two further things it turned out to
> be hiding.

---

## Known defects

Measured, not suspected.

1. **The Wake Hunter's tell is imperceptible.** The hard dashes are gone — that
   part is fixed and independently confirmed — but what replaced them measures
   1.5–2.5 levels against an instrument noise floor of 1.12. Artefact-free and
   invisible is progress, not the feature. Two causes were identified: the
   disturbance is drawn behind the whole cloud column and multiplied by its
   transmittance (measured 0.002–0.08), so most of the amplitude is spent before
   it reaches the eye.
2. **Dither stipple is visible in dark regions** and the stronger in-scatter made
   it worse. The cause is in the density march's running transmittance, not the
   lighting.
3. **The Choir's interior is thin.** Bringing the point count inside budget cost
   density from the inside of the shoal — 0.25% of frame at 4,033 points.
4. **The Listener's flank vanes read as pale lobes** stuck on the body rather
   than tissue continuous with it.
5. **Bright cloud faces are stippled.** Dither in the march shows as porous dots
   on the most strongly lit faces, and it is most visible in stills.
6. **The Listener rarely carves in play, even now.** Its vertical drift into the
   vapour works — measured over six patrols from different seeds and altitudes,
   the fraction of carved corridor lying in real cloud went 0.30 → 0.73 — but
   the drift is deliberately suspended while TRACKING or COMMITTED, and the
   director spends most of the creature's live time in exactly those states. A
   full run still produces only ~11 segments with 18% of them in cloud. The
   corridor is now genuinely visible *when it happens*; it does not happen often.
   The fix is in how the director uses the creature, not in the carve or the
   navigation.
7. **`wonder` is never derived**, so the score's "awe" role is unreachable in
   normal play. It needs a real vista signal from the director.

### Closed, and what was actually wrong

- **"The first 90 seconds are near-black" was recorded here as a problem with the
  opening geometry. It was the clock.** The veil began at phase 0 of a
  sin-squared rise, 170 s from half light.
- **The view froze whenever the ship got twenty degrees ahead of it.** The
  comfort cap copied over the attitude it was turning toward. It had been in the
  camera since the cap was written; a hard hit or a restart exposed it.
- **The live Wake Hunters had never been given a trail.** They were tested with
  one and constructed without one, so in the game they could not hunt.
- **Creatures spawned by the director shared one random sequence**, because the
  seed was not forked on the way in.
- **`Z` was bound twice.** Cutting the engines also slid the ship sideways, which
  is the opposite of going quiet.
- **No player had ever seen the ember.** It first became the light the world is
  lit by at 949 s, and a run is about 300. The director now calls it up.

### Not verifiable where this was built

Development ran on a software rasteriser with no speakers and no gamepad. So:
frame time on a real GPU is unmeasured since the field changed; the attack sounds
were rendered offline and checked for level, spectrum and clipping but not
listened to; and rumble has not been felt.

> **What "built" cost this project, again.** Corridor carving looked finished for
> weeks: the field aged and refilled, the creature queried it, §2.3's duct test
> used it. Two things were missing at once — the renderer never carved, and
> `carving` defaults to `false` so a creature under test does not reshape the
> medium it is measured in. Nothing overrode the default. Chasing that turned up
> a larger version of the same shape: 65.6% of the world had *exactly zero*
> cloud, median coverage 0, because `clamp01(W*2.60 − 1.58)` clipped everything
> below W=0.608 to nothing. Three unrelated-looking complaints were that one
> number — corridors cut through nothing, creature bodies reading as models on a
> flat backdrop (21% of their live seconds were inside any weather at all), and
> nowhere to hide in a game whose survival verb is hiding. None of it failed a
> test, because nothing tested the composition.

---

## Deliberate non-goals

Recorded so they are not mistaken for gaps.

- **No combat.** Survival is signature management, hiding and fleeing.
- **No minimap, no objective marker, no red warning icon.** `GAME_VISION` beat 3
  says the moment a warning is a UI event, beats 3–5 collapse into one.
- **No numeric HUD of the signature channels.** The instruments and the sound of
  the ship carry it; putting numbers on the glass replaces a thing the player
  feels with a thing they read.
- **Discrete sun shafts** are not achievable from inside the cloud deck — you
  look *along* the light there, so shadow reads as dark bands in bright air. The
  poster image needs a camera below and outside the layer.
