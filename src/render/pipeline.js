// The frame, in order.
//
//   probe     the sky around the ship, 64 x 64, every direction at once -> SH
//   scene     the solid world, linear HDR, with the interior's depth laid in so
//             the march stops at the cockpit instead of filling it with fog
//   march     the volume, at the quality preset's fraction of full size
//   world     scene + volume, linear HDR
//   scope     the same three again, small and backwards, for the rear monitor
//   frame     world seen through the canopy glass, then the interior on top of
//             it at 4x MSAA and with its own near plane
//   bloom     a six-level pyramid
//   finish    eye adaptation, bloom, lens, tone map, grain
//
// Everything stays linear until the last step. The interior is drawn after the
// volume rather than into the scene it is composited with, which buys three
// things that could not be had before: it is anti-aliased, it can be closer to
// the eye than the world's near plane, and there is somewhere to put the glass.
//
// Nothing here accumulates between frames, for the reason clouds.js gives: a
// capture that depends on how many frames came before it is not evidence.

import * as THREE from 'three';
import { FULLSCREEN_VERT, MARCH_FRAG } from './shaders/cloud.glsl.js';
import { PROBE_SH_FRAG, CANOPY_FRAG, DOWN_FRAG, UP_FRAG, FINISH_FRAG } from './shaders/frame.glsl.js';

const PROBE = 64;
const BLOOM_LEVELS = 6;

const hdr = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, {
  type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.LinearSRGBColorSpace,
  depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...o,
});

/** One view of the world: a scene buffer, a march buffer, and the two combined. */
class View {
  constructor() { this.w = 0; this.h = 0; }
  size(w, h, scale) {
    const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    if (this.w === w && this.h === h && this.cw === cw && this.ch === ch) return this;
    this.dispose();
    this.w = w; this.h = h; this.cw = cw; this.ch = ch;
    const depth = new THREE.DepthTexture(w, h);
    depth.type = THREE.UnsignedIntType; depth.format = THREE.DepthFormat;
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.scene = hdr(w, h, { depthBuffer: true, depthTexture: depth });
    this.cloud = hdr(cw, ch);
    this.world = hdr(w, h);
    return this;
  }
  dispose() {
    if (!this.scene) return;
    this.scene.depthTexture.dispose(); this.scene.dispose(); this.cloud.dispose(); this.world.dispose();
    this.scene = null;
  }
}

/** The canopy's starboard corners as the pilot sees them, top to bottom. From cockpit/layout.js; its test compares them. */
export const PANE = [[0.811, 0.587], [1.035, 0.203], [1.035, -0.128], [0.891, -0.347]];
/**
 * The edge of the forward pane for the glass shader, from its starboard corners
 * in the pilot's tangent plane, top to bottom. Symmetrical, so four half planes.
 */
export function rimOf(corners) {
  const e = [[[0, corners[0][1]], corners[0]], ...corners.slice(1).map((c, i) => [corners[i], c])];
  return e.map(([a, b]) => {
    const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1;
    return new THREE.Vector3(y / l, -x / l, (x * a[1] - y * a[0]) / l);
  });
}

