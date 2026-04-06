export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function indexOfCell(x: number, y: number, width: number): number {
  return y * width + x;
}

export function distanceSquared(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;

  return dx * dx + dy * dy;
}

export function createId(prefix: string, seed: number): string {
  return `${prefix}-${seed.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

