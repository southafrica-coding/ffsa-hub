import {
  ALLOWED_ATTACHMENT_BUCKETS,
  ATTACHMENT_KINDS,
  LESSON_CONTENT_TYPES,
  VIDEO_PROVIDERS,
  type AllowedAttachmentBucket,
  type AttachmentKind,
  type CourseModuleDto,
  type LessonAttachmentDto,
  type LessonContentType,
  type LessonProgressStatus,
  type ModuleLessonDto,
  type VideoProvider,
  type WaveBResult,
} from "./types";
import { chunk, extractPgError, fetchAllPages, isMissingLmsObject, isUuid } from "./auth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

const TITLE_MAX = 200;
const BODY_MAX = 100_000;
const URL_MAX = 2_000;
const CAPTION_MAX = 2_000;

const VIDEO_HOST_CHECKS: Record<VideoProvider, (host: string) => boolean> = {
  youtube: (h) =>
    h === "youtu.be" ||
    h === "youtube.com" ||
    h.endsWith(".youtube.com") ||
    h === "youtube-nocookie.com" ||
    h.endsWith(".youtube-nocookie.com"),
  vimeo: (h) => h === "vimeo.com" || h.endsWith(".vimeo.com"),
  loom: (h) => h === "loom.com" || h.endsWith(".loom.com"),
  cloudflare_stream: (h) =>
    h === "cloudflarestream.com" ||
    h.endsWith(".cloudflarestream.com") ||
    h === "videodelivery.net" ||
    h.endsWith(".videodelivery.net"),
  custom: (h) => h.length > 0 && h.includes("."),
};

type DbModuleRow = {
  id: string;
  course_id: string;
  title: string;
  sort_order: number;
  published: boolean;
  created_at: string;
  updated_at: string;
};

type DbLessonRow = {
  id: string;
  module_id: string;
  title: string;
  content_type: LessonContentType;
  body: string | null;
  link_url: string | null;
  sort_order: number;
  published: boolean;
  created_at: string;
  updated_at: string;
};

type DbAttachmentRow = {
  id: string;
  lesson_id: string;
  course_id: string;
  kind: AttachmentKind;
  title: string;
  sort_order: number;
  provider: VideoProvider | null;
  embed_url: string | null;
  duration_seconds: number | null;
  caption: string | null;
  storage_bucket: AllowedAttachmentBucket | null;
  storage_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_size_bytes: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type DbProgressRow = {
  lesson_id: string;
  status: LessonProgressStatus;
  progress_pct: number;
  last_position_seconds: number | null;
  completed_at: string | null;
};

function mapAttachment(row: DbAttachmentRow): LessonAttachmentDto {
  return {
    id: row.id,
    lessonId: row.lesson_id,
    courseId: row.course_id,
    kind: row.kind,
    title: row.title,
    sortOrder: row.sort_order,
    provider: row.provider,
    embedUrl: row.embed_url,
    durationSeconds: row.duration_seconds,
    caption: row.caption,
    storageBucket: row.storage_bucket,
    storagePath: row.storage_path,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSizeBytes: row.file_size_bytes,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLesson(
  row: DbLessonRow,
  attachments: LessonAttachmentDto[],
  progress?: DbProgressRow
): ModuleLessonDto {
  return {
    id: row.id,
    moduleId: row.module_id,
    title: row.title,
    contentType: row.content_type,
    body: row.body,
    linkUrl: row.link_url,
    sortOrder: row.sort_order,
    published: row.published,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    attachments,
    ...(progress
      ? {
          progress: {
            status: progress.status,
            progressPct: progress.progress_pct,
            lastPositionSeconds: progress.last_position_seconds,
            completedAt: progress.completed_at,
          },
        }
      : {}),
  };
}

function sortByOrder<T extends { sort_order: number; created_at: string; id: string }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id)
  );
}

function validateTitle(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "title is required" };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "title cannot be blank" };
  if (trimmed.length > TITLE_MAX) {
    return { ok: false, error: `title must be at most ${TITLE_MAX} characters` };
  }
  return { ok: true, value: trimmed };
}

function validateHttpUrl(raw: unknown, requireHttps: boolean): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "URL is required" };
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > URL_MAX) {
    return { ok: false, error: `URL must be between 1 and ${URL_MAX} characters` };
  }
  if (/[\s"'<>\\\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: "URL contains disallowed characters" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "URL is not valid" };
  }
  if (requireHttps) {
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "embedUrl must use https://" };
    }
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "linkUrl must use http:// or https://" };
  }
  return { ok: true, value: trimmed };
}

