// First-person walking on the flexing leaf, free flight through the canyon, camera shake,
// focus control, and the seven designed shots.
import { Vector3, MathUtils, Euler } from 'three';
import { U, S, bus, pushImpact } from './state.js';
import { groundAt, leafBaseHeight, soilHeight } from './leaf.js';

const V = () => new Vector3();
const _fwd = new Vector3(), _right = new Vector3(), _tmp = new Vector3();

const easeInOut = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export function createControls(camera, canvas, ctx){
  // ctx: { dew, rain, getPavilionCenter, onPreset }
  const state = {
    mode: 'walk',            // 'walk' | 'fly'
    yaw: 0.10,
    pitch: -0.02,
    pos: new Vector3(-3, 4, -34),
    vel: new Vector3(),
    keys: new Set(),
    locked: false,
    preset: 0,
    transition: null,        // {t, dur, fromPos, fromQuat, fromFov, toFn}
    hold: null,              // per-preset per-frame driver
    shake: 0,
    bob: 0,
    focusManual: 0,          // 0 = autofocus
    ready: false,
  };

  // ---------------------------------------------------------------- initial vantage
  function plateauPose(){
    const gy = groundAt(-3, -34);
    return { pos: new Vector3(-3, gy + 1.6, -34), look: new Vector3(2, gy + 4.5, 30), fov: 58 };
  }

  // ---------------------------------------------------------------- presets
  const presets = [
    // 1 — plateau under bombardment
    (t) => {
      const p = plateauPose();
      return { pos: p.pos, look: p.look, fov: 58 };
    },
    // 2 — nose-to-drop (dynamic)
    (t) => {
      const hero = ctx.rain.heroPos();
      if (hero) return null;   // transition handled by driver
      const p = plateauPose();
      return { pos: p.pos, look: p.look, fov: 50 };
    },
    // 3 — crown splash close orbit (dynamic; starts here, driver keeps it turning)
    () => {
      const cx = 6, cz = 10;
      const gy = groundAt(cx, cz);
      const a = 2.4;
      return {
        pos: new Vector3(cx + Math.cos(a) * 7.0, gy + 2.1, cz + Math.sin(a) * 7.0),
        look: new Vector3(cx, gy + 1.4, cz),
        fov: 52,
      };
    },
    // 4 — dew necklace
    () => {
      const dew = ctx.dew;
      if (dew){
        const mid = new Vector3().addVectors(dew.A, dew.B).multiplyScalar(0.5);
        mid.y -= Math.sin(Math.PI * 0.5) * (dew.A.distanceTo(dew.B) * 0.16) * 0.5;
        const off = new Vector3(dew.B.x - dew.A.x, 0, dew.B.z - dew.A.z).normalize();
        const pos = mid.clone().addScaledVector(off, -10).add(new Vector3(0, -2.4, 0));
        return { pos, look: mid, fov: 40 };
      }
      const p = plateauPose();
      return { pos: p.pos, look: p.look, fov: 50 };
    },
    // 5 — under the petal pavilion with the ants
    () => {
      const c = ctx.getPavilionCenter();
      const gy = groundAt(c.x - 11, c.z - 9);
      return {
        pos: new Vector3(c.x - 11, gy + 2.1, c.z - 9),
        look: new Vector3(c.x + 2, gy + 3.0, c.z + 2),
        fov: 55,
      };
    },
    // 6 — puddle-sea ring patterns from above
    () => {
      const p = ctx.getPuddle();
      return {
        pos: new Vector3(p.cx - 6, 46, p.cz - 30),
        look: new Vector3(p.cx, p.level, p.cz + 6),
        fov: 60,
      };
    },
    // 7 — the sun-break sparkle moment
    () => {
      const gy = groundAt(-8, -30);
      const sun = U.uSunDir.value;
      return {
        pos: new Vector3(-8, gy + 2.6, -30),
        look: new Vector3(-8 + sun.x * 60, gy + 14 + sun.y * 40, -30 + sun.z * 60),
        fov: 56,
      };
    },
  ];

  const presetNames = ['plateau', 'nose-to-drop', 'crown', 'dew', 'pavilion', 'puddle', 'sunbreak'];

  function quatLook(fromPos, toLook){
    // build a quaternion that looks from fromPos to toLook
    const _m = new (camera.matrixWorld.constructor)();
    const _obj = { };
    // use camera's own helper: temporarily
    const dummy = camera.clone();
    dummy.position.copy(fromPos);
    dummy.lookAt(toLook);
    dummy.updateMatrixWorld();
    const q = dummy.quaternion.clone();
    dummy.clear && dummy.clear();
    return q;
  }

  function applyPreset(i, instant = false){
    i = ((i % presets.length) + presets.length) % presets.length;
    state.preset = i;
    ctx.onPreset && ctx.onPreset(i);

    if (i === 6){
      // stage the break
      S.phase = 0.55;
      S.scrubHold = 26;
    }
    if (i === 2){
      ctx.rain.setZone(6, 10, 8);
    } else {
      ctx.rain.setZone(null, null, null);
    }

    const target = presets[i]();
    if (!target){ return; }

    const toPos = target.pos.clone();
    const toQuat = quatLook(toPos, target.look);
    const toFov = target.fov;

    if (instant){
      camera.position.copy(toPos);
      camera.quaternion.copy(toQuat);
      camera.fov = toFov;
      camera.updateProjectionMatrix();
      state.transition = null;
      syncYawPitch();
      afterArrive(i);
      return;
    }
    state.transition = {
      t: 0, dur: 2.1,
      fromPos: camera.position.clone(),
      fromQuat: camera.quaternion.clone(),
      fromFov: camera.fov,
      toPos, toQuat, toFov,
      preset: i,
    };
    state.hold = null;
  }

  function afterArrive(i){
    if (i === 1){
      // launch the hero drop and lock onto it
      const dir = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      ctx.rain.requestHero(camera.position, dir);
      state.hold = 'nose';
      state.holdT = 0;
    } else if (i === 2){
      state.hold = 'crown';
      state.holdT = Math.atan2(camera.position.z - 10, camera.position.x - 6);
    } else if (i === 3){
      state.hold = 'dew';
    } else {
      state.hold = 'static';
    }
  }

  function syncYawPitch(){
    const e = new Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    state.yaw = e.y;
    state.pitch = e.x;
  }

  // ---------------------------------------------------------------- input
  const onKeyDown = (ev) => {
    if (ev.repeat) return;
    state.keys.add(ev.code);
    if (ev.code === 'KeyF'){
      state.mode = state.mode === 'fly' ? 'walk' : 'fly';
      if (state.mode === 'walk') state.vel.y = 0;
    }
    if (ev.code === 'KeyR'){ applyPreset(0); }
    if (ev.code >= 'Digit1' && ev.code <= 'Digit7'){
      applyPreset(parseInt(ev.code.slice(5), 10) - 1);
    }
    if (ev.code === 'KeyP'){ ctx.onPhoto && ctx.onPhoto(); }
    if (ev.code === 'Escape' && S.photo){ ctx.onPhoto && ctx.onPhoto(); }
    // any manual input cancels a hold (except during transitions)
    if (!state.transition && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(ev.code)){
      state.hold = null;
      ctx.onPreset && ctx.onPreset(-1);
      ctx.rain.setZone(null, null, null);
    }
  };
  const onKeyUp = (ev) => state.keys.delete(ev.code);

  const onMouseMove = (ev) => {
    if (!state.locked) return;
    const sens = 0.0021;
    state.yaw -= ev.movementX * sens;
    state.pitch -= ev.movementY * sens;
    state.pitch = MathUtils.clamp(state.pitch, -1.45, 1.45);
    // manual look cancels static holds
    if (state.hold === 'static' || state.hold === 'dew'){
      state.hold = null;
      ctx.onPreset && ctx.onPreset(-1);
    }
  };

  const onWheel = (ev) => {
    state.focusManual = MathUtils.clamp(
      (state.focusManual || currentFocusGuess()) * (1 + Math.sign(ev.deltaY) * 0.12),
      0.4, 220,
    );
  };

  function currentFocusGuess(){ return 18; }

  canvas.addEventListener('click', () => {
    if (S.photo){ state.focusManual = 0; return; }   // photo: click re-arms autofocus
    canvas.requestPointerLock && canvas.requestPointerLock();
  });
  document.addEventListener('pointerlockchange', () => {
    state.locked = document.pointerLockElement === canvas;
    S.locked = state.locked;
  });
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  window.addEventListener('wheel', onWheel, { passive: true });

  // impact shake
  bus.on('impact', (e) => {
    const d = Math.hypot(e.x - camera.position.x, e.z - camera.position.z);
    if (d < 30){
      state.shake = Math.min(1.4, state.shake + (e.amp || 0.5) * (1 - d / 30) * 0.75);
    }
  });

  // ---------------------------------------------------------------- update
  const holdPos = new Vector3(), holdLook = new Vector3();

  function update(dt, t, wallDt){
    const wdt = wallDt !== undefined ? wallDt : dt;
    // --- transition between shots (wall-clock so it always feels crisp)
    if (state.transition){
      const tr = state.transition;
      tr.t += wdt / tr.dur;
      const k = easeInOut(Math.min(1, tr.t));
      camera.position.lerpVectors(tr.fromPos, tr.toPos, k);
      camera.quaternion.slerpQuaternions(tr.fromQuat, tr.toQuat, k);
      camera.fov = tr.fromFov + (tr.toFov - tr.fromFov) * k;
      camera.updateProjectionMatrix();
      if (tr.t >= 1){
        state.transition = null;
        syncYawPitch();
        afterArrive(tr.preset);
      }
      applyShake(dt, t);
      return;
    }

    // --- scripted holds
    if (state.hold === 'nose'){
      state.holdT += dt;
      let hero = ctx.rain.heroPos();
      if (!hero){
        const dir = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        ctx.rain.requestHero(camera.position, dir);
        hero = ctx.rain.heroPos();
      }
      if (hero){
        // drift slowly around the falling world-lens
        const a = state.holdT * 0.35;
        const off = _tmp.set(Math.cos(a) * 2.6, 0.45 + Math.sin(a * 0.7) * 0.5, Math.sin(a) * 2.6);
        holdPos.copy(hero).add(off);
        camera.position.lerp(holdPos, Math.min(1, dt * 4));
        camera.lookAt(hero);
        ctx.setFocus && ctx.setFocus(Math.max(1.2, camera.position.distanceTo(hero)));
        syncYawPitch();
      }
      applyShake(dt, t);
      return;
    }
    if (state.hold === 'crown'){
      state.holdT += dt * 0.16;
      const cx = 6, cz = 10;
      const gy = groundAt(cx, cz);
      holdPos.set(cx + Math.cos(state.holdT) * 7.0, gy + 2.1, cz + Math.sin(state.holdT) * 7.0);
      holdLook.set(cx, gy + 1.4, cz);
      camera.position.lerp(holdPos, Math.min(1, dt * 3));
      camera.lookAt(holdLook);
      ctx.setFocus && ctx.setFocus(camera.position.distanceTo(holdLook));
      syncYawPitch();
      applyShake(dt, t);
      return;
    }
    if (state.hold === 'dew'){
      const p = presets[3]();
      if (p){
        camera.position.lerp(p.pos, Math.min(1, dt * 2));
        camera.lookAt(p.look);
        ctx.setFocus && ctx.setFocus(camera.position.distanceTo(p.look));
        syncYawPitch();
      }
      applyShake(dt, t);
      return;
    }
    if (state.hold === 'static'){
      applyShake(dt, t);
      // tiny breathing drift
      const p = presets[state.preset];
      if (p){
        const target = p();
        if (target){
          camera.lookAt(target.look);
          syncYawPitch();
        }
      }
      return;
    }

    // --- free movement
    const k = state.keys;
    const speed = (k.has('ShiftLeft') || k.has('ShiftRight')) ? 26 : 11;
    const yaw = state.yaw;
    _fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _right.set(Math.cos(yaw), 0, -Math.sin(yaw));

    const acc = new Vector3();
    if (k.has('KeyW') || k.has('ArrowUp')) acc.add(_fwd);
    if (k.has('KeyS') || k.has('ArrowDown')) acc.sub(_fwd);
    if (k.has('KeyD') || k.has('ArrowRight')) acc.add(_right);
    if (k.has('KeyA') || k.has('ArrowLeft')) acc.sub(_right);

    if (state.mode === 'fly'){
      if (k.has('Space')) acc.y += 1;
      if (k.has('KeyC') || k.has('ControlLeft')) acc.y -= 1;
      if (acc.lengthSq() > 0) acc.normalize().multiplyScalar(speed);
      state.vel.lerp(acc, Math.min(1, dt * 5));
      camera.position.addScaledVector(state.vel, dt);
      // pitch/yaw direct look
      camera.quaternion.setFromEuler(new Euler(state.pitch, state.yaw, 0, 'YXZ'));
      // bounds
      camera.position.x = MathUtils.clamp(camera.position.x, -280, 280);
      camera.position.z = MathUtils.clamp(camera.position.z, -280, 320);
      camera.position.y = MathUtils.clamp(camera.position.y, groundAt(camera.position.x, camera.position.z) + 0.7, 430);
    } else {
      if (acc.lengthSq() > 0) acc.normalize().multiplyScalar(speed);
      state.vel.x += (acc.x - state.vel.x) * Math.min(1, dt * 8);
      state.vel.z += (acc.z - state.vel.z) * Math.min(1, dt * 8);
      camera.position.x += state.vel.x * dt;
      camera.position.z += state.vel.z * dt;
      camera.position.x = MathUtils.clamp(camera.position.x, -260, 260);
      camera.position.z = MathUtils.clamp(camera.position.z, -260, 300);
      // stand on the living ground
      const gy = groundAt(camera.position.x, camera.position.z) + 1.6;
      const moving = Math.hypot(state.vel.x, state.vel.z);
      state.bob += dt * (2.2 + moving * 0.55);
      const bobAmt = Math.min(moving / 11, 1) * 0.07;
      const targetY = gy + Math.sin(state.bob * 6.0) * bobAmt;
      camera.position.y += (targetY - camera.position.y) * Math.min(1, dt * 9);
      camera.quaternion.setFromEuler(new Euler(state.pitch, state.yaw, Math.sin(state.bob * 3.0) * bobAmt * 0.35, 'YXZ'));
    }

    applyShake(dt, t);
  }

  function applyShake(dt, t){
    if (state.shake > 0.0005){
      const s = state.shake;
      camera.position.x += Math.sin(t * 61.7) * s * 0.055;
      camera.position.y += Math.sin(t * 47.3 + 1.7) * s * 0.05;
      camera.position.z += Math.sin(t * 71.1 + 3.1) * s * 0.05;
      camera.rotation.z += Math.sin(t * 53.0) * s * 0.012;
      state.shake *= Math.exp(-3.4 * dt);
    }
  }

  // ---------------------------------------------------------------- autofocus
  let focusTimer = 0;
  function autofocus(dt){
    focusTimer -= dt;
    if (state.focusManual > 0){
      ctx.setFocus && ctx.setFocus(state.focusManual);
      return;
    }
    // scripted shots drive their own focus
    if (state.hold === 'nose' || state.hold === 'crown' || state.hold === 'dew') return;
    if (state.transition) return;
    if (focusTimer > 0) return;
    focusTimer = 0.12;
    // march the center ray until it meets the world
    const dir = _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const step = 2.2;
    let d = 0.6;
    let best = 26;
    let hit = false;
    for (let i = 0; i < 46; i++){
      _tmp.copy(camera.position).addScaledVector(dir, d);
      const g = groundAt(_tmp.x, _tmp.z);
      if (_tmp.y <= g + 0.4){ best = d; hit = true; break; }
      d += step + d * 0.10;
      best = d;
      if (d > 180) break;
    }
    // looking at the sky: hold a middle-distance focus (bee country stays readable)
    if (!hit) best = 55;
    // focus a touch in front of the hit for macro separation
    ctx.setFocus && ctx.setFocus(Math.min(90, Math.max(1.2, best * 0.92)));
  }

  return {
    state,
    update,
    autofocus,
    applyPreset,
    presetNames,
    get preset(){ return state.preset; },
    get mode(){ return state.mode; },
    reset(){ applyPreset(0); },
    setManualFocus(f){ state.focusManual = f; },
    clearManualFocus(){ state.focusManual = 0; },
  };
}
