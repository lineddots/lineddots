// Touch-control maths, shared by the input manager and the on-screen pad.
// DOM-free (and engine-free) so it can be checked headlessly.
//
// The stick is quantized to the same four booleans the keyboard produces, so a
// touch player has exactly the keyboard's movement model — no analog speed
// bonus, no aim assist, nothing that changes the skill ceiling. Look is a
// drag-to-radians conversion, clamped like the mouse path.

export type TouchButtonAction = 'fire' | 'jump' | 'dash' | 'ability' | 'zoom' | 'crouch' | 'use';

export const DEFAULT_TOUCH_SENSITIVITY = 0.0055; // radians per CSS pixel of drag
export const MIN_TOUCH_SENSITIVITY = 0.002;
export const MAX_TOUCH_SENSITIVITY = 0.016;

// A thumb resting near the middle of the stick must not walk you off a ledge.
export const TOUCH_STICK_DEADZONE = 0.24;
// Past this component an axis counts as held. Keyboard parity: no magnitude.
export const TOUCH_AXIS_THRESHOLD = 0.38;

export type TouchAxes = {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
};

const NO_AXES: TouchAxes = { forward: false, back: false, left: false, right: false };

// Stick position (x right, y forward, each −1..1) → the keyboard's four flags.
export function stickAxes(x: number, y: number): TouchAxes {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return NO_AXES;
  const cx = Math.max(-1, Math.min(1, x));
  const cy = Math.max(-1, Math.min(1, y));
  if (Math.hypot(cx, cy) < TOUCH_STICK_DEADZONE) return NO_AXES;
  return {
    forward: cy > TOUCH_AXIS_THRESHOLD,
    back: cy < -TOUCH_AXIS_THRESHOLD,
    left: cx < -TOUCH_AXIS_THRESHOLD,
    right: cx > TOUCH_AXIS_THRESHOLD,
  };
}

export function clampTouchSensitivity(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_TOUCH_SENSITIVITY;
  return Math.max(MIN_TOUCH_SENSITIVITY, Math.min(MAX_TOUCH_SENSITIVITY, n));
}

// Drag → rotation. Same sign convention as the mouse path (drag right turns
// right, drag down looks down). A fast flick is clamped per event rather than
// dropped: on a touchscreen it is real input, not a cursor-warp spike.
export function touchLookDelta(
  dxPx: number,
  dyPx: number,
  radPerPx: number,
  maxRad: number,
): { yaw: number; pitch: number } {
  if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return { yaw: 0, pitch: 0 };
  const r = Number.isFinite(radPerPx) ? radPerPx : DEFAULT_TOUCH_SENSITIVITY;
  const clamp = (v: number) => Math.max(-maxRad, Math.min(maxRad, v));
  return { yaw: clamp(dxPx * r), pitch: clamp(dyPx * r) };
}
