# Gallery

Captures from the running game, produced by `GAME.capture()`: the simulation is
stepped to a tick and rendered explicitly, so any of them can be shot again. The
page runs a few live ticks before a script takes hold of it, so a re-shoot
matches in content, and the flicker of a lamp or a drop on the glass may not.

**17–39 are the build as it is.** Everything after that is how it got here, and
shows an older sky, an older cockpit and older animals.

17–20, 22 and 24–26 are frames from three scripted players flying the slice.
30–39 are portraits: the animal is posed, and the cockpit hidden.

---

## Holes

### 17 — One you made
![a hole through a cloud, seen from inside the cockpit](17-a-hole-you-made.png)

Fly through a mass, come out, turn round. The dark at the end is the night on the
far side. It is cut out of the density everything reads, so it is a line of sight
to whatever is standing at the other end.

It took two goes to look like this. The first was a perfect circle with a smooth
white tyre round it, two per cent out of round when measured, because noise that
differs along a tunnel averages out to nothing when you look down it. The shape
is in the bore now.

---

## Being hunted

### 26 — Under the nose
![the Listener passing below the canopy](26-under-the-nose.png)

Quiet running at 82 m/s. It has not heard anything.

### 18 — It heard
![the Listener's open mouth coming up over the console](18-the-mouth.png)

A little over a second from the mouth clearing the cloud to contact. It is aimed
at where it last heard you, which is the whole of the defence.

### 19 — Taken
![looking back out of the throat through cracked glass](19-taken.png)

The third hit. The view stays in the seat.

---

## The cockpit

The cabin's own light is baked: every strip, lamp and screen, and the daylight
through the glass from each direction, traced through the room beforehand and
mixed live. What the sky does to the walls is the sky that is outside.

### 20 — Cruise
![cruise](20-cockpit-cruise.png)

Three hooded screens: flight, the six channels you are heard and seen by, and
the ship. The vapour gauge says CLOUD because it is in one.

### 21 — The darkest the sky gets
![darkest sky](21-cockpit-darkest-sky.png)

### 22 — The tail camera
![a Wake Hunter on the right-hand screen](22-cockpit-tail-camera.png)

When something is behind you the right-hand screen changes to the tail camera,
which turns to look at it and sees heat. Pale things in it are alive.

### 23 — Hull critical
![hull critical](23-cockpit-hull-critical.png)

### 24 — Under the ember
![ember light](24-cockpit-ember.png)

The same paint as 20.

### 25 — The Listener, crossing
![the Listener crossing overhead](25-cockpit-listener-ahead.png)

A hundred and thirty metres off, close enough for its passing to shake the seat.

---

## The animals

### 30, 31 — The Listener
![the Listener against cloud](30-listener-in-the-cloud.png)
![its throat, by lamplight](31-listener-throat.png)

Blind; the ears are most of the head. The throat is a real one, 104 m long and
closed at the end, because the camera goes down it.

### 32, 38, 33 — The Lantern
![the ring of lights](32-lantern-ring.png)
![with every light out](38-lantern-gone-dark.png)
![the discharge](33-lantern-flash.png)

One animal, and the lights are its fingertips. They go out one by one as it
places you, so the last thing you learn is what was holding them.

### 34, 35, 39 — The Wake Hunter
![a pack](34-wake-hunters-pack.png)
![from above](35-wake-hunter-above.png)
![jaws open](39-wake-hunter-jaws.png)

A lance with rows of paddles. It follows the trail that speed leaves.

### 36, 37 — The Choir
![a flash of echo through the shoal](36-choir-echo.png)
![the shoal in the shape of a Listener](37-choir-as-listener.png)

It repeats what it hears. A flock near an echo draws together into the outline of
whatever made the sound, holds it for seven seconds, and comes apart. The echoes
here were injected; none was waited for in play.

---

# How it got here

Older frames, in roughly the order the work happened. The cockpit in 05 and 13
and the creatures in 11, 12 and 14 have since been replaced.

---

### 13 — The console
![the console](13-the-console.png)

The cockpit is a major visual surface rather than a frame. The six columns in the
centre are the live signature — acoustic, thermal, photic, EM, wake, relative
speed — so the thing the whole game is played on is readable at a glance without
a number on the glass. The shell is sealed now: zero uncovered corner pixels
across eleven attitudes and four aspect ratios.

### 14 — The pack
![the pack](14-the-pack.png)

Four Wake Hunters and a Listener, lamps lit, at the beat where the game inverts
what it has spent ten minutes teaching. Everything until here rewards going quiet
and holding still; against this one, running is what gets you caught, because
speed is what writes the trail it follows.

---

## The first bodies

### 11 — The Listener
![the Listener](11-the-listener.png)

240 m, acoustically blind, hunts by sound. Dark, matte, carried by silhouette:
you should almost never see one clearly. It is an ordinary mesh in the ordinary
scene, so the cloud pass occludes it for free — half inside a mass is half
hidden.

It had an **eye** until the last pass, which is the worst possible defect on a
creature whose defining trait is blindness. A flat terminating fan gets a single
forward normal and behaves like a mirror aimed at the key light, so it read as a
hard pale disc at any size the eye can resolve. Shrinking it did not help; the
nose now closes to a degenerate point with no facet to catch a highlight.

### 12 — The Lantern
![the Lantern](12-the-lantern.png)

The one creature permitted to be beautiful, because §10.2 is built on the player
choosing to approach it. A ring of 9–20 elements out to 400 m, and its entire
design is **the dimming** — the elements go out one at a time, countably, and are
fully dark by the time it has committed to you. The rule a player is meant to
learn is *"the lights went out, so it knows where I am."*

It renders as a bloom in the vapour rather than a sprite because glowing
creatures are registered with the cloud's light registry: they light the medium
they are glowing in. Without that it was a line of bright specks — geometry
emissive to the camera and invisible to the cloud, which is the difference
between a light and a picture of one.

---

## The luminaries

There is no sun. A single white key above white clouds is Earth, and it was what
the renderer had been quietly assuming — the key measured `[2.30, 2.24, 2.02]`,
white in all but name, and the frames it produced measured a **chroma of 0.055**,
which is grey. "Not generic grey fog" is the failure `ART_DIRECTION` names as the
most likely one, and a neutral light on a neutral medium is the shortest path to
it.

Three coloured sources now rise and set on long, mutually prime cycles, and the
whole palette — sky, haze, ambient, deep scattering — is derived from whichever
are up. Measured across a run, warmth now spans **−31.1 to +30.6**; before, the
light never changed at all.

### 08 — The Veil
![veil](08-luminary-veil.png)

Cold green-cyan, and the light most of the game happens under. The
"green-black of deep water" the art direction asks for.

### 09 — The Drown
![drown](09-luminary-drown.png)

Deep indigo, always present, never dominant. It exists so shadow is a *colour*
rather than an absence — a shadow lit by nothing is black, black has no hue, and
a frame whose dark half has no hue is halfway to grey whatever the lit half does.
The warm spark at the right is the ember setting behind the cloud: **warmth as an
event**, which is the whole rule.

### 10 — The Ember
![ember](10-luminary-ember.png)

Copper, dim, and up for about a third of its cycle. This is the palette shift
that means something: under it, everything the art direction reserves warmth for
— creature light, discharge, your own lamps — stops being distinguishable at a
glance, so the safest-looking hours are the ones where you can least trust your
eyes.

An earlier pass had this brighter and more golden. It measured well and rendered
a lovely amber sunset, which is beautiful and completely wrong; it was pushed
toward red and darkened until the frame reads as lit by something you would
rather was not there.

---

## Before the luminaries

Everything below predates them, so the colour is not current. They are kept
because what each one *shows* is still true.

### 01 — Sun shafts: lit face against shadow side
![lit sunward face](01-sun-shafts-lit-face.png)

Sun in-scatter at 23× its previous strength, through the real gameplay camera.
The gain was only safe once the in-scatter was gated on local density: before
that, the mist integrated through empty air as readily as through vapour, and
anything strong enough to make a beam beside a cloud turned every open-sky frame
into a dust storm (47% of the frame blazing at gain 0.5, 99.9% at 1.6).

### 02 — Sun shafts: shadow wedge across lit vapour
![shadow wedge](02-sun-shafts-shadow-wedge.png)

The closest thing to a shaft in the build, and the honest limit of the approach.
From inside a cloud deck you look *along* the light, so cloud shadow reads as a
dark band in bright air rather than a bright beam in dark air. The poster image —
separated white rays — is what you see from *below and outside* the deck. This
game keeps the camera permanently inside the layer.

---

### 03 → 04 — The mood pass
| before | after |
|---|---|
| ![before](03-mood-before.png) | ![after](04-mood-after.png) |

Same camera, same sim time, same sun. Median luminance 190 → 36, dynamic range
1.31 → 6.75. The cause was not colour: `uSigmaT` was 0.045, thin enough to see
straight *through* a cloud into the sun, so nothing was blocking enough to carve
a shaft. At 0.16 it also renders faster, because opaque cloud terminates a ray
early.

### 05 — The cockpit
![cockpit](05-cockpit.png)

Real geometry welded to the ship, drawn into the same linear HDR buffer and tone
mapped with everything else. Wiring it revealed that the camera had been sitting
3.45 m *outside* the ship at cruise since the file was written — a first-order
position lag has steady-state error proportional to speed, and there had never
been any near geometry to notice it against.

### 06 — Lamps in the dark
![lamps](06-lamps-in-the-dark.png)

The ship's own lights, splayed outward and drooped so the beams rake across cloud
instead of stacking into one disc down the view axis. A cone viewed from its own
apex is a disc, always — so the lamp's job here is to light the mass you are about
to fly into.

### 07 — Through the gameplay camera
![gameplay](07-gameplay-camera.png)

Cloud with dark undersides and lit tops, at the altitude and coverage the mood
suite is measured against.

### 15 — The ocean, once there was one
![ocean](15-ocean-of-cloud.png)

The same renderer, the same palette, the same time of day. The only change is
that the sky now has cloud in it.

Coverage is `clamp01(W * gain + bias)`, and at `gain 2.60 / bias -1.58` a column
produced nothing at all unless the weather map read above 0.608 — so **65.6% of
the world was exactly zero**, median coverage 0. An earlier sweep had tuned
`gain` and found a real cliff just above 2.6, which is why nobody looked at
`bias`. Three complaints that had been filed separately were all this one number:
the Listener carved every corridor of a full run through air of density zero,
creature bodies spent 21% of their live seconds inside any weather at all, and
concealment along the played route measured 0.00 at five of six sampled moments —
in a game whose only survival verb is hiding.

### 16 — A mass with scale
![mass](16-a-mass-with-scale.png)

What the extra coverage buys is not brightness. Measured through the real ship
camera across a full luminary cycle, the frame got *darker* (p50 49.5 → 39.9),
its dynamic range widened, and its hue variety quadrupled; the "something
blazing" metric came down off the ceiling it had been grazing at 32.9%. Dread
needs something in the frame to be dreadful about, and the clear air between
masses is what makes any of them read as monumental — a third of the sky is
still open, deliberately.

It is also *cheaper*: median 0.25 ms, p99 5.2 ms against an 11 ms budget. Rays
that hit dense cloud reach the transmittance cap and die instead of running all
the way to the far plane.
