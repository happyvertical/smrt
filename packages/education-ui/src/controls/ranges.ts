export function position(value: number, min: number, max: number): number {
  return min === max
    ? 0
    : Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
}

export function clockText(minutes: number): string {
  return [Math.floor(minutes / 60), minutes % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

export function onStep(value: number, min: number, step: number): boolean {
  const index = (value - min) / step;
  const tolerance = Math.min(
    1e-9,
    Number.EPSILON * Math.max(1, Math.abs(index)) * 8,
  );
  return Math.abs(index - Math.round(index)) <= tolerance;
}
