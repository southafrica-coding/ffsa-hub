import {
  mapWave4HttpError,
  normalizeBurnStatus,
  normalizeReceiptDto,
  normalizeReceiptSummary,
  type BurnSlotAction,
  type BurnSlotRole,
  type DepartmentReceiptDto,
  type DepartmentReceiptsListResponse,
  type DepartmentReceiptStatus,
  type EvaluationFunnelStage,
  type FunnelCandidateDto,
  type FunnelListResponse,
  type PcoScheduleResponse,
  type PcoServiceKey,
  type PrayerBurnDetailResponse,
  type PrayerBurnDto,
  type PrayerBurnListResponse,
  type PrayerBurnSlotDto,
  type PrayerBurnStatus,
  type ReceiptDecisionResponse,
  type Wave4ApiError,
} from "./wave4-types";

export type Wave4Result<T> = { ok: true; data: T } | { ok: false; error: Wave4ApiError };

async function requestJson<T>(
  url: string,
  init: RequestInit | undefined,
  context: "burns" | "funnel" | "pco" | "receipts"
): Promise<Wave4Result<T>> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      return { ok: false, error: mapWave4HttpError(res.status, context) };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      error: {
        status: 0,
        isPreMigration: false,
        message: "Couldn't reach the Hub right now. Check your connection and try again.",
      },
    };
  }
}

function normalizeBurn(b: PrayerBurnDto): PrayerBurnDto {
  return { ...b, status: normalizeBurnStatus(b.status) };
}

// ---------------------------------------------------------------------------
// Prayer Burn API
// ---------------------------------------------------------------------------

export async function fetchPrayerBurns(options?: {
  status?: PrayerBurnStatus;
  upcoming?: boolean;
}): Promise<Wave4Result<PrayerBurnListResponse>> {
  const params = new URLSearchParams();
  if (options?.status) params.set("status", options.status);
  if (options?.upcoming) params.set("upcoming", "true");
  const qs = params.toString();
  const res = await requestJson<PrayerBurnListResponse>(
    `/api/prayer-room/burns${qs ? `?${qs}` : ""}`,
    { method: "GET" },
    "burns"
  );
  if (!res.ok) return res;
  return {
    ok: true,
    data: {
      canManage: Boolean(res.data.canManage),
      burns: (res.data.burns ?? []).map(normalizeBurn),
    },
  };
}

export async function fetchPrayerBurnDetail(burnId: string): Promise<Wave4Result<PrayerBurnDetailResponse>> {
  const res = await requestJson<PrayerBurnDetailResponse>(
    `/api/prayer-room/burns/${encodeURIComponent(burnId)}`,
    { method: "GET" },
    "burns"
  );
  if (!res.ok) return res;
  return {
    ok: true,
    data: {
      canManage: Boolean(res.data.canManage),
      burn: normalizeBurn(res.data.burn),
      slots: res.data.slots ?? [],
    },
  };
}

export async function createPrayerBurn(input: {
  title: string;
  startsAt: string;
  endsAt: string;
  slotMinutes: number;
  status: PrayerBurnStatus;
}): Promise<Wave4Result<{ burn: PrayerBurnDto; slots: PrayerBurnSlotDto[] }>> {
  const res = await requestJson<{ burn: PrayerBurnDto; slots: PrayerBurnSlotDto[] }>(
    "/api/prayer-room/burns",
    {
      method: "POST",
      body: JSON.stringify({
        title: input.title.trim(),
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        slotMinutes: input.slotMinutes,
        status: input.status,
        generateSlots: true,
      }),
    },
    "burns"
  );
  if (!res.ok) return res;
  return { ok: true, data: { burn: normalizeBurn(res.data.burn), slots: res.data.slots ?? [] } };
}

export async function updatePrayerBurnStatus(
  burnId: string,
  status: PrayerBurnStatus
): Promise<Wave4Result<{ burn: PrayerBurnDto }>> {
  const res = await requestJson<{ burn: PrayerBurnDto }>(
    `/api/prayer-room/burns/${encodeURIComponent(burnId)}`,
    { method: "PATCH", body: JSON.stringify({ status }) },
    "burns"
  );
  if (!res.ok) return res;
  return { ok: true, data: { burn: normalizeBurn(res.data.burn) } };
}

export async function claimOrReleaseBurnSlot(
  burnId: string,
  slotId: string,
  input: { role: BurnSlotRole; action: BurnSlotAction }
): Promise<Wave4Result<{ slot: PrayerBurnSlotDto }>> {
  return requestJson<{ slot: PrayerBurnSlotDto }>(
    `/api/prayer-room/burns/${encodeURIComponent(burnId)}/slots/${encodeURIComponent(slotId)}/claim`,
    {
      method: "POST",
      body: JSON.stringify({ role: input.role, action: input.action }),
    },
    "burns"
  );
}