export function validateAttachmentPayload(
  body: Record<string, unknown>
):
  | {
      ok: true;
      value: {
        kind: AttachmentKind;
        title: string;
        sort_order?: number;
        provider: VideoProvider | null;
        embed_url: string | null;
        duration_seconds: number | null;
        caption: string | null;
        storage_bucket: AllowedAttachmentBucket | null;
        storage_path: string | null;
        file_name: string | null;
        mime_type: string | null;
        file_size_bytes: number | null;
      };
    }
  | { ok: false; error: string } {
  const kind = body.kind;
  if (typeof kind !== "string" || !ATTACHMENT_KINDS.includes(kind as AttachmentKind)) {
    return { ok: false, error: "kind must be 'video_embed' or 'file'" };
  }
  const titleCheck = validateTitle(body.title);
  if (!titleCheck.ok) return titleCheck;

  let sortOrder: number | undefined;
  if (body.sortOrder !== undefined) {
    if (typeof body.sortOrder !== "number" || !Number.isInteger(body.sortOrder) || body.sortOrder < 0) {
      return { ok: false, error: "sortOrder must be a non-negative integer" };
    }
    sortOrder = body.sortOrder;
  }

  if (kind === "video_embed") {
    const provider = body.provider;
    if (typeof provider !== "string" || !VIDEO_PROVIDERS.includes(provider as VideoProvider)) {
      return { ok: false, error: `provider must be one of: ${VIDEO_PROVIDERS.join(", ")}` };
    }
    const urlCheck = validateHttpUrl(body.embedUrl, true);
    if (!urlCheck.ok) return urlCheck;
    const host = new URL(urlCheck.value).hostname.toLowerCase();
    if (!VIDEO_HOST_CHECKS[provider as VideoProvider](host)) {
      return { ok: false, error: `embedUrl host '${host}' does not match provider '${provider}'` };
    }
    let durationSeconds: number | null = null;
    if (body.durationSeconds !== undefined && body.durationSeconds !== null) {
      if (
        typeof body.durationSeconds !== "number" ||
        !Number.isInteger(body.durationSeconds) ||
        body.durationSeconds < 0
      ) {
        return { ok: false, error: "durationSeconds must be a non-negative integer" };
      }
      durationSeconds = body.durationSeconds;
    }
    let caption: string | null = null;
    if (body.caption !== undefined && body.caption !== null) {
      if (typeof body.caption !== "string" || body.caption.length > CAPTION_MAX) {
        return { ok: false, error: `caption must be a string up to ${CAPTION_MAX} characters` };
      }
      caption = body.caption.trim() || null;
    }
    return {
      ok: true,
      value: {
        kind: "video_embed",
        title: titleCheck.value,
        ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}),
        provider: provider as VideoProvider,
        embed_url: urlCheck.value,
        duration_seconds: durationSeconds,
        caption,
        storage_bucket: null,
        storage_path: null,
        file_name: null,
        mime_type: null,
        file_size_bytes: null,
      },
    };
  }

  // kind === "file"
  const bucket = body.storageBucket;
  if (
    typeof bucket !== "string" ||
    !ALLOWED_ATTACHMENT_BUCKETS.includes(bucket as AllowedAttachmentBucket)
  ) {
    return {
      ok: false,
      error: `storageBucket must be one of: ${ALLOWED_ATTACHMENT_BUCKETS.join(", ")}`,
    };
  }
  const storagePath = body.storagePath;
  if (
    typeof storagePath !== "string" ||
    !storagePath.trim() ||
    storagePath.startsWith("/") ||
    storagePath.includes("..") ||
    storagePath.includes("//") ||
    /[\s\\\x00-\x1f\x7f]/.test(storagePath)
  ) {
    return { ok: false, error: "storagePath must be a clean relative path" };
  }
  const fileName = body.fileName;
  if (typeof fileName !== "string" || !fileName.trim() || fileName.trim().length > 255) {
    return { ok: false, error: "fileName is required (1-255 chars)" };
  }
  const fileSizeBytes = body.fileSizeBytes;
  if (
    typeof fileSizeBytes !== "number" ||
    !Number.isInteger(fileSizeBytes) ||
    fileSizeBytes <= 0
  ) {
    return { ok: false, error: "fileSizeBytes must be a positive integer" };
  }
  let mimeType: string | null = null;
  if (body.mimeType !== undefined && body.mimeType !== null) {
    if (typeof body.mimeType !== "string" || body.mimeType.length > 120) {
      return { ok: false, error: "mimeType must be a string up to 120 chars" };
    }
    mimeType = body.mimeType.trim() || null;
  }

  return {
    ok: true,
    value: {
      kind: "file",
      title: titleCheck.value,
      ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}),
      provider: null,
      embed_url: null,
      duration_seconds: null,
      caption: null,
      storage_bucket: bucket as AllowedAttachmentBucket,
      storage_path: storagePath,
      file_name: fileName.trim(),
      mime_type: mimeType,
      file_size_bytes: fileSizeBytes,
    },
  };
}

