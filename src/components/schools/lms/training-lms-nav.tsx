import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Masthead } from "@/components/ffsa";
import { trainingLmsPaths } from "@/app/(admin)/departments/[slug]/lms/has-training-lms";

export type TrainingLmsTab = "classrooms" | "grading" | "gradebook";

export function TrainingLmsHeader({
  slug,
  active,
  title,
  context,
  needsGradingCount,
  actions,
}: {
  slug: string;
  active: TrainingLmsTab;
  title: string;
  context: string;
  needsGradingCount?: number;
  actions?: React.ReactNode;
}) {
  const paths = trainingLmsPaths(slug);
  const tabs: Array<{ key: TrainingLmsTab; label: string; href: string; badge?: number }> = [
    { key: "classrooms", label: "Classrooms", href: paths.home },
    { key: "grading", label: "Needs grading", href: paths.grading, badge: needsGradingCount },
    { key: "gradebook", label: "Gradebook", href: paths.gradebookIndex },
  ];

  return (
    <>
      <div className="border-b border-rule bg-bone px-5 py-2 md:px-8">
        <Link
          href={`/departments/${encodeURIComponent(slug)}`}
          className="inline-flex min-h-11 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Training Department
        </Link>
      </div>
      <Masthead context={context} title={title} actions={actions} />
      <nav
        aria-label="Training Classroom navigation"
        className="flex flex-wrap items-end gap-1 border-b border-ink bg-white px-5 pt-3 md:px-8"
      >
        {tabs.map((tab) => {
          const isCurrent = tab.key === active;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={isCurrent ? "page" : undefined}
              className={
                isCurrent
                  ? "inline-flex min-h-11 items-center gap-2 bg-ink px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  : "inline-flex min-h-11 items-center gap-2 border border-b-0 border-rule bg-bone px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
              }
            >
              <span>{tab.label}</span>
              {typeof tab.badge === "number" && tab.badge > 0 ? (
                <span
                  className={
                    isCurrent
                      ? "bg-yellow px-1.5 py-0.5 text-[9px] text-ink"
                      : "bg-ink px-1.5 py-0.5 text-[9px] text-white"
                  }
                >
                  {tab.badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
