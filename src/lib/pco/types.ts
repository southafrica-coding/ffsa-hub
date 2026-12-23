export type PcoServiceKey = "prayer_room" | "ministry_nights";
export type PcoScheduleStatus = "ok" | "not_configured" | "unavailable";

export interface PcoServiceTypeSummary { key: PcoServiceKey; id: string; name: string }

export interface PcoTeamAssignment {
  id: string;
  teamName: string;
  positionName: string;
  personName: string;
  status: "confirmed" | "unconfirmed" | "declined" | "unknown";
}

export interface PcoPlanItem {
  id: string;
  title: string;
  itemType: "song" | "header" | "media" | "item";
  lengthSeconds: number | null;
  keyName: string | null;
  servicePosition: "pre" | "during" | "post";
  description: string | null;
}

export interface PcoSchedulePlan {
  id: string;
  serviceKey: PcoServiceKey;
  serviceTypeId: string;
  serviceTypeName: string;
  title: string | null;
  seriesTitle: string | null;
  dates: string;
  sortDate: string | null;
  updatedAt: string | null;
  assignments: PcoTeamAssignment[];
  items: PcoPlanItem[];
}

export interface PcoScheduleResponse {
  status: PcoScheduleStatus;
  serviceTypes: PcoServiceTypeSummary[];
  plans: PcoSchedulePlan[];
  fetchedAt: string;
  error?: string;
}

export interface PcoJsonApiResource {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: { id?: string; type?: string } | Array<{ id?: string; type?: string }> | null }>;
}

export interface PcoJsonApiListResponse {
  data?: PcoJsonApiResource[];
  included?: PcoJsonApiResource[];
  links?: { next?: string };
}