/**
 * Lists all modules for a course, with nested lessons and attachments.
 * - Staff see drafts and published modules/lessons, all marked unlocked ("staff").
 * - Students see only published modules/lessons (when course is published),
 *   enriched with their lesson progress and sequential module unlock state.
 */
export async function listCourseModules(
  supabase: Client,
  courseId: string,
  options: { isStaff: boolean; enrollmentId: string | null }
): Promise<WaveBResult<{ courseId: string; modules: CourseModuleDto[] }>> {
  const modPage = await fetchAllPages<DbModuleRow>((from, to) => {
    let q = supabase
      .from("lms_modules")
      .select("id, course_id, title, sort_order, published, created_at, updated_at")
      .eq("course_id", courseId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (!options.isStaff) q = q.eq("published", true);
    return q.range(from, to);
  });
  if (modPage.error) return { status: "error", error: modPage.error };

  const modules = sortByOrder(modPage.data);
  const moduleIds = modules.map((m) => m.id);

  const lessonsByModule = new Map<string, DbLessonRow[]>();
  const allLessonIds: string[] = [];

  for (const part of chunk(moduleIds, 200)) {
    let q = supabase
      .from("lms_lessons")
      .select(
        "id, module_id, title, content_type, body, link_url, sort_order, published, created_at, updated_at"
      )
      .in("module_id", part)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (!options.isStaff) q = q.eq("published", true);
    const { data, error } = await q;
    if (error) return { status: "error", error: extractPgError(error) };
    for (const row of (data ?? []) as DbLessonRow[]) {
      const list = lessonsByModule.get(row.module_id) ?? [];
      list.push(row);
      lessonsByModule.set(row.module_id, list);
      allLessonIds.push(row.id);
    }
  }

  // Load 544 lesson attachments (graceful empty array if 544 not applied yet on read?
  // No — return 503 if 544 table missing when attachments are explicitly queried, or
  // gracefully omit if course has 0 lessons).
  const attachmentsByLesson = new Map<string, LessonAttachmentDto[]>();
  if (allLessonIds.length > 0) {
    for (const part of chunk(allLessonIds, 200)) {
      const { data, error } = await supabase
        .from("lms_lesson_attachments")
        .select(
          "id, lesson_id, course_id, kind, title, sort_order, provider, embed_url, duration_seconds, caption, storage_bucket, storage_path, file_name, mime_type, file_size_bytes, created_by, created_at, updated_at"
        )
        .in("lesson_id", part)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) {
        const pgErr = extractPgError(error);
        if (isMissingLmsObject(pgErr)) return { status: "error", error: pgErr };
        return { status: "error", error: pgErr };
      }
      for (const row of (data ?? []) as DbAttachmentRow[]) {
        const list = attachmentsByLesson.get(row.lesson_id) ?? [];
        list.push(mapAttachment(row));
        attachmentsByLesson.set(row.lesson_id, list);
      }
    }
  }

  // Load student progress for unlock/completion state
  const progressByLesson = new Map<string, DbProgressRow>();
  if (!options.isStaff && options.enrollmentId && allLessonIds.length > 0) {
    for (const part of chunk(allLessonIds, 200)) {
      const { data, error } = await supabase
        .from("lms_lesson_progress")
        .select("lesson_id, status, progress_pct, last_position_seconds, completed_at")
        .eq("enrollment_id", options.enrollmentId)
        .in("lesson_id", part);
      if (error) {
        const pgErr = extractPgError(error);
        return { status: "error", error: pgErr };
      }
      for (const row of (data ?? []) as DbProgressRow[]) {
        progressByLesson.set(row.lesson_id, row);
      }
    }
  }

  const dtos: CourseModuleDto[] = [];
  let prevModuleId: string | null = null;
  let prevModuleComplete = true;

  for (let i = 0; i < modules.length; i++) {
    const mod = modules[i];
    const modLessons = sortByOrder(lessonsByModule.get(mod.id) ?? []).map((lesson) =>
      mapLesson(
        lesson,
        attachmentsByLesson.get(lesson.id) ?? [],
        progressByLesson.get(lesson.id)
      )
    );

    const totalLessons = modLessons.length;
    const completedLessons = modLessons.filter((l) => l.progress?.status === "completed").length;
    const inProgressLessons = modLessons.filter((l) => l.progress?.status === "in_progress").length;
    const completionPct =
      totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 10000) / 100 : 100;

    let unlockState: CourseModuleDto["unlockState"];
    if (options.isStaff) {
      unlockState = {
        unlocked: true,
        reason: mod.published ? "staff" : "unpublished",
        prerequisiteModuleId: prevModuleId,
      };
    } else if (i === 0) {
      unlockState = {
        unlocked: true,
        reason: "first_module",
        prerequisiteModuleId: null,
      };
    } else if (prevModuleComplete) {
      unlockState = {
        unlocked: true,
        reason: "previous_completed",
        prerequisiteModuleId: prevModuleId,
      };
    } else {
      unlockState = {
        unlocked: false,
        reason: "previous_incomplete",
        prerequisiteModuleId: prevModuleId,
      };
    }

    dtos.push({
      id: mod.id,
      courseId: mod.course_id,
      title: mod.title,
      sortOrder: mod.sort_order,
      published: mod.published,
      createdAt: mod.created_at,
      updatedAt: mod.updated_at,
      lessons: modLessons,
      unlockState,
      ...(!options.isStaff
        ? {
            completion: {
              totalLessons,
              completedLessons,
              inProgressLessons,
              completionPct,
            },
          }
        : {}),
    });

    prevModuleId = mod.id;
    prevModuleComplete = totalLessons === 0 || completedLessons === totalLessons;
  }

  return { status: "ok", data: { courseId, modules: dtos } };
}

