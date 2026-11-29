export type Clock = { wall: number; monotonic: number };
export type Deadline = { start: Clock; last: Clock; duration: number };
export const sampleClock = (): Clock => ({ wall: Date.now(), monotonic: performance.timeOrigin + performance.now() });
export function expired(deadline: Deadline, now: Clock) {
  const wall = now.wall - deadline.last.wall, mono = now.monotonic - deadline.last.monotonic;
  return !Number.isFinite(wall + mono + deadline.duration + deadline.start.wall + deadline.start.monotonic) || deadline.duration < 60000 || deadline.duration > 7200000 || wall < 0 || mono < 0 || Math.abs(wall - mono) > 2000 || now.wall - deadline.start.wall >= deadline.duration || now.monotonic - deadline.start.monotonic >= deadline.duration;
}
