import { describe, expect, it } from "vitest";
import {
  PRODUCT_COLUMNS,
  PRODUCT_COLUMNS_WITHOUT_OFFER_PDF,
  createProduct,
  getProduct,
  getProductsByIds,
  isOfferPdfColumnMissing,
  listPublishedProducts,
  selectStoreProducts,
  updateProduct,
} from "@/services/store";

const MISSING = { code: "42703", message: "column store_products.offer_pdf does not exist" };
/** Real PostgREST 16.6 write error when the column is not in the schema cache. */
const PGRST204 = {
  code: "PGRST204",
  message: "Could not find the 'offer_pdf' column of 'store_products' in the schema cache",
};
const PRODUCT = { id: "prod-review", slug: "yearendreview2026", title: "Year-End Review 2026", kind: "digital", status: "published" };

describe("isOfferPdfColumnMissing", () => {
  it("recognises Postgres 42703 and PostgREST's wording for offer_pdf, and ignores other errors", () => {
    expect(isOfferPdfColumnMissing(MISSING)).toBe(true);
    expect(isOfferPdfColumnMissing({ message: 'column "store_products.offer_pdf" does not exist' })).toBe(true);
    expect(isOfferPdfColumnMissing({ code: "42703", message: "column store_products.offer_pdf does not exist" })).toBe(true);
    expect(isOfferPdfColumnMissing(PGRST204)).toBe(true);
    expect(isOfferPdfColumnMissing(null)).toBe(false);
    expect(isOfferPdfColumnMissing({ code: "42703", message: 'column store_products.cover_image_url does not exist' })).toBe(false);
    expect(isOfferPdfColumnMissing({ code: "PGRST204", message: "Could not find the 'cover_image_url' column of 'store_products' in the schema cache" })).toBe(false);
    expect(isOfferPdfColumnMissing({ code: "42P01", message: 'relation "store_products" does not exist' })).toBe(false);
    expect(isOfferPdfColumnMissing({ code: "42501", message: "permission denied" })).toBe(false);
  });
});

type Call = { op: string; columns: string; payload?: unknown };

