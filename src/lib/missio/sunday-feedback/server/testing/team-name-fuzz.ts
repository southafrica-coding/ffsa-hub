/**
 * Hub Review's team_name fuzz (team-name-normaliser/fuzz.mjs), ported: the
 * same alphabet, seeded PRNG, 10 hand cases and 20,000 random strings
 * (20,010 inputs). normA is the earlier normaliser Review found failing
 * d4da6f84's CHECK, kept to prove the fuzz bites.
 */
const A = [
  " ", "\t", "\n", "\r", "\u00a0", "\u200b", "\u200c", "\u200d", "\u2060", "\ufeff", "\u3000", "\u2028", "\u0085", "\u000b", "\u202f", "\ufe0f",
  "a", "Z", "é", "e\u0301", "😀", "👨\u200d👩\u200d👧", "🏳️\u200d🌈", "\ud83d", "\u0000", "/", "-",
];

export function teamNameFuzzCases(count = 20000): string[] {
  let s32 = 0x9e3779b9;
  const rnd = (n: number) => {
    s32 |= 0;
    s32 = (s32 + 0x6d2b79f5) | 0;
    let t = Math.imul(s32 ^ (s32 >>> 15), 1 | s32);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const cases = [
    "Ushers\u200c", "\u2060Host", "\u200d", "Kids " + "👨\u200d👩\u200d👧".repeat(30), "a".repeat(119) + "👨\u200d👩\u200d👧",
    "Team\u200d ", " \u200b\u200c ", "x".repeat(118) + " \u200d", "Ushers\u3000", "\ud800Lead",
  ];
  for (let i = 0; i < count; i++) {
    const len = rnd(4) === 0 ? 110 + rnd(30) : rnd(12);
    let s = "";
    for (let j = 0; j < len; j++) s += A[rnd(A.length)];
    cases.push(s);
  }
  return cases;
}

/** The earlier normaliser (fails the CHECK); for the fuzz's own sanity check only. */
export function normA(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = [...raw.replace(/[\s\u00a0\u200b\u3000\ufeff]+/gu, " ").trim()].slice(0, 120).join("").trim();
  return s || null;
}
