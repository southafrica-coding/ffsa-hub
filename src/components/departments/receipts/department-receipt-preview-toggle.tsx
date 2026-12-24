"use client";

import { useState } from "react";
import { fetchDepartmentReceiptFileUrl } from "@/lib/finance/base-receipts-client";
import ReceiptFilePreview from "./receipt-file-preview";
import { BTN } from "./receipts-ui-shared";

/** "View receipt" toggle that expands the inline preview for a department receipt row. */
export default function DepartmentReceiptPreviewToggle({
  slug,
  receiptId,
  hasFile = true,
  defaultOpen = false,
}: {
  slug: string;
  receiptId: string;
  hasFile?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mt-3 flex min-w-0 flex-col gap-2">
      <div>
        <button type="button" className={BTN} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide receipt" : "View receipt"}
        </button>
      </div>
      {open ? (
        <ReceiptFilePreview
          fetchFile={() => fetchDepartmentReceiptFileUrl(slug, receiptId)}
          hasFile={hasFile}
          autoLoad
        />
      ) : null}
    </div>
  );
}
