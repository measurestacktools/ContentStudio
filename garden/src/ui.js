// Compact controls: storm phase scrub, time dilation, creature activity, photo mode, quality, shots.
import { S, updateStorm, phaseLabel, setQuality } from './state.js';

export function initUI(handlers){
  const $ = (id) => document.getElementById(id);
  const phaseInput = $('phase');
  const phaseName = $('phaseName');
  const presetBtns = Array.from(document.querySelectorAll('#presets button'));
  const tMacro = $('tMacro'), tNorm = $('tNorm');
  const tBugs = $('tBugs'), tPhoto = $('tPhoto');
  const qualBtns = Array.from(document.querySelectorAll('#qual button'));
  const hint = $('hint');

  let dragging = false;

  // ---- phase scrub
  phaseInput.addEventListener('input', () => {
    dragging = true;
    S.phase = phaseInput.value / 1000;
    S.scrubHold = 4.0;             // hold the auto-cycle while the user scrubs
    handlers.onPhase && handlers.onPhase(S.phase);
  });
  const stopDrag = () => { dragging = false; };
  phaseInput.addEventListener('change', stopDrag);
  phaseInput.addEventListener('mouseup', stopDrag);
  phaseInput.addEventListener('pointerup', stopDrag);

  // ---- presets
  presetBtns.forEach((b) => {
    b.addEventListener('click', () => {
      b.blur();
      handlers.setPreset && handlers.setPreset(parseInt(b.dataset.p, 10));
    });
  });
  function syncPreset(i){
    presetBtns.forEach((b, k) => b.classList.toggle('on', k === i));
  }

  // ---- time dilation
  function setMacro(on){
    S.macro = on;
    S.timeScale = on ? 0.1 : 1.0;
    tMacro.classList.toggle('on', on);
    tNorm.classList.toggle('on', !on);
  }
  tMacro.addEventListener('click', () => { tMacro.blur(); setMacro(true); });
  tNorm.addEventListener('click', () => { tNorm.blur(); setMacro(false); });

  // ---- creatures
  tBugs.addEventListener('click', () => {
    tBugs.blur();
    S.creaturesOn = !S.creaturesOn;
    tBugs.classList.toggle('on', S.creaturesOn);
  });

  // ---- photo mode
  tPhoto.addEventListener('click', () => {
    tPhoto.blur();
    handlers.setPhoto && handlers.setPhoto();
  });
  function syncPhoto(on){
    document.body.classList.toggle('photo', on);
    tPhoto.classList.toggle('on', on);
    if (on && document.exitPointerLock) document.exitPointerLock();
  }

  // ---- quality
  qualBtns.forEach((b) => {
    b.addEventListener('click', () => {
      b.blur();
      const q = b.dataset.q;
      setQuality(q);
      qualBtns.forEach((x) => x.classList.toggle('on', x === b));
      handlers.setQuality && handlers.setQuality(q);
    });
  });

  // ---- per-frame tick
  let labelCache = '';
  function tick(){
    const label = phaseLabel(S.phase);
    if (label !== labelCache){
      labelCache = label;
      phaseName.innerHTML = 'storm · <b>' + label + '</b>';
    }
    if (!dragging){
      const v = Math.round(S.phase * 1000);
      if (phaseInput.value !== String(v)) phaseInput.value = String(v);
    }
  }

  // hint fades away
  setTimeout(() => hint.classList.add('gone'), 9000);

  return { tick, syncPreset, syncPhoto, setMacro };
}
