"use client";

import { useEffect, useState } from "react";
import { Flipbook, type FlipPage } from "./flipbook";

// The product page's free preview: the pages Media marked as preview,
// served clean. Signed links expire, so refetch if one fails.
export function PreviewFlipbook({ slug, fallback }: { slug: string; fallback: React.ReactNode }) {
  const [pages, setPages] = useState<FlipPage[] | null>(null);
  const [total, setTotal] = useState<number | undefined>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    fetch(`/api/store/preview/${encodeURIComponent(slug)}`)
      .then((r) => r.json())
      .then((b) => {
        if (!live) return;
        setPages(Array.isArray(b.pages) ? b.pages : []);
        setTotal(b.total || undefined);
      })
      .catch(() => live && setPages([]));
    return () => {
      live = false;
    };
  }, [slug, tick]);

  if (pages === null) {
    return <div className="aspect-[3/4] w-full animate-pulse bg-bone-2 md:aspect-auto md:min-h-[28rem] md:flex-1" />;
  }
  if (pages.length === 0) return <>{fallback}</>;
  return (
    <Flipbook
      fill
      className="md:min-h-0 md:flex-1"
      pages={pages}
      total={total}
      onNeedRefresh={() => setTick((t) => t + 1)}
      footer={<span>Preview · {pages.length} of {total ?? pages.length} pages</span>}
    />
  );
}
