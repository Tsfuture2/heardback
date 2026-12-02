// Lightweight duplicate detection that works offline and for CJK text.
// Uses character bigrams so "ピン留めできない" and "ピン留め機能がほしい" still match.
export function bigrams(text: string): Set<string> {
  const s = text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

export function similarity(a: string, b: string): number {
  const A = bigrams(a), B = bigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function findDuplicate<T extends { title: string; summary: string }>(
  candidate: { title: string; summary: string },
  items: T[],
  threshold = 0.35,
): T | undefined {
  let best: T | undefined, bestScore = 0;
  for (const it of items) {
    const score = Math.max(
      similarity(candidate.title, it.title),
      similarity(`${candidate.title} ${candidate.summary}`, `${it.title} ${it.summary}`),
    );
    if (score > bestScore) { best = it; bestScore = score; }
  }
  return bestScore >= threshold ? best : undefined;
}