export async function createCourseModule(
  supabase: Client,
  courseId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<CourseModuleDto>> {
  const titleCheck = validateTitle(body.title);
  if (!titleCheck.ok) return { status: "bad_request", message: titleCheck.error };

  const published = body.published === true;
  let sortOrder: number;
  if (typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) && body.sortOrder >= 0) {
    sortOrder = body.sortOrder;
  } else {
    const { data: siblings, error: sibErr } = await supabase
      .from("lms_modules")
      .select("sort_order")
      .eq("course_id", courseId)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (sibErr) return { status: "error", error: extractPgError(sibErr) };
    const maxOrder = (siblings as Array<{ sort_order: number }> | null)?.[0]?.sort_order;
    sortOrder = typeof maxOrder === "number" ? maxOrder + 1 : 0;
  }

  const { data, error } = await supabase
    .from("lms_modules")
    .insert({
      course_id: courseId,
      title: titleCheck.value,
      sort_order: sortOrder,
      published,
    })
    .select("id, course_id, title, sort_order, published, created_at, updated_at")
    .single();
  if (error) return { status: "error", error: extractPgError(error) };

  const row = data as DbModuleRow;
  return {
    status: "ok",
    data: {
      id: row.id,
      courseId: row.course_id,
      title: row.title,
      sortOrder: row.sort_order,
      published: row.published,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lessons: [],
      unlockState: {
        unlocked: true,
        reason: row.published ? "staff" : "unpublished",
        prerequisiteModuleId: null,
      },
    },
  };
}

