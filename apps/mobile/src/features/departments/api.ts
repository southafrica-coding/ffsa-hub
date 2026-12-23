// API contract for Departments. Pure: takes an ApiFetch.
//
//   GET /api/departments           DepartmentSummary[] the caller can open
//   GET /api/departments/[slug]    DepartmentHome (goals, people, budget)
//   GET /api/services              HubService[] the caller can use
//
// Parsed tolerantly so a newer server can grow without breaking the app.
// A 404 on the collection means the feature is not on this Hub yet. A 404
// or 403 on one slug means that department is missing or closed to the caller.

import { z } from "zod";

import { ApiError, type ApiFetch, type ApiFetchInit } from "@/lib/api";

import { strings } from "./strings";

type Init = Pick<ApiFetchInit, "signal">;

const nullableString = z.string().nullish().transform((v) => v || null);

const accessSchema = z
  .object({
    canSeeDepartmentDetail: z.boolean().catch(false),
    canSeeBudget: z.boolean().catch(false),
    canEditBudget: z.boolean().catch(false),
    canEditRocks: z.boolean().catch(false),
    canSeePeopleEmails: z.boolean().catch(false),
  })
  .catch({
    canSeeDepartmentDetail: false,
    canSeeBudget: false,
    canEditBudget: false,
    canEditRocks: false,
    canSeePeopleEmails: false,
  });

export const departmentSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  cluster: nullableString,
  parentSlug: nullableString,
  parentName: nullableString,
  purpose: nullableString,
  memberCount: z.number().nullish().transform((v) => (typeof v === "number" ? v : null)),
  active: z.boolean().catch(true),
  budgetOnly: z.boolean().catch(false),
  access: accessSchema,
});

export const rockSchema = z.object({
  id: z.string(),
  departmentSlug: z.string().catch(""),
  title: z.string(),
  owner: z.string().catch(""),
  status: z.enum(["on_track", "off_track", "done"]).catch("on_track"),
  dueOn: nullableString,
  quarter: z.string().catch(""),
});

const personSchema = z.object({
  name: z.string().catch("Unknown"),
  capacity: z.enum(["leader", "member"]).catch("member"),
  role: nullableString,
  email: nullableString,
});

const okrSchema = z.object({
  departmentSlug: z.string().catch(""),
  cycleName: nullableString,
  cycleSlug: nullableString,
  href: z.string().catch(""),
  objectives: z
    .array(
      z.object({
        title: z.string().catch(""),
        keyResults: z
          .array(
            z.object({
              id: z.string().catch(""),
              label: nullableString,
              description: z.string().catch(""),
              status: z.string().catch("not_started"),
            }),
          )
          .nullish()
          .transform((v) => v ?? []),
      }),
    )
    .nullish()
    .transform((v) => v ?? []),
});

export const departmentHomeSchema = z.object({
  department: departmentSummarySchema,
  access: accessSchema,
  people: z.array(personSchema).nullish().transform((v) => v ?? null),
  okrs: okrSchema.nullish().transform((v) => v ?? null),
  rocks: z
    .array(z.unknown())
    .nullish()
    .transform((rows) =>
      rows
        ? rows.flatMap((r) => {
            const p = rockSchema.safeParse(r);
            return p.success ? [p.data] : [];
          })
        : null,
    ),
  budget: z
    .object({
      departmentSlug: z.string().catch(""),
      links: z
        .array(
          z.object({
            projectId: nullableString,
            name: nullableString,
            budgetCents: z.number().catch(0),
            spentCents: z.number().catch(0),
            currency: z.literal("ZAR").catch("ZAR"),
          }),
        )
        .nullish()
        .transform((v) => v ?? []),
    })
    .nullish()
    .transform((v) => v ?? null),
});

export const hubServiceSchema = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string().catch(""),
  href: z.string().catch(""),
  moduleId: z.string().catch(""),
  audience: z.enum(["all_signed_in", "point_leaders", "owners_only"]).catch("all_signed_in"),
});

const departmentListSchema = z.array(z.unknown()).transform((rows) =>
  rows.flatMap((r) => {
    const p = departmentSummarySchema.safeParse(r);
    return p.success ? [p.data] : [];
  }),
);

const serviceListSchema = z.array(z.unknown()).transform((rows) =>
  rows.flatMap((r) => {
    const p = hubServiceSchema.safeParse(r);
    return p.success ? [p.data] : [];
  }),
);

export type DepartmentSummary = z.infer<typeof departmentSummarySchema>;
export type DepartmentHome = z.infer<typeof departmentHomeSchema>;
export type HubService = z.infer<typeof hubServiceSchema>;
export type Rock = z.infer<typeof rockSchema>;
export type DepartmentAccess = z.infer<typeof accessSchema>;

export function getDepartments(apiFetch: ApiFetch, init?: Init) {
  return apiFetch("/api/departments", { ...init, schema: departmentListSchema });
}

export function getDepartment(apiFetch: ApiFetch, slug: string, init?: Init) {
  return apiFetch(`/api/departments/${encodeURIComponent(slug)}`, { ...init, schema: departmentHomeSchema });
}

export function getServices(apiFetch: ApiFetch, init?: Init) {
  return apiFetch("/api/services", { ...init, schema: serviceListSchema });
}

/** Collection endpoint missing: this Hub build does not have Departments yet. */
export function isMissingEndpoint(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

export function isForbidden(err: unknown): boolean {
  return err instanceof ApiError && (err.kind === "forbidden" || err.status === 403);
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

export function listErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.kind === "forbidden") return strings.common.forbidden;
    if (err.status === 404) return strings.common.comingSoon;
    if (err.kind === "network" || err.kind === "timeout") return strings.common.network;
  }
  return strings.common.generic;
}

export function detailErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.kind === "forbidden" || err.status === 403 || err.status === 404) return strings.common.notFound;
    if (err.kind === "network" || err.kind === "timeout") return strings.common.network;
  }
  if (err instanceof Error && err.message === "coming-soon") return strings.common.comingSoon;
  if (err instanceof Error && err.message === "not found") return strings.common.notFound;
  return strings.common.generic;
}

/** @deprecated Use listErrorMessage or detailErrorMessage. Kept for older tests. */
export function loadErrorMessage(err: unknown): string {
  return listErrorMessage(err);
}
