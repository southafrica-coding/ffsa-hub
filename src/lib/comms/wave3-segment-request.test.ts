import { describe, expect, it, vi } from "vitest";
import { normalizeSegmentRules } from "./segment-preview";
import { buildSegmentPreviewRequest, fetchSegmentPreview, type SegmentRule } from "./wave3-api";
import { buildRulesPayload } from "@/components/communications/segment-builder";

const LABEL_A = "11111111-1111-1111-1111-111111111111";
const LABEL_B = "22222222-2222-2222-2222-222222222222";
const LIST_A = "33333333-3333-3333-3333-333333333333";

type Row = Parameters<typeof buildRulesPayload>[0][number];
function row(patch: Partial<Row>): Row {
  return {
    id: "r",
    negate: false,
    type: "has_label",
    labelId: LABEL_A,
    listId: LIST_A,
    countriesText: "South Africa",
    campusText: "",
    statusValue: "active",
    consentValue: "subscribed",
    ...patch,
  };
}

const CASES: Array<{ name: string; rows: Row[] }> = [
  { name: "one label", rows: [row({})] },
  {
    name: "labels + list + narrowing filters",
    rows: [
      row({}),
      row({ type: "in_list" }),
      row({ type: "status", statusValue: "active" }),
      row({ type: "campus", campusText: "Potchefstroom, Pretoria" }),
      row({ type: "consent_status", consentValue: "subscribed" }),
      row({ type: "in_country", countriesText: "South Africa, Namibia" }),
    ],
  },
  {
    name: "with NOT exclusions",
    rows: [row({}), row({ labelId: LABEL_B, negate: true }), row({ type: "in_list", negate: true })],
  },
];

describe("M1: segment preview request body is accepted by #895's real normalizeSegmentRules", () => {
  for (const matchOp of ["and", "or"] as const) {
    for (const c of CASES) {
      it(`${matchOp.toUpperCase()} · ${c.name}`, () => {
        const rules = buildRulesPayload(c.rows);
        expect(rules.length).toBe(c.rows.length);
        const body = buildSegmentPreviewRequest(matchOp, rules, 10);
        expect(Object.keys(body).sort()).toEqual(["rule", "sampleSize"]);
        const result = normalizeSegmentRules(body);
        expect(result.ok, result.ok ? "" : result.error).toBe(true);
        if (result.ok) {
          expect(result.rules.op).toBe(matchOp);
          expect(result.rules.rules).toEqual(rules);
        }
      });
    }
  }

  it("the old { op, rules } body is rejected (regression guard)", () => {
    const rules: SegmentRule[] = [{ type: "has_label", label_id: LABEL_A }];
    const old = normalizeSegmentRules({ op: "and", rules, sampleSize: 10 });
    expect(old.ok).toBe(false);
    if (!old.ok) expect(old.error).toBe('Unknown key "op".');
  });

  it("fetchSegmentPreview posts the built body unchanged", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    const body = buildSegmentPreviewRequest("or", [{ type: "in_list", list_id: LIST_A }], 10);
    await fetchSegmentPreview(body, fetcher);
    const sent = JSON.parse((fetcher.mock.calls[0]![1] as RequestInit).body as string);
    expect(sent).toEqual({ rule: { op: "or", rules: [{ type: "in_list", list_id: LIST_A }] }, sampleSize: 10 });
    expect(normalizeSegmentRules(sent).ok).toBe(true);
  });
});
