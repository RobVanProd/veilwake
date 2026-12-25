// The cockpit.
//
//   const cockpit = new Cockpit({ clouds });
//   cockpit.signature = signature;
//   clouds.pipeline.overlay.add(cockpit.object3D);
//   cockpit.warmup(renderer, clouds.pipeline.overlay, camera);
//   cockpit.update(dt, ship, camera, controls.lightsOn);   // every fixed step
//   cockpit.state.alarm = 1;                               // whenever it goes wrong
//
// Real geometry, welded to the ship, drawn into the pipeline's linear HDR frame
// after the volume. The eye is on a spring and the cabin is not, so under any
// input the frame swings against the view; that disagreement is the ship's mass
// and attaching this to the camera instead would delete it.
//
// --- where the light comes from ---------------------------------------------
//
// The cabin never changes shape, so how light gets around inside it is a fact
// that can be worked out once. tools/bake_cockpit.mjs path-traces it: for each
// texel, what fraction of each direction of sky arrives straight through the
// windows, what arrives after bouncing off this paint and that leather, and what
// each lamp and screen contributes. Every frame, the pipeline measures the light
// actually around the ship, clouds and lightning and creatures included, and the
// surface shader multiplies the two. So a Lantern to port lights the port wall,
// and the port wall lights the roof, and nobody wrote any code about Lanterns.
//
// The luminaries are too sharp for that and get shadow maps of the cabin; their
// bounce is folded back into the same baked transport.
//
// update() allocates nothing.

import * as THREE from 'three';
import { approach, clamp, clamp01, smoothstep } from '../core/math.js';
import { assemble, EMITTERS, PIVOT, PART, LAMPS } from './cockpit/model.js';
import { MATERIALS } from './cockpit/materials.js';
import { LAYOUT, EYE, OPENINGS, openingUniforms, openingWorld } from './cockpit/layout.js';
import { GAUGE, SIG_BASE, Recorder } from './cockpit/instruments.js';
import { detailTexture } from './cockpit/detail.js';
import { paint } from './cockpit/placards.js';
import { loadTransfer, LAYERS } from './cockpit/transfer.js';
import { SURF_VERT, SURF_FRAG, GLASS_VERT, GLASS_FRAG, SHADOW_VERT, SHADOW_FRAG, NPART, NLUM, HISTORY } from './cockpit/shaders.js';
import { CHANNELS, SIG } from './signature.js';

export { GAUGE, LAYOUT, EYE };

const BAKE_URL = new URL('../../assets/cockpit/transfer.bin', import.meta.url);

/** The panel's normalisation of the six channels, in CHANNELS order. Mirrors
 *  Signature.exposure() without its allocation; divisors are read, not copied. */
function normaliseChannel(i, v) {
  const r = SIG.exposureRef;
  switch (i) {
    case 0: return clamp01((v.acoustic - SIG.hullFloorDb) / r.acoustic);
    case 1: return clamp01(v.thermal / r.thermal);
    case 2: return clamp01(Math.log10(1 + v.photic) / Math.log10(1 + r.photic));   // four decades of lumens
    case 3: return clamp01(v.em / r.em);
    case 4: return clamp01(v.wake / r.wake);
    default: return clamp01(v.relSpeed / r.relSpeed);
  }
}

export const COCKPIT_DEFAULTS = {
  /** Metres of cloud the luminaries are attenuated through, and samples of it. */
  sunProbeRange: 2200, sunProbeSteps: 10,
  /** What still arrives from a luminary through solid cloud: scattered light the ray does not see. */
  sunFloor: 0.05,
  /** Luminary irradiance over pi, per unit of its radiance in the march. */
  sunGain: 0.62,
  /** Interior exposure relative to the world. A lens set for the sky would
   *  render the cabin black; an eye would not. This is the difference. */
  skyGain: 3.2,
  /** Radiance of each emitter group at full power: port, star, monitor, alarm, map, floods. */
  port: [0.10, 0.17, 0.09], star: [0.42, 0.20, 0.055], monitor: 1.9, alarm: [1500, 46, 14], map: [120, 68, 29], flood: [64, 34, 13.5],
  /** Where the loudness lamp starts, on the worst single channel. */
  alertFrom: 0.55,
  /** How often the medium is sampled, in fixed steps. */
  probeEvery: 12,
};

