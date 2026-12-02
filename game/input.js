// input.js — keyboard controls for driving, plus the few keys the menus
// use. Mouse input is plain DOM buttons (hud.js), so this file only
// tracks which keys are held down right now.

const DRIVE_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);

export function createInput() {
  const keys = new Set();
  const input = {
    keys,
    /** Callbacks the game wires up: pause, mute, restart, any key. */
    onPause: null,
    onMute: null,
    onRestart: null,
    onAnyKey: null,
  };

  function down(e) {
    if (DRIVE_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'KeyP' || e.code === 'Escape') input.onPause?.();
    if (e.code === 'KeyM') input.onMute?.();
    if (e.code === 'KeyR') input.onRestart?.();
    input.onAnyKey?.(e.code);
  }

  function up(e) {
    keys.delete(e.code);
  }

  function blur() {
    keys.clear();
  }

  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', blur);

  input.destroy = () => {
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', blur);
  };

  /** The driving controls, read fresh every frame. */
  input.readDrive = () => {
    const upKey = keys.has('ArrowUp') || keys.has('KeyW');
    const downKey = keys.has('ArrowDown') || keys.has('KeyS');
    const left = keys.has('ArrowLeft') || keys.has('KeyA');
    const right = keys.has('ArrowRight') || keys.has('KeyD');
    return {
      throttle: upKey ? 1 : 0,
      brake: downKey ? 1 : 0,
      steer: (left ? -1 : 0) + (right ? 1 : 0),
    };
  };

  /** True while the player is holding any driving key. */
  input.isDriving = () => {
    for (const code of DRIVE_KEYS) if (keys.has(code)) return true;
    return false;
  };

  return input;
}
