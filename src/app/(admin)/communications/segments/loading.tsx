import { Masthead } from "@/components/ffsa";

export default function SegmentsLoading() {
  return (
    <div className="ffsa-screen">
      <Masthead context="Communications · Audience" title="Audience segments" />
      <div className="space-y-4 px-5 py-6 md:px-8 md:py-7">
        <div className="h-12 w-full animate-pulse border border-rule bg-bone" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="h-72 animate-pulse border border-rule bg-bone lg:col-span-7" />
          <div className="h-72 animate-pulse border border-rule bg-bone lg:col-span-5" />
        </div>
      </div>
    </div>
  );
}