const V3 = (n) => Array.from({ length: n }, () => new THREE.Vector3());

export class Cockpit {
  /**
   * @param {object} opts
   * @param {import('../render/clouds.js').CloudSystem} [opts.clouds] the world's light
   */
  constructor({ clouds = null, signature = null, ...opts } = {}) {
    this.cfg = { ...COCKPIT_DEFAULTS, ...opts };
    this.clouds = clouds;
    /** The ship's own emissions. Optional; without it six columns read zero. */
    this.signature = signature;
    const EXPECTED = 'acoustic,thermal,photic,em,wake,relSpeed';
    if (CHANNELS.join(',') !== EXPECTED) throw new Error(`cockpit: signature CHANNELS changed to [${CHANNELS}]; the display's columns are positional`);

    /**
     * What is wrong with the ship. Written by the game, read every step.
     * alarm    0..1  the red lamp, through the baked transport
     * power    0..1  brownout: screens, dials, lamps
     * flicker  0..1  stutter on all of the above; rolls the rear monitor
     * hull     1..0  dead scan lines, snow, and below 0.35 a panel comes down
     * contact  bearing in radians, 0 ahead, positive to starboard, PI astern;
     *          strength 0..1. The recorder makes its own mistakes with it.
     * damage   dents and cracks the game has recorded; kept for the caller
     */
    this.state = { hull: 1, power: 1, alarm: 0, flicker: 0, contact: { bearing: 0, elevation: 0, strength: 0 }, damage: [] };

    this.group = new THREE.Group(); this.group.name = 'cockpit';
    this.model = assemble();
    this._uniforms();
    this._meshes();
    this._shadows();

    this.sunVis = 0; this.density = 0; this._densTarget = 0; this._probe = 0;
    this.lightVis = new Float32Array(NLUM).fill(1); this._visTarget = new Float32Array(NLUM).fill(1); this._lightUp = new Float32Array(NLUM);
    this.gauges = this.u.uGauge.value;
    this._invQ = new THREE.Quaternion(); this._q = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._z = new THREE.Vector3(0, 0, 1);
    this._yoke = { roll: 0, pitch: 0 }; this._thr = 0; this._bst = 0; this._sag = 0; this._swing = 0; this._swingV = 0; this._power = 1; this._alarm = 0; this._t = 0;
    this._parts();

    /** Resolves when the baked light is in, or has failed to load. The cabin is
     *  drawable before that with a rough stand-in. */
    this.baked = null;
    this.ready = this._load();
  }

  // --- building ---------------------------------------------------------------

