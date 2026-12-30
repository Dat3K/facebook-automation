import { ValidationError } from "../errors.ts";

export type Rng = () => number;

export function assignVariants(
  variantIds: number[],
  groupIds: number[],
  rng: Rng = Math.random,
): number[] {
  if (variantIds.length === 0) throw new ValidationError("Cần ít nhất 1 Variant");
  if (variantIds.length === 1) return groupIds.map(() => variantIds[0]);

  const result: number[] = [];
  let previous: number | null = null;

  for (let i = 0; i < groupIds.length; i++) {
    const candidates = variantIds.filter((id) => id !== previous);
    const rawIndex = Math.floor(rng() * candidates.length);
    const index = Math.min(Math.max(rawIndex, 0), candidates.length - 1);
    const picked = candidates[index];
    result.push(picked);
    previous = picked;
  }

  return result;
}