export async function updateCourseModule(
  supabase: Client,
  moduleId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<Omit<CourseModuleDto, "lessons" | "unlockState">>> {
  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) {
    const titleCheck = validateTitle(body.title);
    if (!titleCheck.ok) return { status: "bad_request", message: titleCheck.error };
    patch.title = titleCheck.value;
  }
  if (body.published !== undefined) {
    if (typeof body.published !== "boolean") {
      return { status: "bad_request", message: "published must be a boolean" };
    }
    patch.published = body.published;
  }
  if (body.sortOrder !== undefined) {
    if (typeof body.sortOrder !== "number" || !Number.isInteger(body.sortOrder) || body.sortOrder < 0) {
      return { status: "bad_request", message: "sortOrder must be a non-negative integer" };
    }
    patch.sort_order = body.sortOrder;
  }
  if (Object.keys(patch).length === 0) {
    return { status: "bad_request", message: "No updatable fields provided" };
  }

  const { data, error } = await supabase
    .from("lms_modules")
    .update(patch)
    .eq("id", moduleId)
    .select("id, course_id, title, sort_order, published, created_at, updated_at")
    .maybeSingle();
  if (error) return { status: "error", error: extractPgError(error) };
  if (!data) return { status: "not_found", message: "Module not found" };

  const row = data as DbModuleRow;
  return {
    status: "ok",
    data: {
      id: row.id,
      courseId: row.course_id,
      title: row.title,
      sortOrder: row.sort_order,
      published: row.published,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  };
}

export async function deleteCourseModule(
  supabase: Client,
  moduleId: string
): Promise<WaveBResult<{ deleted: true; id: string }>> {
  const { error } = await supabase.from("lms_modules").delete().eq("id", moduleId);
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: { deleted: true, id: moduleId } };
}

export async function reorderSiblings(
  supabase: Client,
  table: "lms_modules" | "lms_lessons" | "lms_lesson_attachments" | "lms_quiz_questions",
  parentColumn: "course_id" | "module_id" | "lesson_id" | "quiz_id",
  parentId: string,
  orderedIds: unknown
): Promise<WaveBResult<{ reordered: string[] }>> {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0 || !orderedIds.every(isUuid)) {
    return { status: "bad_request", message: "ids must be a non-empty array of UUIDs" };
  }
  const ids = orderedIds as string[];
  if (new Set(ids).size !== ids.length) {
    return { status: "bad_request", message: "ids must not contain duplicates" };
  }

  const { data: existing, error: fetchErr } = await supabase
    .from(table)
    .select("id")
    .eq(parentColumn, parentId);
  if (fetchErr) return { status: "error", error: extractPgError(fetchErr) };

  const currentIds = new Set(((existing ?? []) as Array<{ id: string }>).map((r) => r.id));
  if (currentIds.size !== ids.length || !ids.every((id) => currentIds.has(id))) {
    return {
      status: "bad_request",
      message: "ids must list every item in this parent container exactly once",
    };
  }

  for (let i = 0; i < ids.length; i++) {
    const { error } = await supabase
      .from(table)
      .update({ sort_order: i })
      .eq("id", ids[i])
      .eq(parentColumn, parentId);
    if (error) return { status: "error", error: extractPgError(error) };
  }

  return { status: "ok", data: { reordered: ids } };
}

export async function createModuleLesson(
  supabase: Client,
  moduleId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<ModuleLessonDto>> {
  const titleCheck = validateTitle(body.title);
  if (!titleCheck.ok) return { status: "bad_request", message: titleCheck.error };

  const contentType = body.contentType;
  if (
    typeof contentType !== "string" ||
    !LESSON_CONTENT_TYPES.includes(contentType as LessonContentType)
  ) {
    return { status: "bad_request", message: "contentType must be 'rich_text' or 'link'" };
  }

  let lessonBody: string | null = null;
  let linkUrl: string | null = null;
  if (contentType === "rich_text") {
    if (typeof body.body !== "string" || !body.body.trim() || body.body.length > BODY_MAX) {
      return {
        status: "bad_request",
        message: `body is required for rich_text lessons (max ${BODY_MAX} chars)`,
      };
    }
    lessonBody = body.body;
  } else {
    const urlCheck = validateHttpUrl(body.linkUrl, false);
    if (!urlCheck.ok) return { status: "bad_request", message: urlCheck.error };
    linkUrl = urlCheck.value;
  }

  const published = body.published === true;
  let sortOrder: number;
  if (typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) && body.sortOrder >= 0) {
    sortOrder = body.sortOrder;
  } else {
    const { data: siblings, error: sibErr } = await supabase
      .from("lms_lessons")
      .select("sort_order")
      .eq("module_id", moduleId)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (sibErr) return { status: "error", error: extractPgError(sibErr) };
    const maxOrder = (siblings as Array<{ sort_order: number }> | null)?.[0]?.sort_order;
    sortOrder = typeof maxOrder === "number" ? maxOrder + 1 : 0;
  }

  const { data, error } = await supabase
    .from("lms_lessons")
    .insert({
      module_id: moduleId,
      title: titleCheck.value,
      content_type: contentType,
      body: lessonBody,
      link_url: linkUrl,
      sort_order: sortOrder,
      published,
    })
    .select(
      "id, module_id, title, content_type, body, link_url, sort_order, published, created_at, updated_at"
    )
    .single();
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: mapLesson(data as DbLessonRow, []) };
}

