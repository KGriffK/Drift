export type PermissionState = 'granted' | 'denied' | 'not-needed' | 'unsupported' | 'error';

export interface MotionPermissionResult {
  orientation: PermissionState;
  motion: PermissionState;
}

interface PermissionTarget {
  requestPermission?: () => Promise<string>;
}

function ask(target: PermissionTarget | undefined): Promise<PermissionState> {
  if (!target) return Promise.resolve('unsupported');
  if (typeof target.requestPermission !== 'function') return Promise.resolve('not-needed');
  try {
    return target
      .requestPermission()
      .then((r): PermissionState => (r === 'granted' ? 'granted' : 'denied'))
      .catch((): PermissionState => 'error');
  } catch {
    return Promise.resolve('error');
  }
}

/**
 * iOS needs a separate permission for DeviceOrientation and DeviceMotion, and
 * each prompt must start from a tap. Both requests are started in the same
 * tick, so call this directly from a click handler, before any `await`.
 *
 * Never rejects. A denied or missing sensor is a normal outcome.
 */
export function requestMotionPermissions(
  win: { DeviceOrientationEvent?: unknown; DeviceMotionEvent?: unknown } = window as never,
): Promise<MotionPermissionResult> {
  const o = ask(win.DeviceOrientationEvent as PermissionTarget | undefined);
  const m = ask(win.DeviceMotionEvent as PermissionTarget | undefined);
  return Promise.all([o, m]).then(([orientation, motion]) => ({ orientation, motion }));
}

export const usable = (s: PermissionState) => s === 'granted' || s === 'not-needed';

export function describePermissions(r: MotionPermissionResult | null): string {
  if (!r) return 'not asked';
  if (r.orientation === 'unsupported' && r.motion === 'unsupported') return 'no motion sensors on this device';
  if (!usable(r.orientation) && !usable(r.motion)) return 'motion off (denied or unavailable)';
  return 'motion on';
}