export class FramePipeline {
  /** @param {import('./clouds.js').CloudSystem} clouds */
  constructor(clouds) {
    this.clouds = clouds;
    /** The interior. Its own scene: drawn after the volume, never fogged by it. */
    this.overlay = new THREE.Scene();
    this.main = new View();
    this.rear = new View();

    /**
     * What is on the glass and in the pilot's head. Game code writes these;
     * nothing else in the renderer does.
     */
    this.glass = { wet: 0, frost: 0.12, airspeed: 0, time: 0, light: new THREE.Vector3() };
    this.cracks = Array.from({ length: 4 }, () => new THREE.Vector4());
    this.nerve = { dread: 0, shock: 0, heart: 0, blackout: 0 };
    this.film = { bloom: 0.055, vignette: 0.62, aberration: 0.0016, grain: 0.012 };
    this.adapt = 0.28;
    /** Rear monitor: off until something asks to look behind. */
    this.scope = { on: false, width: 256, height: 160, hz: 24, heat: 0.7, camera: new THREE.PerspectiveCamera(70, 1.6, 0.5, 24000), _tick: -1 };
    this.samples = 4;
    /** Frames between one drawing of the light probe and the next. */
    this.probeEvery = 1;
    this._frame = 0;

    this.shipQ = new THREE.Quaternion();
    this.shipP = new THREE.Vector3();
    this._hasShip = false;
    this._m4 = new THREE.Matrix4();
    this._v = new THREE.Vector3();
    this._size = new THREE.Vector2();
    this._depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });

    this.probeRT = hdr(PROBE, PROBE, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.shRT = hdr(9, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.FloatType });
    /** The uniforms any material pasting ENV_GLSL needs. Shared by reference. */
    this.env = {
      uEnvMap: { value: this.probeRT.texture },
      uEnvSH: { value: this.shRT.texture },
      uEnvFromWorld: { value: new THREE.Matrix3() },
    };

    this._geo = new THREE.PlaneGeometry(2, 2);
    this._quad = new THREE.Mesh(this._geo);
    this._quad.frustumCulled = false;
    this._qs = new THREE.Scene(); this._qs.add(this._quad);
    this._qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const mu = clouds.marchUniforms, cu = clouds.compositeUniforms;
    const pass = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: FULLSCREEN_VERT, fragmentShader, uniforms, defines,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.probeMat = pass(MARCH_FRAG, {
      ...mu, uWorldFromShip: { value: new THREE.Matrix3() },
      uSkyZenith: cu.uSkyZenith, uSkyHorizon: cu.uSkyHorizon, uSkyGround: cu.uSkyGround,
      // Its own reach and stride: the interior wants to know that there is a
      // wall of cloud to port, not what the wall looks like.
      uMaxDist: { value: 9000 }, uStepRange: { value: new THREE.Vector4(24, 0.075, 420, 70) },
      uTauCap: { value: 0.7 }, uCoarseMax: { value: 260 }, uStride: { value: 0.1875 }, uEntry: { value: 1 }, uDetailFade: { value: new THREE.Vector2(1, 2) },
    }, {
      ENV_PROBE: 1, MARCH_STEPS: 72, LIGHT_STEPS: 3, MS_OCTAVES: 3, SHAFT_STEPS: 3, LIGHT_SHADOW_TAPS: 2,
      MAX_LIGHTS: mu.uLightPos.value.length,
    });
    this.shMat = pass(PROBE_SH_FRAG, { uProbeMap: { value: this.probeRT.texture } });
    this.canopyMat = pass(CANOPY_FRAG, {
      uWorld: { value: null }, uSoft: { value: null }, uMask: { value: null },
      uCamFwd: mu.uCamFwd, uCamRight: mu.uCamRight, uCamUp: mu.uCamUp, uTanHalf: mu.uTanHalf,
      uShipFromWorld: this.env.uEnvFromWorld, uEyeShip: { value: new THREE.Vector3() },
      uGlass: { value: new THREE.Vector4() }, uCrack: { value: this.cracks },
      uGlassLight: { value: this.glass.light }, uAspect: { value: 1.78 },
      uRim: { value: rimOf(PANE) },
    });
    this.downMat = pass(DOWN_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.upMat = pass(UP_FRAG, { uSrc: { value: null }, uPrev: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 0.6 } });
    this.finishMat = pass(FINISH_FRAG, {
      uFrame: { value: null }, uBloom: { value: null }, uEnvSH: this.env.uEnvSH,
      uBlueNoise: { value: clouds.blueTex }, uExposure: { value: 1 }, uDitherPhase: { value: 0 },
      uFilm: { value: new THREE.Vector4() }, uNerve: { value: new THREE.Vector4() },
      uAdapt: { value: 0.28 }, uAspect: { value: 1.78 },
    });
  }

  /** Where the ship is. Called once per frame; the probe and the glass ride it. */
  setShip(position, orientation) {
    this.shipP.copy(position); this.shipQ.copy(orientation); this._hasShip = true;
  }

  _draw(renderer, mat, target) {
    this._quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(this._qs, this._qc);
  }

  _targets(w, h) {
    if (this.frameRT && this.frameRT.width === w && this.frameRT.height === h && this.frameRT.samples === this.samples) return;
    if (this.frameRT) { this.frameRT.dispose(); for (const t of [...this.down, ...this.up, ...this.soft]) t.dispose(); }
    this.frameRT = hdr(w, h, { depthBuffer: true, samples: this.samples });
    this.down = []; this.up = [];
    for (let i = 0, a = w, b = h; i < BLOOM_LEVELS; i++) {
      a = Math.max(2, a >> 1); b = Math.max(2, b >> 1);
      this.down.push(hdr(a, b));
      if (i < BLOOM_LEVELS - 1) this.up.push(hdr(a, b));
    }
    this.soft = [hdr(Math.max(2, w >> 2), Math.max(2, h >> 2)), hdr(Math.max(2, w >> 4), Math.max(2, h >> 4))];
  }

  // --- the light probe ------------------------------------------------------

  _probe(renderer, camera) {
    if (!this._hasShip) { camera.getWorldPosition(this.shipP); camera.getWorldQuaternion(this.shipQ); }
    const c = this.clouds, mu = c.marchUniforms;
    this._m4.makeRotationFromQuaternion(this.shipQ);
    this.probeMat.uniforms.uWorldFromShip.value.setFromMatrix4(this._m4);
    this.env.uEnvFromWorld.value.setFromMatrix4(this._m4).transpose();
    // It is a picture of the sky from the ship, in the ship's own axes, so an old
    // one is wrong only by what she has turned since.
    if (this._frame++ % this.probeEvery !== 0) return;
    // From the ship and not the camera: this is what lights the hull.
    const keep = this._v.copy(mu.uCamPos.value);
    mu.uCamPos.value.copy(this.shipP).sub(c.origin);
    this._draw(renderer, this.probeMat, this.probeRT);
    mu.uCamPos.value.copy(keep);
    this._draw(renderer, this.shMat, this.shRT);
  }

  // --- one view of the world ------------------------------------------------

  _world(renderer, scene, camera, v, { interior, march }) {
    const c = this.clouds, mu = c.marchUniforms, cu = c.compositeUniforms;
    renderer.setRenderTarget(v.scene);
    renderer.render(scene, camera);
    if (interior && this.overlay.children.length) {
      const ac = renderer.autoClear; renderer.autoClear = false;
      this.overlay.overrideMaterial = this._depthOnly;
      renderer.render(this.overlay, camera);
      this.overlay.overrideMaterial = null;
      renderer.autoClear = ac;
    }
    mu.uDepthStride.value.set(v.w / v.cw, v.h / v.ch);
    mu.uDepth.value = cu.uDepth.value = v.scene.depthTexture;
    cu.uScene.value = v.scene.texture; cu.uCloud.value = v.cloud.texture;

    renderer.setRenderTarget(v.cloud);
    if (march) {
      const q = c._beginGpuQuery(renderer, 'march');
      this._draw(renderer, c.marchMat, v.cloud);
      c._endGpuQuery(renderer, q);
    } else {
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
    }
    this._draw(renderer, c.compositeMat, v.world);
  }

  // --- the frame ------------------------------------------------------------

  render(renderer, scene, camera, { march = true } = {}) {
    const c = this.clouds;
    const size = renderer.getDrawingBufferSize(this._size);
    const w = Math.max(1, size.x | 0), h = Math.max(1, size.y | 0);
    this.main.size(w, h, c.preset.scale);
    this._targets(w, h);
    // The mood tooling and a creature view both look for these.
    c.sceneRT = this.main.scene; c.cloudRT = this.main.cloud;

    const out = renderer.getRenderTarget();
    const autoReset = renderer.info.autoReset;
    renderer.info.autoReset = false; renderer.info.reset();
    renderer.getClearColor(this._clear || (this._clear = new THREE.Color()));

    c._writeCameraUniforms(camera, renderer);
    this._probe(renderer, camera);

    // The scope first, so the interior can show it this frame.
    const s = this.scope;
    if (s.on) {
      const tick = Math.floor(c.time * s.hz);
      if (tick !== s._tick || !this.rear.scene) {
        s._tick = tick;
        this.rear.size(s.width, s.height, 1);
        c._writeCameraUniforms(s.camera, renderer);
        c.compositeUniforms.uHeat.value = s.heat;
        this._world(renderer, scene, s.camera, this.rear, { interior: false, march });
        c.compositeUniforms.uHeat.value = 0;
        c._writeCameraUniforms(camera, renderer);
      }
    }

    this._world(renderer, scene, camera, this.main, { interior: true, march });

    // Two small blurs of the world, for whatever is out of focus on the glass.
    const d = this.downMat.uniforms;
    let src = this.main.world;
    for (const t of this.soft) {
      d.uSrc.value = src.texture; d.uFirst.value = 0;
      d.uTexel.value.set(1.6 / t.width, 1.6 / t.height);
      this._draw(renderer, this.downMat, t);
      src = t;
    }

    const g = this.glass, k = this.canopyMat.uniforms;
    k.uWorld.value = this.main.world.texture; k.uSoft.value = this.soft[1].texture; k.uMask.value = this.main.scene.depthTexture;
    k.uGlass.value.set(g.wet, g.frost, g.airspeed, g.time);
    k.uAspect.value = w / h;
    k.uEyeShip.value.copy(camera.position).sub(this.shipP).applyMatrix3(this.env.uEnvFromWorld.value);
    this._draw(renderer, this.canopyMat, this.frameRT);

    if (this.overlay.children.length) {
      const ac = renderer.autoClear, n = camera.near, f = camera.far;
      renderer.autoClear = false;
      camera.near = 0.04; camera.far = 40; camera.updateProjectionMatrix();
      renderer.setRenderTarget(this.frameRT);
      renderer.clearDepth();
      renderer.render(this.overlay, camera);
      camera.near = n; camera.far = f; camera.updateProjectionMatrix();
      renderer.autoClear = ac;
    }

    src = this.frameRT;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      d.uSrc.value = src.texture; d.uFirst.value = i === 0 ? 1 : 0;
      d.uTexel.value.set(1 / src.width, 1 / src.height);
      this._draw(renderer, this.downMat, this.down[i]);
      src = this.down[i];
    }
    const uu = this.upMat.uniforms;
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      uu.uSrc.value = src.texture; uu.uPrev.value = this.down[i].texture;
      uu.uTexel.value.set(1 / src.width, 1 / src.height);
      this._draw(renderer, this.upMat, this.up[i]);
      src = this.up[i];
    }

    const e = this.finishMat.uniforms, n = this.nerve, fm = this.film;
    e.uFrame.value = this.frameRT.texture; e.uBloom.value = src.texture;
    e.uExposure.value = renderer.toneMappingExposure * c.exposure;
    e.uDitherPhase.value = (Math.floor(c.time * 60) * 0.7548776662) % 1;
    e.uFilm.value.set(fm.bloom, fm.vignette, fm.aberration, fm.grain);
    e.uNerve.value.set(n.dread, n.shock, n.heart, n.blackout);
    e.uAdapt.value = this.adapt; e.uAspect.value = w / h;
    this._draw(renderer, this.finishMat, out);

    renderer.setRenderTarget(out);
    renderer.info.autoReset = autoReset;
  }

  /** Everything here was on the card, and the card has been taken away. */
  forget() { this._frame = 0; this.scope._tick = -1; }

  /** The rear picture, linear HDR. Null until the scope has drawn once. */
  get scopeTexture() { return this.rear.scene ? this.rear.world.texture : null; }

  dispose() {
    this.main.dispose(); this.rear.dispose(); this.probeRT.dispose(); this.shRT.dispose();
    if (this.frameRT) { this.frameRT.dispose(); for (const t of [...this.down, ...this.up, ...this.soft]) t.dispose(); }
    for (const m of [this.probeMat, this.shMat, this.canopyMat, this.downMat, this.upMat, this.finishMat]) m.dispose();
    this._geo.dispose();
  }
}
