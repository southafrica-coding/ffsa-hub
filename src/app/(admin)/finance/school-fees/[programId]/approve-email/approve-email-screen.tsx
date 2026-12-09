"use client";

import { useMemo } from "react";
import { ApproveEmailPanel } from "./approve-email-panel";
import { httpApproveEmailClient } from "./approve-email-client";

export function ApproveEmailScreen({ programId, emailsOn, templateHint }: { programId: string; emailsOn: boolean; templateHint: string | null }) {
  const client = useMemo(() => httpApproveEmailClient(programId), [programId]);
  return <ApproveEmailPanel client={client} emailsOn={emailsOn} templateHint={templateHint} />;
}
