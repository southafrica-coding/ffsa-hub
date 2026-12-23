/**
 * @deprecated Retired in Departments Wave 1.
 * Department and service pages now use the shared design-system components in
 * `@/components/ffsa` and `@/components/ffsa/department-ui`.
 *
 * Kept as a thin re-export only because `src/app/(admin)/home/page.tsx`
 * (outside the Departments/Services UI lane) still imports from `../departments/local-ui`.
 * Delete this file once that import moves to `@/components/ffsa/department-ui`.
 */
export { DataTable, EmptyNote, LocalTabs, PageHeading, SectionHeading, StackLink } from "@/components/ffsa/department-ui";
