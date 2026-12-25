# What is built, and what is not

The honest inventory. Written because "is that done?" was becoming hard to answer
from the commit log, and because several things in this repo are *written,
tested, and connected to nothing* — which is the worst state to lose track of.

**The test of "built" used here is: can a player reach it by playing?** A module
that exists, exports cleanly, and is imported by nothing is listed as NOT BUILT,
however good it is. That distinction has already cost this project real time
twice — the cockpit and all four creature bodies were each reported finished
while being unreachable from the running game.

Last updated: after the cockpit and all four bodies were rebuilt, the holes were
torn, and the boost was given back.

---

## Reachable by a player

✅ is built and checked. 🟡 is built and checked here, and has yet to meet the thing
it was built for.

| Thing | State | Notes |
|---|---|---|
| **Volumetric clouds** | ✅ | The best thing in the project. GPU ray-march, multi-scatter, aerial perspective, billows between the body and the fine detail, form in the shaded side. CPU and GPU sample the same field, proven to 0.0004, holes included. The weather map is normalised locally: at cruise altitude the median cloudless gap went from 2.8 to 1.2 km and the longest from 22 to 8 km. Budget 7 ms. The last real-GPU figure, 2.1 ms, predates the current field, the carve volume and the extra passes, and says nothing about this build. |
| **Holes** | ✅ | Anything that moves through the cloud pushes it aside, in one 3D texture the march, the shadows and the CPU density all read. It can also push up cloud where there was none. The ship leaves a tunnel you can turn round and fly back down; the Listener leaves one you could lose a town in. The bore is lobed, so what you see down it is 10–14 % out of round where it was 2. |
| **Being attacked** | ✅ | Three attacks, each aimed at what the creature sensed and each with an answer. Hull, cracked glass, blackout, sound buoys, and being swallowed from the pilot's seat. See §10.1a of the contract for the measured odds. |
| **Frame pipeline** | ✅ | Sky probe reduced to nine harmonics, wet / frosted / cracked canopy glass, a multisampled interior with its own near plane, bloom, and a tail camera that turns to face whatever is behind and sees heat. |
| **Luminaries** | ✅ | Three coloured sources rise and set on long cycles. No sun. The whole palette derives from whichever are up. The director can call the ember up, and does for the hunt; light changes hands in the dark instead of jumping. |
| **Flight model** | ✅ | Forces not velocities, anisotropic drag, commanded-bank servo, stall. 12 control-polarity tests. Boost runs off a reserve that cruise holds, quiet running fills and flat out spends. |
| **Ship camera** | ✅ | Spring-mounted with velocity feed-forward, a bound on how far a blow throws the eye, hard self-turn cap, seven comfort options, all adjustable from Options. |
| **Xbox controller** | ✅ | Radial deadzone, response curve, absolute-position trigger throttle, dual-rumble driven from hull state. |
| **Cockpit** | ✅ | An octagonal navy cell: three hooded screens, amber strips, orange grab handles, worn paint. 99,358 triangles in three draws, a depth pass and up to two shadow tiles. Its light is baked, one layer per source, and mixed live, so the strips, the screens, the alarm and the sky all bounce round the room. Lamps die and glass cracks with the hull. |
| **Ship lamps + plume** | ✅ | Registered with the cloud light registry, so they light the vapour. Cast real beams. |
| **Signature system** | ✅ | Six channels with different clocks. Every action that helps you survive makes you louder. Anchors reproduce within 1%. |
| **ShipSystems** | ✅ | Reactor, engine, lights, and the scan — charge tell then pulse. |
| **The Listener** | ✅ | Hunts by sound with real propagation delay. Has a body, and a throat you can be carried down. |
| **Creature bodies** | ✅ | All four rebuilt, with three levels of detail each: a bat-faced eel, a spider whose fingertips are the lights, a lance with rows of paddles, and a shoal that takes the shape of what it heard. Lit by the luminaries, occluded by cloud. |
| **The vertical slice** | ✅ | Nine beats, three playstyles verified end to end: competent → ESCAPED 4.0 min with two near misses, stealthy → ESCAPED 6.0 min with half a hull, reckless → TAKEN 3.0 min on its third strike. These are bots; no person has played this build. |
| **Captions** | ✅ | Two registers. The game's only text. |
| **Music** | ✅ | 46 authored tracks. A director picks 8-second windows by threat model, including deliberate near-silence while hiding. Bed layers, creature voices, ducking. |
| **Title / pause / options** | ✅ | The seven comfort settings, gamepad sensitivity, pitch-invert and picture quality are adjustable now. Quality starts at high, or at low on a phone, and steps down by itself if frames are slow; watched live on a software rasteriser, it went from 2.1 s a frame to 0.77 and stayed there. Keyboard and pad navigable. |
| **HUD** | ✅ | Control legend that fades, and swaps for the active device. |
| **Touch controls** | 🟡 | Stick, throttle, lamps, scan, buoy, cut engines, boost, pause, full screen. Every one worked with emulated fingers, two at a time, and the layout clears the three displays on phone and tablet sizes. No thumb has been on it. |
| **Losing the graphics** | 🟡 | The browser can take them away at any moment. The clock stops, they are asked for, and the same flight goes on one level lower; if they do not come back there is one button. Rehearsed by taking them away on purpose, where the picture after is the picture before. Never seen to recover from a real driver failure. |
| **Signature instruments** | ✅ | Six live columns on the centre screen, reading the real channels; airspeed and thrust to the left, power, lamps, scan and vapour to the right. |
| **All four creatures in the slice** | ✅ | Lantern at TRACE, Listener through the middle, a Wake Hunter pack at HUNTED, a Choir on the way out. |
| **Corridor carving** | ✅ | The Listener's 300 m corridor is cut out of the volume the player is looking at. On the axis 92% of the density is gone, softening to nothing by the wall; segments refill over 240 s. The shader and the CPU read the same bytes of the same volume, so `clearance()` and the picture are one number — CPU/GPU agreement holds at 0.0004 with corridors live. |
| **Hiding** | ✅ | Concealment along a played route went from 0.00 at five of six sampled moments to a mean of 0.23, usable (>0.2) 28% of the time. Before the coverage fix the game's central survival verb had nowhere to happen. Those figures predate the holes, and concealment no longer counts the hole you are sitting in; they have not been taken again. |
| **Test suite** | ✅ | 328 passing across 15 suites, including the art direction, corridor carving, the bodies, the cockpit and the whole vertical slice as regressions. |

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