/** A thenable query builder that fails when the offer_pdf column is requested or written. */
function missingColumnClient(row: unknown, opts: { present?: boolean; missingError?: { code?: string; message: string } } = {}) {
  const calls: Call[] = [];
  const from = () => {
    let columns = "";
    let op = "select";
    let payload: unknown;
    const q: Record<string, unknown> = {};
    const finish = () => {
      calls.push({ op, columns, payload });
      const mentionsColumn =
        columns.includes("offer_pdf") || (payload != null && typeof payload === "object" && "offer_pdf" in (payload as object));
      if (!opts.present && mentionsColumn) return { data: null, error: opts.missingError ?? MISSING };
      let data = row;
      if (op === "maybeSingle" || op === "single") {
        data = Array.isArray(row) ? row[0] ?? null : row;
      }
      // Before 437 the row itself has no offer_pdf.
      if (!opts.present && data && typeof data === "object") {
        const strip = (r: object) => {
          const copy = { ...r } as Record<string, unknown>;
          delete copy.offer_pdf;
          return copy;
        };
        data = Array.isArray(data) ? data.map((r) => strip(r as object)) : strip(data as object);
      }
      return { data, error: null };
    };
    q.select = (c: string) => {
      columns = c;
      return q;
    };
    q.eq = () => q;
    q.in = () => q;
    q.order = () => q;
    q.maybeSingle = () => {
      op = "maybeSingle";
      return q;
    };
    q.single = () => {
      op = "single";
      return q;
    };
    q.insert = (rowIn: unknown) => {
      op = "insert";
      payload = rowIn;
      return q;
    };
    q.update = (rowIn: unknown) => {
      op = "update";
      payload = rowIn;
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(finish()).then(resolve, reject);
    return q;
  };
  return { client: { from: (_table: string) => from() }, calls };
}

describe("product reads before migration 437", () => {
  it("selectStoreProducts retries without offer_pdf and defaults the flag to false", async () => {
    const columns: string[] = [];
    const result = await selectStoreProducts((cols) => {
      columns.push(cols);
      if (cols === PRODUCT_COLUMNS) return Promise.resolve({ data: null, error: MISSING });
      return Promise.resolve({ data: { ...PRODUCT }, error: null });
    });
    expect(columns).toEqual([PRODUCT_COLUMNS, PRODUCT_COLUMNS_WITHOUT_OFFER_PDF]);
    expect(result.error).toBeNull();
    expect(result.data).toEqual({ ...PRODUCT, offer_pdf: false });
  });

  it("getProduct, getProductsByIds and listPublishedProducts keep working when the column is missing", async () => {
    const one = missingColumnClient(PRODUCT);
    const got = await getProduct(one.client, PRODUCT.id);
    expect(got.error).toBeNull();
    expect(got.data).toEqual({ ...PRODUCT, offer_pdf: false });
    expect(one.calls.map((c) => c.columns)).toEqual([PRODUCT_COLUMNS, PRODUCT_COLUMNS_WITHOUT_OFFER_PDF]);

    const many = missingColumnClient([PRODUCT]);
    const listed = await getProductsByIds(many.client, [PRODUCT.id]);
    expect(listed.error).toBeNull();
    expect(listed.data).toEqual([{ ...PRODUCT, offer_pdf: false }]);

    const pub = missingColumnClient([PRODUCT]);
    const published = await listPublishedProducts(pub.client);
    expect(published.error).toBeNull();
    expect(published.data).toEqual([{ ...PRODUCT, offer_pdf: false }]);
  });

  it("does not retry when a different column is missing, or when offer_pdf is already there", async () => {
    const other = { code: "42703", message: 'column store_products.cover_image_url does not exist' };
    const failed = await selectStoreProducts(() => Promise.resolve({ data: null, error: other }));
    expect(failed.error).toEqual(other);

    const columns: string[] = [];
    const ok = await selectStoreProducts((cols) => {
      columns.push(cols);
      return Promise.resolve({ data: { ...PRODUCT, offer_pdf: true }, error: null });
    });
    expect(columns).toEqual([PRODUCT_COLUMNS]);
    expect(ok.data).toEqual({ ...PRODUCT, offer_pdf: true });
  });
});

describe("product writes before migration 437", () => {
  it("createProduct and updateProduct retry without offer_pdf and default the flag to false", async () => {
    const created = missingColumnClient({ ...PRODUCT });
    const insert = await createProduct(created.client, { ...PRODUCT, offer_pdf: true } as never);
    expect(insert.error).toBeNull();
    expect(insert.data).toEqual({ ...PRODUCT, offer_pdf: false });
    expect(created.calls).toHaveLength(2);
    expect(created.calls[0].payload).toMatchObject({ offer_pdf: true });
    expect(created.calls[1].payload).not.toHaveProperty("offer_pdf");
    expect(created.calls[1].columns).toBe(PRODUCT_COLUMNS_WITHOUT_OFFER_PDF);

    const updated = missingColumnClient({ ...PRODUCT, title: "Year-End Review 2026" });
    const patch = await updateProduct(updated.client, PRODUCT.id, { offer_pdf: true, title: "Year-End Review 2026" });
    expect(patch.error).toBeNull();
    expect(patch.data).toEqual({ ...PRODUCT, title: "Year-End Review 2026", offer_pdf: false });
    expect(updated.calls[0].payload).toMatchObject({ offer_pdf: true });
    expect(updated.calls[1].payload).not.toHaveProperty("offer_pdf");
  });

  it("retries create and update on PostgREST PGRST204 (the real write error before 437)", async () => {
    const created = missingColumnClient({ ...PRODUCT }, { missingError: PGRST204 });
    const insert = await createProduct(created.client, { ...PRODUCT, offer_pdf: true } as never);
    expect(insert.error).toBeNull();
    expect(insert.data).toEqual({ ...PRODUCT, offer_pdf: false });
    expect(created.calls).toHaveLength(2);
    expect(created.calls[0].payload).toMatchObject({ offer_pdf: true });
    expect(created.calls[1].payload).not.toHaveProperty("offer_pdf");
    expect(created.calls[1].columns).toBe(PRODUCT_COLUMNS_WITHOUT_OFFER_PDF);

    const updated = missingColumnClient({ ...PRODUCT, title: "Year-End Review 2026" }, { missingError: PGRST204 });
    const patch = await updateProduct(updated.client, PRODUCT.id, { offer_pdf: false, title: "Year-End Review 2026" });
    expect(patch.error).toBeNull();
    expect(patch.data).toEqual({ ...PRODUCT, title: "Year-End Review 2026", offer_pdf: false });
    expect(updated.calls[0].payload).toMatchObject({ offer_pdf: false });
    expect(updated.calls[1].payload).not.toHaveProperty("offer_pdf");
  });
});