export async function updateModuleLesson(
  supabase: Client,
  lessonId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<ModuleLessonDto>> {
  const { data: existing, error: fetchErr } = await supabase
    .from("lms_lessons")
    .select(
      "id, module_id, title, content_type, body, link_url, sort_order, published, created_at, updated_at"
    )
    .eq("id", lessonId)
    .maybeSingle();
  if (fetchErr) return { status: "error", error: extractPgError(fetchErr) };
  if (!existing) return { status: "not_found", message: "Lesson not found" };

  const current = existing as DbLessonRow;
  const patch: Record<string, unknown> = {};

  if (body.title !== undefined) {
    const titleCheck = validateTitle(body.title);
    if (!titleCheck.ok) return { status: "bad_request", message: titleCheck.error };
    patch.title = titleCheck.value;
  }

  const nextType = (body.contentType ?? current.content_type) as LessonContentType;
  if (!LESSON_CONTENT_TYPES.includes(nextType)) {
    return { status: "bad_request", message: "contentType must be 'rich_text' or 'link'" };
  }
  if (body.contentType !== undefined) patch.content_type = nextType;

  if (body.contentType !== undefined || body.body !== undefined || body.linkUrl !== undefined) {
    if (nextType === "rich_text") {
      const nextBody = body.body !== undefined ? body.body : current.body;
      if (typeof nextBody !== "string" || !nextBody.trim() || nextBody.length > BODY_MAX) {
        return { status: "bad_request", message: "rich_text lessons require non-empty body" };
      }
      patch.body = nextBody;
      patch.link_url = null;
    } else {
      const nextUrl = body.linkUrl !== undefined ? body.linkUrl : current.link_url;
      const urlCheck = validateHttpUrl(nextUrl, false);
      if (!urlCheck.ok) return { status: "bad_request", message: urlCheck.error };
      patch.link_url = urlCheck.value;
      patch.body = null;
    }
  }

  if (body.published !== undefined) {
    if (typeof body.published !== "boolean") {
      return { status: "bad_request", message: "published must be a boolean" };
    }
    patch.published = body.published;
  }
  if (body.sortOrder !== undefined) {
    if (typeof body.sortOrder !== "number" || !Number.isInteger(body.sortOrder) || body.sortOrder < 0) {
      return { status: "bad_request", message: "sortOrder must be a non-negative integer" };
    }
    patch.sort_order = body.sortOrder;
  }

  if (Object.keys(patch).length === 0) {
    return { status: "bad_request", message: "No updatable fields provided" };
  }

  const { data, error } = await supabase
    .from("lms_lessons")
    .update(patch)
    .eq("id", lessonId)
    .select(
      "id, module_id, title, content_type, body, link_url, sort_order, published, created_at, updated_at"
    )
    .single();
  if (error) return { status: "error", error: extractPgError(error) };

  const { data: attRows } = await supabase
    .from("lms_lesson_attachments")
    .select(
      "id, lesson_id, course_id, kind, title, sort_order, provider, embed_url, duration_seconds, caption, storage_bucket, storage_path, file_name, mime_type, file_size_bytes, created_by, created_at, updated_at"
    )
    .eq("lesson_id", lessonId)
    .order("sort_order", { ascending: true });

  return {
    status: "ok",
    data: mapLesson(
      data as DbLessonRow,
      ((attRows ?? []) as DbAttachmentRow[]).map(mapAttachment)
    ),
  };
}

export async function deleteModuleLesson(
  supabase: Client,
  lessonId: string
): Promise<WaveBResult<{ deleted: true; id: string }>> {
  const { error } = await supabase.from("lms_lessons").delete().eq("id", lessonId);
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: { deleted: true, id: lessonId } };
}

export async function listLessonAttachments(
  supabase: Client,
  lessonId: string
): Promise<WaveBResult<{ lessonId: string; attachments: LessonAttachmentDto[] }>> {
  const { data, error } = await supabase
    .from("lms_lesson_attachments")
    .select(
      "id, lesson_id, course_id, kind, title, sort_order, provider, embed_url, duration_seconds, caption, storage_bucket, storage_path, file_name, mime_type, file_size_bytes, created_by, created_at, updated_at"
    )
    .eq("lesson_id", lessonId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) return { status: "error", error: extractPgError(error) };
  return {
    status: "ok",
    data: {
      lessonId,
      attachments: ((data ?? []) as DbAttachmentRow[]).map(mapAttachment),
    },
  };
}

