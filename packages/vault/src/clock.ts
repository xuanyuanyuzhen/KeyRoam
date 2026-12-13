import { validLockMinutes } from '@keyroam/core';

export type Clock = { wall: number; monotonic: number };
export type Deadline = { start: Clock; last: Clock; duration: number };
export const sampleClock = (): Clock => ({ wall: Date.now(), monotonic: performance.timeOrigin + performance.now() });
export const expiresAt = (deadline: Deadline) => deadline.duration === 0 ? null : deadline.start.wall + deadline.duration;
export function expired(deadline: Deadline, now: Clock) {
  const wall = now.wall - deadline.last.wall, mono = now.monotonic - deadline.last.monotonic;
  if (!Number.isFinite(deadline.duration) || !validLockMinutes(deadline.duration / 60000) ||
      !Number.isFinite(wall + mono + deadline.start.wall + deadline.start.monotonic) ||
      wall < 0 || mono < 0 || Math.abs(wall - mono) > 2000) return true;
  return deadline.duration !== 0 && (now.wall - deadline.start.wall >= deadline.duration || now.monotonic - deadline.start.monotonic >= deadline.duration);
}
