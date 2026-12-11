export function normalize(vector: number[]): number[] {
  const length = Math.hypot(...vector);
  return length ? vector.map((value) => value / length) : vector;
}

export function centroid(vectors: number[][]): number[] {
  const dimensions = vectors[0]?.length ?? 0;
  const sum = new Array<number>(dimensions).fill(0);
  for (const vector of vectors)
    vector.forEach((value, index) => {
      sum[index] = (sum[index] ?? 0) + value;
    });
  return normalize(sum);
}

export function toPgVector(vector: number[]): string {
  return `[${vector.join(',')}]`;
}
