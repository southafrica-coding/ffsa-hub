// Apply a confirmed login-email change: auth.users, public.users, and the
// linked contact's primary contact_emails row when that is safe.
// Used by POST /api/account/confirm-email. Never steals an address that
// already belongs to another contact.

export type EmailChangeAdmin = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
  auth: {
    admin: {
      updateUserById: (
        id: string,
        attrs: { email: string; email_confirm: boolean }
      ) => Promise<{ error: { message?: string } | null }>;
    };
  };
};

export type ContactSyncStatus =
  | "none"
  | "updated_primary"
  | "promoted_existing"
  | "already_primary"
  | "added_primary"
  | "skipped_other_contact"
  | "skipped_primary_differs"
  | "error";

export type ApplyEmailChangeResult =
  | { ok: true; email: string; contactSync: ContactSyncStatus }
  | { ok: false; status: 400 | 409 | 500; error: string };

export function normalizeLoginEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidLoginEmail(raw: string): boolean {
  const email = normalizeLoginEmail(raw);
  const at = email.indexOf("@");
  return at > 0 && at < email.length - 1 && !email.includes(" ");
}

function emailKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * Look up an Auth user by email through GoTrue's admin API (email query).
 * Exact match only: if the filter is ignored and a page of users comes back,
 * we still only accept a row whose email equals the address.
 */