export async function createLessonAttachment(
  supabase: Client,
  lessonId: string,
  courseId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<LessonAttachmentDto>> {
  const valid = validateAttachmentPayload(body);
  if (!valid.ok) return { status: "bad_request", message: valid.error };

  let sortOrder = valid.value.sort_order;
  if (sortOrder === undefined) {
    const { data: siblings, error: sibErr } = await supabase
      .from("lms_lesson_attachments")
      .select("sort_order")
      .eq("lesson_id", lessonId)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (sibErr) return { status: "error", error: extractPgError(sibErr) };
    const maxOrder = (siblings as Array<{ sort_order: number }> | null)?.[0]?.sort_order;
    sortOrder = typeof maxOrder === "number" ? maxOrder + 1 : 0;
  }

  const { data, error } = await supabase
    .from("lms_lesson_attachments")
    .insert({
      lesson_id: lessonId,
      course_id: courseId,
      ...valid.value,
      sort_order: sortOrder,
    })
    .select(
      "id, lesson_id, course_id, kind, title, sort_order, provider, embed_url, duration_seconds, caption, storage_bucket, storage_path, file_name, mime_type, file_size_bytes, created_by, created_at, updated_at"
    )
    .single();
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: mapAttachment(data as DbAttachmentRow) };
}

export async function updateLessonAttachment(
  supabase: Client,
  lessonId: string,
  attachmentId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<LessonAttachmentDto>> {
  const { data: existing, error: fetchErr } = await supabase
    .from("lms_lesson_attachments")
    .select(
      "id, lesson_id, course_id, kind, title, sort_order, provider, embed_url, duration_seconds, caption, storage_bucket, storage_path, file_name, mime_type, file_size_bytes, created_by, created_at, updated_at"
    )
    .eq("id", attachmentId)
    .eq("lesson_id", lessonId)
    .maybeSingle();
  if (fetchErr) return { status: "error", error: extractPgError(fetchErr) };
  if (!existing) return { status: "not_found", message: "Attachment not found" };

  const current = existing as DbAttachmentRow;
  const merged: Record<string, unknown> = {
    kind: body.kind ?? current.kind,
    title: body.title ?? current.title,
    sortOrder: body.sortOrder ?? current.sort_order,
    provider: body.provider !== undefined ? body.provider : current.provider,
    embedUrl: body.embedUrl !== undefined ? body.embedUrl : current.embed_url,
    durationSeconds:
      body.durationSeconds !== undefined ? body.durationSeconds : current.duration_seconds,
    caption: body.caption !== undefined ? body.caption : current.caption,
    storageBucket:
      body.storageBucket !== undefined ? body.storageBucket : current.storage_bucket,
    storagePath: body.storagePath !== undefined ? body.storagePath : current.storage_path,
    fileName: body.fileName !== undefined ? body.fileName : current.file_name,
    mimeType: body.mimeType !== undefined ? body.mimeType : current.mime_type,
    fileSizeBytes:
      body.fileSizeBytes !== undefined ? body.fileSizeBytes : current.file_size_bytes,
  };

  const valid = validateAttachmentPayload(merged);
  if (!valid.ok) return { status: "bad_request", message: valid.error };

  const { data, error } = await supabase
    .from("lms_lesson_attachments")
    .update(valid.value)
    .eq("id", attachmentId)
    .eq("lesson_id", lessonId)
    .select(
      "id, lesson_id, course_id, kind, title, sort_order, provider, embed_url, duration_seconds, caption, storage_bucket, storage_path, file_name, mime_type, file_size_bytes, created_by, created_at, updated_at"
    )
    .single();
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: mapAttachment(data as DbAttachmentRow) };
}

export async function deleteLessonAttachment(
  supabase: Client,
  lessonId: string,
  attachmentId: string
): Promise<WaveBResult<{ deleted: true; id: string }>> {
  const { error } = await supabase
    .from("lms_lesson_attachments")
    .delete()
    .eq("id", attachmentId)
    .eq("lesson_id", lessonId);
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: { deleted: true, id: attachmentId } };
}
