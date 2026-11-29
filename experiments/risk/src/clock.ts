export type Clock = { wall: number; monotonic: number };
export type Deadline = { start: Clock; last: Clock; duration: number };
export const sampleClock = (): Clock => ({ wall: Date.now(), monotonic: performance.timeOrigin + performance.now() });
export function expired(deadline: Deadline, now: Clock) {
  const wallDelta = now.wall - deadline.last.wall;
  const monoDelta = now.monotonic - deadline.last.monotonic;
  // Browser HR time has a common epoch across contexts and is unaffected by wall-clock adjustments.
  // Check both clocks: platforms whose monotonic clock pauses in sleep still fail closed on divergence.
  return !Number.isFinite(wallDelta + monoDelta + deadline.duration) ||
    deadline.duration <= 0 || wallDelta < 0 || monoDelta < 0 ||
    Math.abs(wallDelta - monoDelta) > 2000 ||
    now.wall - deadline.start.wall >= deadline.duration ||
    now.monotonic - deadline.start.monotonic >= deadline.duration;
}
export function clockProbe() {
  const deadline: Deadline = { start: { wall: 10000, monotonic: 1000 }, last: { wall: 10000, monotonic: 1000 }, duration: 900000 };
  const cases: [Clock, boolean][] = [
    [{ wall: 11000, monotonic: 2000 }, false],
    [{ wall: 910000, monotonic: 901000 }, true],
    [{ wall: 9999, monotonic: 2000 }, true],
    [{ wall: 11000, monotonic: 10000 }, true],
    [{ wall: 20000, monotonic: 1000 }, true],
    [{ wall: NaN, monotonic: 1000 }, true],
  ];
  if (cases.some(([now, wanted]) => expired(deadline, now) !== wanted)) throw Error('Clock guard failed');
  return { monotonicAndWallDeadline: true, rollbackAndSuspendDivergence: true, invalidClock: true };
}