  _uniforms() {
    const env = this.clouds && this.clouds.pipeline ? this.clouds.pipeline.env : { uEnvMap: { value: null }, uEnvSH: { value: null }, uEnvFromWorld: { value: new THREE.Matrix3() } };
    const op = openingUniforms(), vec = (a) => new THREE.Vector3(...a);
    const blank = new THREE.DataArrayTexture(new Uint8Array(4 * LAYERS), 1, 1, LAYERS); blank.needsUpdate = true;
    this.detail = detailTexture();
    this.u = {
      ...env,
      uTime: { value: 0 }, uPower: { value: 1 }, uFlicker: { value: 0 }, uHull: { value: 1 }, uAlarm: { value: 0 }, uEye: { value: new THREE.Vector3(...EYE) }, uSkyGain: { value: this.cfg.skyGain },
      uOpO: { value: op.map((o) => vec(o.o)) }, uOpX: { value: op.map((o) => vec(o.x)) }, uOpY: { value: op.map((o) => vec(o.y)) }, uOpZ: { value: op.map((o) => vec(o.z)) },
      uOpE: { value: op.flatMap((o) => o.e.map(vec)) }, uOpR: { value: OPENINGS.map((o) => o.r) },
      uLDir: { value: V3(NLUM) }, uLCol: { value: V3(NLUM) }, uLumSH: { value: V3(4) },
      uEmit: { value: V3(EMITTERS) }, uEmitP: { value: this._emitterCentres() },
      uParts: { value: Array.from({ length: NPART }, () => new THREE.Matrix4()) },
      uMatA: { value: MATERIALS.map((m) => new THREE.Vector4(...m.albedo, m.rough)) }, uMatB: { value: MATERIALS.map((m) => new THREE.Vector4(m.metal, m.kind, m.coat, m.scale)) },
      uXfer: { value: blank }, uXferOn: { value: 0 }, uXferA: { value: new THREE.Vector4(1, 1, 1, 1) }, uXferB: { value: new THREE.Vector4(1, 1, 1, 1) },
      uDetail: { value: this.detail },
      uShadow: { value: null }, uShadowZ: { value: null }, uShadowM: { value: Array.from({ length: NLUM }, () => new THREE.Matrix4()) },
      uAtlas: { value: null }, uScope: { value: null }, uScopeOn: { value: 0 }, uScopeMirror: { value: 1 },
      // Sixteen gauges: see GAUGE.
      uGauge: { value: new Float32Array(16) }, uLamp: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uAttitude: { value: new THREE.Matrix3() }, uHeading: { value: 0 }, uTrace: { value: null }, uTraceT: { value: 0 }, uDead: { value: new THREE.Vector4() },
    };
    this.recorder = new Recorder(HISTORY, () => new THREE.Vector2()); this.u.uTrace.value = this.recorder.trace;
    const at = new THREE.CanvasTexture(paint()); at.flipY = false; at.colorSpace = THREE.NoColorSpace; at.generateMipmaps = true; at.minFilter = THREE.LinearMipmapLinearFilter; at.anisotropy = 8;
    this.u.uAtlas.value = this.atlas = at;
  }

  /** Mean position of each emitter group: which way its light comes from, roughly. */
  _emitterCentres() {
    const s = V3(EMITTERS), w = new Float32Array(EMITTERS);
    for (const p of this.model.kit.patches) if (p.emit >= 0) for (let i = 0; i < p.P.length; i += 3) { s[p.emit].x += p.P[i] * p.emitW; s[p.emit].y += p.P[i + 1] * p.emitW; s[p.emit].z += p.P[i + 2] * p.emitW; w[p.emit] += p.emitW; }
    s.forEach((v, i) => v.multiplyScalar(1 / Math.max(w[i], 1e-6)));
    return s;
  }

