// Column registry for the program student-roster CSV export. Shared by the
// export API route (which builds the CSV) and the Enrollments tab (which
// renders the column picker), so the two can never drift.

export type StudentExportColumnKey =
  | "first_name"
  | "last_name"
  | "preferred_name"
  | "email"
  | "phone"
  | "date_of_birth"
  | "gender"
  | "nationality"
  | "emergency_contact_name"
  | "emergency_contact_phone"
  | "emergency_contact_relationship"
  | "status"
  | "roster_status"
  | "enrolled_at"
  | "removed_at"
  | "assigned_staff"
  | "notes";

// Canonical CSV column order — also the default emitted when nothing is
// deselected, so an un-customized download is stable.
export const STUDENT_EXPORT_COLUMN_ORDER: StudentExportColumnKey[] = [
  "first_name",
  "last_name",
  "preferred_name",
  "email",
  "phone",
  "date_of_birth",
  "gender",
  "nationality",
  "emergency_contact_name",
  "emergency_contact_phone",
  "emergency_contact_relationship",
  "status",
  "roster_status",
  "enrolled_at",
  "removed_at",
  "assigned_staff",
  "notes",
];

export const STUDENT_EXPORT_COLUMN_LABELS: Record<
  StudentExportColumnKey,
  string
> = {
  first_name: "First Name",
  last_name: "Last Name",
  preferred_name: "Preferred Name",
  email: "Email",
  phone: "Phone",
  date_of_birth: "Date of Birth",
  gender: "Gender",
  nationality: "Nationality",
  emergency_contact_name: "Emergency Contact Name",
  emergency_contact_phone: "Emergency Contact Phone",
  emergency_contact_relationship: "Emergency Contact Relationship",
  status: "Status",
  roster_status: "Roster Status",
  enrolled_at: "Enrolled Date",
  removed_at: "Off-Roster Date",
  assigned_staff: "Assigned Staff",
  notes: "Notes",
};

// Grouping for the column-picker UI. (CSV order stays STUDENT_EXPORT_COLUMN_ORDER.)
export const STUDENT_EXPORT_COLUMN_GROUPS: {
  group: string;
  keys: StudentExportColumnKey[];
}[] = [
  {
    group: "Identity",
    keys: ["first_name", "last_name", "preferred_name", "email"],
  },
  { group: "Contact", keys: ["phone"] },
  { group: "Personal", keys: ["date_of_birth", "gender", "nationality"] },
  {
    group: "Emergency contact",
    keys: [
      "emergency_contact_name",
      "emergency_contact_phone",
      "emergency_contact_relationship",
    ],
  },
  {
    group: "Enrollment",
    keys: [
      "status",
      "roster_status",
      "enrolled_at",
      "removed_at",
      "assigned_staff",
      "notes",
    ],
  },
];

// Human-readable labels for enrollment status. Shared with the Enrollments tab
// so the CSV "Status" column and the on-screen badge read identically.
export const ENROLLMENT_STATUS_LABELS: Record<string, string> = {
  waiting_for_arrival: "Waiting for Arrival",
  arrived: "Arrived",
  dismissed: "Dismissed",
  decided_to_leave: "Decided to Leave",
  did_not_graduate: "Didn’t graduate",
  graduated: "Graduated",
};

// Why someone is off the roster, for the CSV's "Roster Status" column. A
// student is taken off either because their application was cancelled/rejected
// (the API does this automatically — see removeEnrollmentForApplicant) or
// because a staffer removed them by hand. Everyone still on the roster reads
// "On roster", so the column is never blank and the CSV always says which
// rows are live.
export const ROSTER_STATUS_LABELS = {
  on_roster: "On roster",
  cancelled: "Cancelled — application cancelled",
  rejected: "Cancelled — application rejected",
  removed: "Removed from roster",
} as const;

export type RosterStatusKey = keyof typeof ROSTER_STATUS_LABELS;

const KEY_SET = new Set<string>(STUDENT_EXPORT_COLUMN_ORDER);

export function isStudentExportColumnKey(
  s: string
): s is StudentExportColumnKey {
  return KEY_SET.has(s);
}

// Parse the ?columns= query param (comma-separated keys), returning the
// selected keys in canonical order. Null / empty / all-invalid → every column
// (so old links and "select everything" both yield the full CSV).
export function parseStudentExportColumns(
  param: string | null
): StudentExportColumnKey[] {
  if (!param) return [...STUDENT_EXPORT_COLUMN_ORDER];
  const requested = new Set(
    param
      .split(",")
      .map((s) => s.trim())
      .filter(isStudentExportColumnKey)
  );
  if (requested.size === 0) return [...STUDENT_EXPORT_COLUMN_ORDER];
  return STUDENT_EXPORT_COLUMN_ORDER.filter((k) => requested.has(k));
}