1. **The Wake Hunter's tell was imperceptible, and has not been looked at since.**
   The disturbance it leaves measured 1.5–2.5 levels against a noise floor of
   1.12, because it is drawn behind the whole cloud column and multiplied by a
   transmittance of 0.002–0.08. The animal has been rebuilt and the cloud re-lit
   since; nobody has repeated the measurement.
2. **There is still grain in dark and in bright cloud.** Less than there was: in
   the band where it reads as dots, 3 to 9 pixels, it went from 2.78 to 2.00.
3. **The Listener does not always arrive out of cloud.** It is meant to be hidden
   until the last second and a half. Over eight lunges, seven began hidden and
   four stayed so; three showed at 2.4 to 3.0 s and one was never hidden. More
   cloud in front of it did not change that, and the cause is not known.
4. **The Listener rarely carves in play.** Its drift into the vapour works, but it
   is suspended while TRACKING or COMMITTED, which is where the director keeps it.
   The last count, about 11 segments a run with 18 % of them in cloud, is from
   before the weather was laid out again. The fix is in how the director uses it.
5. **`wonder` is never derived**, so the score's "awe" role is unreachable in
   normal play. It needs a real vista signal from the director.
6. **Smaller things about the animals.** The Choir's ship is its weakest outline.
   The edges of the Listener's ears sparkle when they are very close. The Wake
   Hunter is pale and a little plain head-on. With its lights lit against dark
   cloud, the Lantern's body can be made out inside about 150 m.
7. **The cockpit is not a copy of its reference.** The loose green box is further
   forward and yellower, with a faint label; the lower walls are brighter and the
   side plates darker; the lamps glow less. It does not show how many buoys are
   left.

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
- **The boost was dead for most of every run.** Its reserve refilled only with the
  engines cut. Three scripted runs had none for 71, 76 and 81 % of the time, and
  no instrument said so until the new console did.
- **There was no way to turn the picture down.** Four presets were written with the
  clouds and nothing ever called them. Everything ran at `high`.
- **The ship's signature had never been told where the cloud was.** It took a
  medium and was constructed without one, so vapour cooled no exhaust and
  thickened no wake. Joined up, eight paired runs do not tell the two apart.
- **Being swallowed was seen from outside the ship.** The cabin was posed before
  the animal moved it. A roomier cockpit had hidden the metre between them.
- **The test page could not go red.** One suite returned its failures as a number,
  the page added up its `.length`, and NaN is falsy: "all passed", over a suite
  that had not run.
- **The Choir's thin interior, and the Listener's pale vanes** went with the old
  bodies.
- **`Z` was bound twice.** Cutting the engines also slid the ship sideways, which
  is the opposite of going quiet.
- **No player had ever seen the ember.** It first became the light the world is
  lit by at 949 s, and a run is about 300. The director now calls it up.

### Not verifiable where this was built

**The first real GPU was a phone's.** 1090 by 454 at `high`: median 83 ms, worst
1.4 s, and between 1.8 and 4.5 seconds of game time the browser took the graphics
away. Nothing noticed: the page went white and the clock ran on. *Why* it was taken
is not known. A driver giving up on heavy frames is the likeliest story and it is
only that; three things are consistent with it and one screenshot does not separate
them (frame time, memory, a shader the driver dislikes). What changed is that a
phone starts at `low`, that a crawl is stepped down from in 2.2 s and not 4, and
that the page which says it has failed now names the level, the size and the card,
which would separate them. On the software rasteriser, at that screen's size, a
frame costs 2217 ms at `high`, 576 at `low` and 392 at `lowest`; whether a phone
sees the same ratios is not known either.

Development ran on a software rasteriser with no speakers and no gamepad. So:
frame time on a real GPU is unmeasured since the field changed, and that goes for
the cockpit against its 1.5 ms and the bodies too. All five quality levels were
rendered and looked at, but what each one costs on real hardware is not known. The
animals were judged from stills and never watched changing level of detail; the attack sounds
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