/** Manager-only slot notes update. */
export async function updateBurnSlotNotes(
  burnId: string,
  slotId: string,
  notes: string | null
): Promise<Wave4Result<{ slot: PrayerBurnSlotDto }>> {
  return requestJson<{ slot: PrayerBurnSlotDto }>(
    `/api/prayer-room/burns/${encodeURIComponent(burnId)}/slots/${encodeURIComponent(slotId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ notes: notes?.trim() ? notes.trim() : null }),
    },
    "burns"
  );
}

// ---------------------------------------------------------------------------
// 4-Stage Musician Evaluations Funnel API
// ---------------------------------------------------------------------------

export async function fetchEvaluationFunnel(options?: {
  stage?: EvaluationFunnelStage;
  mine?: boolean;
}): Promise<Wave4Result<FunnelListResponse>> {
  const params = new URLSearchParams();
  if (options?.stage) params.set("stage", options.stage);
  if (options?.mine) params.set("mine", "true");
  const qs = params.toString();
  return requestJson<FunnelListResponse>(
    `/api/prayer-room/evaluations/funnel${qs ? `?${qs}` : ""}`,
    { method: "GET" },
    "funnel"
  );
}

export async function transitionEvaluationCandidate(
  candidateId: string,
  input: {
    stage: EvaluationFunnelStage;
    evaluatorId?: string;
    notes?: string;
    metAt?: string;
  }
): Promise<Wave4Result<{ candidate: FunnelCandidateDto }>> {
  return requestJson<{ candidate: FunnelCandidateDto }>(
    `/api/prayer-room/evaluations/funnel/${encodeURIComponent(candidateId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
    "funnel"
  );
}

// ---------------------------------------------------------------------------
// Read-Only PCO Schedule API
// ---------------------------------------------------------------------------

export async function fetchPcoSchedule(options?: {
  service?: "all" | PcoServiceKey;
  limit?: number;
  includeTeam?: boolean;
  includeItems?: boolean;
}): Promise<Wave4Result<PcoScheduleResponse>> {
  const params = new URLSearchParams();
  if (options?.service) params.set("service", options.service);
  if (options?.limit) params.set("limit", String(options.limit));
  if (options?.includeTeam === false) params.set("includeTeam", "false");
  if (options?.includeItems === false) params.set("includeItems", "false");
  const qs = params.toString();
  return requestJson<PcoScheduleResponse>(
    `/api/prayer-room/pco/schedule${qs ? `?${qs}` : ""}`,
    { method: "GET" },
    "pco"
  );
}

// ---------------------------------------------------------------------------
// Base Receipts API
// ---------------------------------------------------------------------------

export async function fetchDepartmentReceipts(
  slug: string,
  options?: { status?: DepartmentReceiptStatus; category?: string; mine?: boolean }
): Promise<Wave4Result<DepartmentReceiptsListResponse>> {
  const params = new URLSearchParams();
  if (options?.status) params.set("status", options.status);
  if (options?.category) params.set("category", options.category);
  if (options?.mine) params.set("mine", "true");
  const qs = params.toString();
  const res = await requestJson<
    Omit<DepartmentReceiptsListResponse, "receipts"> & { receipts?: Array<Record<string, unknown>> }
  >(
    `/api/departments/${encodeURIComponent(slug)}/receipts${qs ? `?${qs}` : ""}`,
    { method: "GET" },
    "receipts"
  );
  if (!res.ok) return res;
  return {
    ok: true,
    data: {
      department: res.data.department,
      canReview: Boolean(res.data.canReview),
      summary: normalizeReceiptSummary(res.data.summary, (res.data.receipts ?? []).map(normalizeReceiptDto)),
      receipts: (res.data.receipts ?? []).map(normalizeReceiptDto),
    },
  };
}

export async function submitDepartmentReceipt(
  slug: string,
  input: {
    amountCents: number;
    merchant: string;
    receiptDate: string;
    storagePath: string;
    category: string;
  }
): Promise<Wave4Result<{ receipt: DepartmentReceiptDto }>> {
  const res = await requestJson<{ receipt: Record<string, unknown> }>(
    `/api/departments/${encodeURIComponent(slug)}/receipts`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    "receipts"
  );
  if (!res.ok) return res;
  return { ok: true, data: { receipt: normalizeReceiptDto(res.data.receipt) } };
}

export async function decideDepartmentReceipt(
  slug: string,
  receiptId: string,
  input: { decision: "approve" | "reject"; note?: string; syncToXero?: boolean }
): Promise<Wave4Result<ReceiptDecisionResponse>> {
  const res = await requestJson<Omit<ReceiptDecisionResponse, "receipt"> & { receipt: Record<string, unknown> }>(
    `/api/departments/${encodeURIComponent(slug)}/receipts/${encodeURIComponent(receiptId)}/decision`,
    {
      method: "PATCH",
      body: JSON.stringify({
        decision: input.decision,
        note: input.note?.trim() || undefined,
        syncToXero: input.syncToXero,
      }),
    },
    "receipts"
  );
  if (!res.ok) return res;
  return {
    ok: true,
    data: {
      ...res.data,
      receipt: normalizeReceiptDto(res.data.receipt),
    },
  };
}