export async function findAuthUserIdByEmail(
  email: string,
  deps?: { fetch?: typeof fetch; url?: string; key?: string }
): Promise<string | null> {
  const needle = normalizeLoginEmail(email);
  if (!isValidLoginEmail(needle)) return null;
  const url = (deps?.url ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  const key = deps?.key ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!url || !key) {
    throw new Error("Missing Supabase admin environment variables");
  }
  const fetchFn = deps?.fetch ?? fetch;
  const res = await fetchFn(
    `${url}/auth/v1/admin/users?email=${encodeURIComponent(needle)}`,
    {
      headers: { Authorization: `Bearer ${key}`, apikey: key },
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw new Error("Couldn't check whether that email is already in use.");
  }
  const json = (await res.json()) as { users?: Array<{ id?: string; email?: string | null }> };
  const match = (json.users ?? []).find((u) => emailKey(u.email) === needle && u.id);
  return match?.id ?? null;
}

export async function emailTakenByAnother(
  admin: EmailChangeAdmin,
  email: string,
  exceptUserId: string,
  deps?: { findAuthId?: (email: string) => Promise<string | null> }
): Promise<boolean> {
  const needle = normalizeLoginEmail(email);
  const { data: taken } = await admin
    .from("users")
    .select("id")
    .ilike("email", needle)
    .neq("id", exceptUserId)
    .maybeSingle();
  if (taken?.id) return true;
  const findAuth = deps?.findAuthId ?? findAuthUserIdByEmail;
  const authId = await findAuth(needle);
  return !!authId && authId !== exceptUserId;
}

export type EmailChangeEvent = {
  action: string;
  to: string | null;
  created_at: string;
};

export async function latestEmailChangeEvent(
  admin: EmailChangeAdmin,
  userId: string
): Promise<EmailChangeEvent | null> {
  const { data } = await admin
    .from("audit_logs")
    .select("action, changes, created_at")
    .eq("resource_type", "users")
    .eq("resource_id", userId)
    .in("action", ["email_change_requested", "email_changed", "email_change_cancelled"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const to =
    data.changes && typeof data.changes === "object" && typeof data.changes.to === "string"
      ? normalizeLoginEmail(data.changes.to)
      : null;
  return { action: String(data.action), to, created_at: String(data.created_at ?? "") };
}

export async function getPendingEmailChange(
  admin: EmailChangeAdmin,
  userId: string
): Promise<string | null> {
  const ev = await latestEmailChangeEvent(admin, userId);
  if (ev?.action === "email_change_requested" && ev.to) return ev.to;
  return null;
}

export async function applyConfirmedEmailChange(
  admin: EmailChangeAdmin,
  args: {
    userId: string;
    newEmail: string;
    findAuthId?: (email: string) => Promise<string | null>;
  }
): Promise<ApplyEmailChangeResult> {
  const newEmail = normalizeLoginEmail(args.newEmail);
  if (!isValidLoginEmail(newEmail)) {
    return { ok: false, status: 400, error: "Enter a valid email address." };
  }

  const latest = await latestEmailChangeEvent(admin, args.userId);
  if (latest?.action === "email_change_cancelled") {
    return {
      ok: false,
      status: 400,
      error: "This email change was cancelled. Request a new confirmation link.",
    };
  }

  const { data: current } = await admin
    .from("users")
    .select("id, email, contact_id")
    .eq("id", args.userId)
    .maybeSingle();
  if (!current?.id) {
    return { ok: false, status: 400, error: "Couldn't update your email. Please try again." };
  }
  const oldEmail = emailKey(current.email);

  if (oldEmail === newEmail) {
    return { ok: true, email: newEmail, contactSync: "none" };
  }

  const taken = await emailTakenByAnother(admin, newEmail, args.userId, {
    findAuthId: args.findAuthId,
  });
  if (taken) {
    return { ok: false, status: 409, error: "That email is now in use by another account." };
  }

  const { error: authErr } = await admin.auth.admin.updateUserById(args.userId, {
    email: newEmail,
    email_confirm: true,
  });
  if (authErr) {
    return {
      ok: false,
      status: 409,
      error: "Couldn't update your email. It may already be in use.",
    };
  }

  const { error: userErr } = await admin
    .from("users")
    .update({ email: newEmail })
    .eq("id", args.userId);
  if (userErr) {
    return { ok: false, status: 500, error: "Couldn't update your email. Please try again." };
  }

  const contactSync = await syncLinkedContactEmail(admin, {
    contactId: current.contact_id ?? null,
    oldEmail,
    newEmail,
  });

  await admin.from("audit_logs").insert({
    user_id: args.userId,
    action: "email_changed",
    resource_type: "users",
    resource_id: args.userId,
    changes: { from: oldEmail || null, to: newEmail, contact_sync: contactSync },
  });

  return { ok: true, email: newEmail, contactSync };
}

async function syncLinkedContactEmail(
  admin: EmailChangeAdmin,
  args: { contactId: string | null; oldEmail: string; newEmail: string }
): Promise<ContactSyncStatus> {
  const contactId = args.contactId;
  if (!contactId) return "none";

  try {
    const { data: holders } = await admin
      .from("contact_emails")
      .select("id, contact_id, email, email_normalized, is_primary")
      .eq("email_normalized", args.newEmail);

    const rowsOnOthers = ((holders ?? []) as Array<{ contact_id: string }>).filter(
      (r) => r.contact_id !== contactId
    );
    if (rowsOnOthers.length > 0) return "skipped_other_contact";

    const { data: own } = await admin
      .from("contact_emails")
      .select("id, contact_id, email, email_normalized, is_primary")
      .eq("contact_id", contactId);

    const list = (own ?? []) as Array<{
      id: string;
      email: string;
      email_normalized?: string | null;
      is_primary: boolean;
    }>;
    const keyOf = (r: (typeof list)[number]) => emailKey(r.email_normalized || r.email);
    const existingNew = list.find((r) => keyOf(r) === args.newEmail);
    const primary = list.find((r) => r.is_primary) ?? null;

    if (existingNew) {
      if (existingNew.is_primary) return "already_primary";
      await admin
        .from("contact_emails")
        .update({ is_primary: false })
        .eq("contact_id", contactId)
        .eq("is_primary", true);
      await admin
        .from("contact_emails")
        .update({ is_primary: true, updated_at: new Date().toISOString() })
        .eq("id", existingNew.id);
      return "promoted_existing";
    }

    if (primary && keyOf(primary) === args.oldEmail) {
      await admin
        .from("contact_emails")
        .update({ email: args.newEmail, updated_at: new Date().toISOString() })
        .eq("id", primary.id);
      return "updated_primary";
    }

    if (list.length === 0) {
      await admin.from("contact_emails").insert({
        contact_id: contactId,
        email: args.newEmail,
        label: "primary",
        is_primary: true,
        source: "email_change",
      });
      return "added_primary";
    }

    return "skipped_primary_differs";
  } catch {
    return "error";
  }
}