  _geometry(a) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(a.normal, 4, true));
    g.setAttribute('tangent', new THREE.BufferAttribute(a.tangent, 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(a.uv, 2));
    g.setAttribute('uv1', new THREE.BufferAttribute(a.uv1, 2, true));
    g.setAttribute('info', new THREE.BufferAttribute(a.info, 4, false));
    g.setIndex(new THREE.BufferAttribute(a.index, 1));
    // Known, fixed, and asked for by three on every frustum test otherwise.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 1.2), 3.2);
    return g;
  }

  _meshes() {
    const mat = (vertexShader, fragmentShader, o = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: this.u, toneMapped: false, ...o });
    const { surf, inst, glass } = this.model;
    this.surfMat = mat(SURF_VERT, SURF_FRAG); this.instMat = mat(SURF_VERT, SURF_FRAG, { defines: { INST: 1 } });
    this.glassMat = mat(GLASS_VERT, GLASS_FRAG, { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
    this.surf = new THREE.Mesh(this._geometry(surf), this.surfMat);
    this.inst = new THREE.Mesh(this._geometry(inst), this.instMat);
    this.glass = new THREE.Mesh(this._geometry(glass), this.glassMat);
    [this.surf, this.inst, this.glass].forEach((m, i) => { m.frustumCulled = false; m.renderOrder = i; m.matrixAutoUpdate = false; m.updateMatrix(); this.group.add(m); });
    this.surf.onBeforeRender = (renderer, scene, camera) => this._beforeDraw(renderer, scene, camera);
    // The pipeline lays the interior's depth into the world with one override
    // material. Glass must not be in it, or the volume would stop at the panes.
    this.glass.onBeforeRender = (r, scene, c, geometry) => { geometry.drawRange.count = scene && scene.overrideMaterial ? 0 : Infinity; };
  }

  _shadows() {
    const S = 1024;
    const depth = new THREE.DepthTexture(S * NLUM, S); depth.type = THREE.UnsignedIntType; depth.format = THREE.DepthFormat;
    depth.minFilter = depth.magFilter = THREE.LinearFilter; depth.compareFunction = THREE.LessEqualCompare;
    this.shadowRT = new THREE.WebGLRenderTarget(S * NLUM, S, { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, depthTexture: depth, colorSpace: THREE.NoColorSpace });
    this.shadowRT.scissorTest = true;
    this.u.uShadow.value = depth; this.u.uShadowZ.value = this.shadowRT.texture;
    this._lightVP = new THREE.Matrix4();
    this.shadowMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: SHADOW_VERT, fragmentShader: SHADOW_FRAG, side: THREE.DoubleSide, toneMapped: false, uniforms: { uParts: this.u.uParts, uLightVP: { value: this._lightVP } } });
    this._shadowScene = new THREE.Scene(); const m = new THREE.Mesh(this.surf.geometry, this.shadowMat); m.frustumCulled = false; this._shadowScene.add(m);
    this._shadowCam = new THREE.Camera();
    /** Direction each tile was last drawn for, and how far the yoke has moved since. */
    this._drawnDir = V3(NLUM); this._drawnPose = new Float32Array(NLUM).fill(9);
    this._clear = new THREE.Color(); this._white = new THREE.Color(1, 1, 1); this._size = S;
    this.shadowDraws = 0;
  }

  async _load() {
    try {
      const { head, data } = await loadTransfer(BAKE_URL);
      if (head.layout !== this.model.kit.layoutHash()) throw new Error(`cockpit: baked light is for a different cockpit (${head.layout}); run tools/bake_cockpit.mjs`);
      const t = new THREE.DataArrayTexture(data, head.w, head.h, LAYERS);
      t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
      this.u.uXfer.value.dispose(); this.u.uXfer.value = t; this.u.uXferA.value.fromArray(head.scales, 0); this.u.uXferB.value.fromArray(head.scales, 4); this.u.uXferOn.value = 1;
      this.baked = head;
    } catch (e) { this.bakeError = e; console.warn(e.message); }
    return this;
  }

  /** The thing to add to the pipeline's overlay scene. */
  get object3D() { return this.group; }

  // --- per step -----------------------------------------------------------------

  /**
   * One fixed step, after ship.step(dt). `lights` is whether the exterior lamps
   * are on; a bare boolean, so the caller has nothing to allocate.
   */
  update(dt, ship, camera, lights) {
    const u = this.u, c = this.cfg, st = this.state;
    this._t += dt; u.uTime.value = this._t % 4096;
    this.group.position.copy(ship.position); this.group.quaternion.copy(ship.orientation);
    this._invQ.copy(ship.orientation).invert();

    const sky = this.clouds && this.clouds.sky, L3 = sky && sky.lights;
    if (this.clouds && this._probe-- <= 0) {
      this._probe = c.probeEvery;
      const p = ship.position, R = c.sunProbeRange;
      for (let i = 0; i < NLUM; i++) {
        const L = L3 && L3[i];
        if (!L || L.intensity <= 0) { this._visTarget[i] = 0; continue; }
        const s = L.dir;
        this._visTarget[i] = c.sunFloor + (1 - c.sunFloor) * this.clouds.transmittance(p.x, p.y, p.z, p.x + s.x * R, p.y + s.y * R, p.z + s.z * R, c.sunProbeSteps);
      }
      this._densTarget = clamp01(this.clouds.densityAt(p.x, p.y, p.z, 0) * 2.2);
    }
    this.density = approach(this.density, this._densTarget, 1.8, dt);

    // --- luminaries, and their share of the bounce
    let lit = 0; const sh = u.uLumSH.value; for (let k = 0; k < 4; k++) sh[k].set(0, 0, 0);
    for (let i = 0; i < NLUM; i++) {
      this.lightVis[i] = approach(this.lightVis[i], this._visTarget[i], 2.5, dt);
      const L = L3 && L3[i], d = u.uLDir.value[i], k = u.uLCol.value[i];
      if (!L) { k.set(0, 0, 0); this._lightUp[i] = 0; continue; }
      this._lightUp[i] = L.intensity; lit += L.intensity * this.lightVis[i];
      d.copy(L.dir).applyQuaternion(this._invQ); k.copy(L.color).multiplyScalar(L.intensity * c.sunGain * this.lightVis[i]);
      // A directional source of irradiance pi E, as radiance coefficients.
      const g = Math.PI / c.skyGain;
      sh[0].addScaledVector(k, 0.282095 * g); sh[1].addScaledVector(k, 0.488603 * d.y * g); sh[2].addScaledVector(k, 0.488603 * d.z * g); sh[3].addScaledVector(k, 0.488603 * d.x * g);
    }
    this.sunVis = lit;

    // --- the ship's own state
    const lamp = lights === true || (lights && lights.lightsOn) ? 1 : 0, hull = clamp01(st.hull);
    this._power = approach(this._power, clamp01(st.power), st.power < this._power ? 9 : 2.2, dt); this._alarm = approach(this._alarm, clamp01(st.alarm), 7, dt);
    const t = this._t, fl = clamp01(st.flicker), stutter = 1 - fl * (((Math.sin(t * 91.7) * 43758.5453) % 1 + 1) % 1 > 0.5 ? 0.75 : 0.1);
    const sag = this._power * this._power * (0.985 + 0.015 * Math.sin(t * 7.1)) * stutter;
    // One lamp turning behind red glass: a swell, not a square wave.
    const turn = 0.5 + 0.5 * Math.sin(t * 5.4), pulse = this._alarm * (0.32 + 0.68 * turn * turn * turn);
    u.uPower.value = this._power * (0.985 + 0.015 * Math.sin(t * 7.1)); u.uFlicker.value = fl; u.uHull.value = hull; u.uAlarm.value = pulse;

    // --- gauges
    const g = this.gauges;
    g[GAUGE.AIRSPEED] = clamp01(Math.abs(ship.airspeed) / 210); g[GAUGE.ENERGY] = clamp01(ship.energy / 100); g[GAUGE.THROTTLE] = clamp01(ship.throttleSmoothed);
    g[GAUGE.MEDIUM] = this.density; g[GAUGE.TURBULENCE] = approach(g[GAUGE.TURBULENCE], clamp01(ship.turbulenceLevel) * (0.88 + 0.12 * Math.sin(t * 31)), 9, dt);
    g[GAUGE.STALL] = approach(g[GAUGE.STALL], ship.stalled ? 1 : 0, 6, dt); g[GAUGE.LAMPS] = approach(g[GAUGE.LAMPS], lamp, 7, dt); g[GAUGE.BOOST] = approach(g[GAUGE.BOOST], clamp01(ship.boostSmoothed), 5, dt);
    if (this.signature) {
      const v = this.signature.values(); let worst = 0, sum = 0;
      for (let i = 0; i < 6; i++) { const x = normaliseChannel(i, v); sum += x; if (x > worst) worst = x; g[SIG_BASE + i] = approach(g[SIG_BASE + i], x, 4, dt); }
      g[GAUGE.EXPOSURE] = approach(g[GAUGE.EXPOSURE], sum / 6, 2.5, dt);
      // Quick up, slow down: the noise is over, but whatever heard it is not.
      const a = clamp01((worst - c.alertFrom) / (1 - c.alertFrom)); g[GAUGE.ALERT] = approach(g[GAUGE.ALERT], a, a > g[GAUGE.ALERT] ? 5 : 0.7, dt);
    }
    u.uLamp.value[0].set(g[GAUGE.STALL], g[GAUGE.BOOST], g[GAUGE.LAMPS], g[GAUGE.ALERT]); u.uLamp.value[1].set(0.55, 0.5 * lamp, clamp01((0.25 - g[GAUGE.ENERGY]) * 6), 0);
    this.recorder.update(dt, st.contact, this._power, hull); u.uTraceT.value = this.recorder.t / this.recorder.every;
    this._m.makeRotationFromQuaternion(ship.orientation); u.uAttitude.value.setFromMatrix4(this._m);
    const e = this._m.elements; u.uHeading.value = Math.atan2(-e[8], e[10]) + Math.PI * 4;
    const worn = 1 - hull; u.uDead.value.set(hull < 0.7 ? 1 : 0, hull < 0.5 ? 1 : 0, clamp01(worn * 1.2 - 0.3), clamp01(worn - 0.25) * 0.5);

    // --- what each lamp is putting into the room
    const E = u.uEmit.value;
    E[0].set(c.port[0], c.port[1], c.port[2]).multiplyScalar(sag); E[1].set(c.star[0], c.star[1], c.star[2]).multiplyScalar(sag * (0.55 + 0.9 * g[GAUGE.EXPOSURE]));
    E[1].x += 1.6 * g[GAUGE.ALERT] * sag; E[1].y += 0.10 * g[GAUGE.ALERT] * sag;
    E[2].setScalar(u.uScopeOn.value ? c.monitor * sag : 0.10 * sag); E[3].set(c.alarm[0], c.alarm[1], c.alarm[2]).multiplyScalar(pulse);
    E[4].set(c.map[0], c.map[1], c.map[2]).multiplyScalar(sag); E[5].set(c.flood[0], c.flood[1], c.flood[2]).multiplyScalar(sag);

    this._move(dt, ship, hull);
    return this;
  }

  /** Levers, yoke, and anything that has come loose. */
  _move(dt, ship, hull) {
    const i = ship.input || this._yoke;
    this._yoke.roll = approach(this._yoke.roll, i.roll * 0.75 + i.yaw * 0.35, 11, dt); this._yoke.pitch = approach(this._yoke.pitch, i.pitch, 11, dt);
    this._thr = approach(this._thr, clamp01(ship.throttleSmoothed), 12, dt); this._bst = approach(this._bst, i.boost ? 1 : 0, 14, dt);
    // The fascia: a stiff, badly damped pendulum on one good screw.
    const want = smoothstep(0.38, 0.24, hull); this._sag = approach(this._sag, want, 3.5, dt);
    if (want > 0) { const push = ship.angularVelocity ? ship.angularVelocity.z * 1.6 : 0; this._swingV += (-this._swing * 42 - this._swingV * 1.1 - push) * dt; this._swing = clamp(this._swing + this._swingV * dt, -0.12, 0.14); }
    this._parts();
  }
  _parts() {
    const P = this.u.uParts.value, y = PIVOT.yoke, l = PIVOT.lever, h = PIVOT.panel;
    this._turn(P[PART.YOKE], y.o, y.axis, this._yoke.roll * 0.34, -this._yoke.pitch * y.throw);
    // Zero throttle is right back; the ship idles there, not in the middle.
    this._turn(P[PART.THROTTLE], l.o, l.axis, -l.throw * (this._thr * 2 - 1), 0);
    this._turn(P[PART.BOOST], l.o, l.axis, -l.throw * (this._bst * 1.5 - 0.95), 0); this._turn(P[PART.VENT], l.o, l.axis, l.throw * 0.35, 0);
    this._turn(P[PART.PANEL], h.o, h.axis, -this._sag * (0.17 + this._swing), 0);
  }
  _turn(m, o, axis, angle, slide) {
    this._v.set(axis[0], axis[1], axis[2]); m.makeRotationAxis(this._v, angle);
    const e = m.elements;
    e[12] = o[0] - (e[0] * o[0] + e[4] * o[1] + e[8] * o[2]) + axis[0] * slide; e[13] = o[1] - (e[1] * o[0] + e[5] * o[1] + e[9] * o[2]) + axis[1] * slide; e[14] = o[2] - (e[2] * o[0] + e[6] * o[1] + e[10] * o[2]) + axis[2] * slide;
  }

  // --- per draw -------------------------------------------------------------------

  /** Runs inside the pipeline's draw: the eye, the monitor's picture, the shadows. */
  _beforeDraw(renderer, scene, camera) {
    const u = this.u;
    this._v.setFromMatrixPosition(camera.matrixWorld).sub(this.group.position); this._q.copy(this.group.quaternion).invert(); u.uEye.value.copy(this._v).applyQuaternion(this._q);
    const s = this.clouds && this.clouds.pipeline ? this.clouds.pipeline.scopeTexture : null; u.uScope.value = s; u.uScopeOn.value = s ? 1 : 0;
    this._drawShadows(renderer);
  }

  _drawShadows(renderer) {
    const pose = this._yoke.roll + this._yoke.pitch * 0.5 + this._thr * 0.3 + this._sag; let done = 0;
    for (let i = 0; i < NLUM && done < 2; i++) {
      const k = this.u.uLCol.value[i], up = Math.max(k.x, k.y, k.z); if (up < 0.004) continue;
      const d = this.u.uLDir.value[i], moved = 1 - d.dot(this._drawnDir[i]);
      // Redraw for a tenth of a degree on the brightest, half a degree on the rest.
      if (moved < (i === 0 ? 1.5e-6 : 4e-5) && Math.abs(pose - this._drawnPose[i]) < 0.02) continue;
      this._drawnDir[i].copy(d); this._drawnPose[i] = pose; this._shadowTile(renderer, i, d); done++;
    }
  }

  _shadowTile(renderer, i, d) {
    const S = this._size, H = 1.25, D = 1.7, cx = 0, cy = 0.45, cz = 1.12;
    // Basis with z toward the light. Any perpendicular pair will do.
    let ax = d.z, ay = 0, az = -d.x; let l = Math.hypot(ax, az); if (l < 0.02) { ax = 1; az = 0; l = 1; } ax /= l; az /= l;
    const bx = d.y * az - d.z * ay, by = d.z * ax - d.x * az, bz = d.x * ay - d.y * ax;
    this._lightVP.set(ax / H, ay / H, az / H, -(ax * cx + ay * cy + az * cz) / H, bx / H, by / H, bz / H, -(bx * cx + by * cy + bz * cz) / H,
      -d.x / D, -d.y / D, -d.z / D, (d.x * cx + d.y * cy + d.z * cz) / D, 0, 0, 0, 1);
    this.u.uShadowM.value[i].set(0.5 / NLUM, 0, 0, (i + 0.5) / NLUM, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(this._lightVP);
    const rt = this.shadowRT, prev = renderer.getRenderTarget(), ac = renderer.autoClear, al = renderer.getClearAlpha(); renderer.getClearColor(this._clear);
    rt.viewport.set(i * S, 0, S, S); rt.scissor.set(i * S, 0, S, S);
    renderer.setRenderTarget(rt); renderer.setClearColor(this._white, 1); renderer.autoClear = true;
    this.shadowMat.uniformsNeedUpdate = true; renderer.render(this._shadowScene, this._shadowCam);
    renderer.setRenderTarget(prev); renderer.setClearColor(this._clear, al); renderer.autoClear = ac; this.shadowDraws++;
  }

  // --- housekeeping -----------------------------------------------------------------

  /** Kept for callers: the interior reads the sky live and has no palette. */
  syncPalette() { return this; }

  /**
   * Compile up front. The scene must be the one this is drawn in and a target
   * must be bound, because three keys programs on both.
   */
  warmup(renderer, scene, camera) {
    const prev = renderer.getRenderTarget();
    try { renderer.setRenderTarget(this.shadowRT); renderer.compile(scene || this.group, camera); renderer.compile(this._shadowScene, this._shadowCam); renderer.initTexture(this.detail); renderer.initTexture(this.atlas); } catch (_) { /* the first frame will do it */ } finally { renderer.setRenderTarget(prev); }
    return this;
  }

  stats() {
    const m = this.model;
    return {
      drawCalls: 3, triangles: m.surf.triangles + m.inst.triangles + m.glass.triangles, vertices: m.surf.vertices + m.inst.vertices + m.glass.vertices,
      atlas: [m.atlas.w, m.atlas.h], charts: m.kit.patches.length, baked: this.baked ? this.baked.hash : null, shadowDraws: this.shadowDraws,
      sunVis: +this.sunVis.toFixed(3), lightVis: Array.from(this.lightVis).map((v) => +v.toFixed(3)), density: +this.density.toFixed(3), signature: !!this.signature, eye: EYE,
    };
  }

  dispose() {
    for (const m of [this.surf, this.inst, this.glass]) { m.geometry.dispose(); m.material.dispose(); }
    this.shadowMat.dispose(); this.shadowRT.depthTexture.dispose(); this.shadowRT.dispose(); this.detail.dispose(); this.atlas.dispose(); this.u.uXfer.value.dispose(); this.group.clear();
  }
}

export { openingWorld, LAMPS };
