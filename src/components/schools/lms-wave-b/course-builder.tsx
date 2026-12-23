"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  FileText,
  Film,
  Link2,
  Lock,
  Paperclip,
  Plus,
  Trash2,
} from "lucide-react";
import { Kpi, KpiStrip, StatusPill } from "@/components/ffsa";
import {
  CourseWaveBHeader,
  WaveBErrorNotice,
  WaveBLoadingSkeleton,
  WaveBUnavailableBanner,
} from "./wave-b-shell";
import {
  createCourseModuleApi,
  createLessonAttachmentApi,
  createModuleLessonApi,
  deleteCourseModuleApi,
  deleteLessonAttachmentApi,
  deleteModuleLessonApi,
  listCourseModulesApi,
  reorderCourseModulesApi,
  reorderLessonAttachmentsApi,
  reorderModuleLessonsApi,
  updateCourseModuleApi,
  updateModuleLessonApi,
  validateLessonLinkUrl,
  validateVideoEmbedUrl,
  type AllowedAttachmentBucket,
  type CourseModule,
  type LessonAttachment,
  type LessonContentType,
  type ModuleLesson,
} from "@/lib/schools/lms-wave-b-client";

const BUCKET_OPTIONS: Array<{ value: AllowedAttachmentBucket; label: string }> = [
  { value: "lms-materials", label: "Course materials (lms-materials)" },
  { value: "lms-lesson-files", label: "Lesson files (lms-lesson-files)" },
  { value: "lms-attachments", label: "General attachments (lms-attachments)" },
];

function swapIds(ids: string[], index: number, delta: -1 | 1): string[] | null {
  const target = index + delta;
  if (target < 0 || target >= ids.length) return null;
  const next = [...ids];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export function CourseBuilder({
  slug,
  courseId,
  courseTitle = "Course builder",
  initialModules,
}: {
  slug: string;
  courseId: string;
  courseTitle?: string;
  initialModules?: CourseModule[];
}) {
  const [modules, setModules] = useState<CourseModule[]>(initialModules ?? []);
  const [loading, setLoading] = useState(initialModules === undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Sequential unlock preference (mirrors backend's sequential module unlock behavior)
  const [sequentialUnlock, setSequentialUnlock] = useState(true);

  // New module form
  const [newModTitle, setNewModTitle] = useState("");
  const [newModPublished, setNewModPublished] = useState(false);

  // Inline module rename
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [editingModTitle, setEditingModTitle] = useState("");

  // Add lesson form per module
  const [addingLessonModId, setAddingLessonModId] = useState<string | null>(null);
  const [lessonTitle, setLessonTitle] = useState("");
  const [lessonType, setLessonType] = useState<LessonContentType>("rich_text");
  const [lessonBody, setLessonBody] = useState("");
  const [lessonLink, setLessonLink] = useState("");
  const [lessonPublished, setLessonPublished] = useState(false);

  // Edit lesson
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [editLessonTitle, setEditLessonTitle] = useState("");
  const [editLessonType, setEditLessonType] = useState<LessonContentType>("rich_text");
  const [editLessonBody, setEditLessonBody] = useState("");
  const [editLessonLink, setEditLessonLink] = useState("");

  // Attachments panel per lesson
  const [openAttachLessonId, setOpenAttachLessonId] = useState<string | null>(null);
  const [attachMode, setAttachMode] = useState<"video_embed" | "file">("video_embed");
  const [attachTitle, setAttachTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [videoCaption, setVideoCaption] = useState("");
  const [fileBucket, setFileBucket] = useState<AllowedAttachmentBucket>("lms-materials");
  const [filePath, setFilePath] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileSize, setFileSize] = useState("102400");
  const [fileMime, setFileMime] = useState("application/pdf");
  const [attachError, setAttachError] = useState<string | null>(null);

  const loadModules = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnavailable(false);
    const res = await listCourseModulesApi(courseId);
    if (!res.ok) {
      if (res.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(res.error.message);
      setLoading(false);
      return;
    }
    setModules(res.data.modules);
    setLoading(false);
  }, [courseId]);

  useEffect(() => {
    if (initialModules === undefined) {
      void loadModules();
    }
  }, [initialModules, loadModules]);

  const stats = useMemo(() => {
    const publishedModules = modules.filter((m) => m.published).length;
    const totalLessons = modules.reduce((sum, m) => sum + m.lessons.length, 0);
    const totalAttachments = modules.reduce(
      (sum, m) => sum + m.lessons.reduce((ls, l) => ls + l.attachments.length, 0),
      0
    );
    return { publishedModules, totalLessons, totalAttachments };
  }, [modules]);

  async function handleCreateModule(e: React.FormEvent) {
    e.preventDefault();
    const title = newModTitle.trim();
    if (!title) {
      setErrorMsg("Enter a module title before adding.");
      return;
    }
    setBusyId("create-module");
    setErrorMsg(null);
    setNotice(null);
    const res = await createCourseModuleApi(courseId, {
      title,
      published: newModPublished,
    });
    setBusyId(null);
    if (!res.ok) {
      if (res.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) => [...prev, res.data]);
    setNewModTitle("");
    setNewModPublished(false);
    setNotice(`Added module "${res.data.title}".`);
  }

  async function handleToggleModulePublished(mod: CourseModule) {
    setBusyId(mod.id);
    setErrorMsg(null);
    const res = await updateCourseModuleApi(mod.id, { published: !mod.published });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) =>
      prev.map((m) => (m.id === mod.id ? { ...m, published: res.data.published } : m))
    );
    setNotice(
      res.data.published
        ? `Published "${mod.title}" for enrolled students.`
        : `Moved "${mod.title}" back to draft.`
    );
  }

  async function handleSaveModuleTitle(mod: CourseModule) {
    const trimmed = editingModTitle.trim();
    if (!trimmed) {
      setErrorMsg("Module title cannot be blank.");
      return;
    }
    setBusyId(mod.id);
    setErrorMsg(null);
    const res = await updateCourseModuleApi(mod.id, { title: trimmed });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) => prev.map((m) => (m.id === mod.id ? { ...m, title: res.data.title } : m)));
    setEditingModId(null);
    setNotice(`Renamed module to "${res.data.title}".`);
  }

  async function handleDeleteModule(mod: CourseModule) {
    setBusyId(mod.id);
    setErrorMsg(null);
    const res = await deleteCourseModuleApi(mod.id);
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) => prev.filter((m) => m.id !== mod.id));
    setNotice(`Removed module "${mod.title}".`);
  }

  async function handleMoveModule(index: number, delta: -1 | 1) {
    const ids = swapIds(
      modules.map((m) => m.id),
      index,
      delta
    );
    if (!ids) return;
    setBusyId(modules[index].id);
    setErrorMsg(null);
    const res = await reorderCourseModulesApi(courseId, ids);
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    const byId = new Map(modules.map((m) => [m.id, m]));
    setModules(
      ids
        .map((id, i) => {
          const item = byId.get(id);
          return item ? { ...item, sortOrder: i } : null;
        })
        .filter((x): x is CourseModule => x !== null)
    );
    setNotice("Updated module order.");
  }

  async function handleCreateLesson(e: React.FormEvent, mod: CourseModule) {
    e.preventDefault();
    const title = lessonTitle.trim();
    if (!title) {
      setErrorMsg("Enter a lesson title.");
      return;
    }
    if (lessonType === "rich_text" && !lessonBody.trim()) {
      setErrorMsg("Enter lesson text or switch the lesson type to External link.");
      return;
    }
    if (lessonType === "link") {
      const check = validateLessonLinkUrl(lessonLink);
      if (!check.ok) {
        setErrorMsg(check.error);
        return;
      }
    }
    setBusyId(`add-lesson-${mod.id}`);
    setErrorMsg(null);
    const res = await createModuleLessonApi(mod.id, {
      title,
      contentType: lessonType,
      ...(lessonType === "rich_text" ? { body: lessonBody.trim() } : { linkUrl: lessonLink.trim() }),
      published: lessonPublished,
    });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) =>
      prev.map((m) => (m.id === mod.id ? { ...m, lessons: [...m.lessons, res.data] } : m))
    );
    setLessonTitle("");
    setLessonBody("");
    setLessonLink("");
    setLessonPublished(false);
    setAddingLessonModId(null);
    setNotice(`Added lesson "${res.data.title}".`);
  }

  function startEditLesson(lesson: ModuleLesson) {
    setEditingLessonId(lesson.id);
    setEditLessonTitle(lesson.title);
    setEditLessonType(lesson.contentType);
    setEditLessonBody(lesson.body ?? "");
    setEditLessonLink(lesson.linkUrl ?? "");
  }

  async function handleSaveLesson(modId: string, lesson: ModuleLesson) {
    const title = editLessonTitle.trim();
    if (!title) {
      setErrorMsg("Lesson title cannot be blank.");
      return;
    }
    if (editLessonType === "rich_text" && !editLessonBody.trim()) {
      setErrorMsg("Lesson body cannot be empty.");
      return;
    }
    if (editLessonType === "link") {
      const check = validateLessonLinkUrl(editLessonLink);
      if (!check.ok) {
        setErrorMsg(check.error);
        return;
      }
    }
    setBusyId(lesson.id);
    setErrorMsg(null);
    const res = await updateModuleLessonApi(lesson.id, {
      title,
      contentType: editLessonType,
      body: editLessonType === "rich_text" ? editLessonBody.trim() : null,
      linkUrl: editLessonType === "link" ? editLessonLink.trim() : null,
    });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) =>
      prev.map((m) =>
        m.id === modId
          ? {
              ...m,
              lessons: m.lessons.map((l) =>
                l.id === lesson.id ? { ...res.data, attachments: l.attachments } : l
              ),
            }
          : m
      )
    );
    setEditingLessonId(null);
    setNotice(`Saved changes to "${res.data.title}".`);
  }

  async function handleToggleLessonPublished(modId: string, lesson: ModuleLesson) {
    setBusyId(lesson.id);
    setErrorMsg(null);
    const res = await updateModuleLessonApi(lesson.id, { published: !lesson.published });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) =>
      prev.map((m) =>
        m.id === modId
          ? {
              ...m,
              lessons: m.lessons.map((l) =>
                l.id === lesson.id ? { ...l, published: res.data.published } : l
              ),
            }
          : m
      )
    );
  }

  async function handleDeleteLesson(modId: string, lesson: ModuleLesson) {
    setBusyId(lesson.id);
    setErrorMsg(null);
    const res = await deleteModuleLessonApi(lesson.id);
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) =>
      prev.map((m) =>
        m.id === modId ? { ...m, lessons: m.lessons.filter((l) => l.id !== lesson.id) } : m
      )
    );
    setNotice(`Removed lesson "${lesson.title}".`);
  }

  async function handleMoveLesson(mod: CourseModule, index: number, delta: -1 | 1) {
    const ids = swapIds(
      mod.lessons.map((l) => l.id),
      index,
      delta
    );
    if (!ids) return;
    setBusyId(mod.lessons[index].id);
    setErrorMsg(null);
    const res = await reorderModuleLessonsApi(mod.id, ids);
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    const byId = new Map(mod.lessons.map((l) => [l.id, l]));
    setModules((prev) =>
      prev.map((m) =>
        m.id === mod.id
          ? {
              ...m,
              lessons: ids
                .map((id, i) => {
                  const item = byId.get(id);
                  return item ? { ...item, sortOrder: i } : null;
                })
                .filter((x): x is ModuleLesson => x !== null),
            }
          : m
      )
    );
  }

  async function handleCreateAttachment(e: React.FormEvent, modId: string, lesson: ModuleLesson) {
    e.preventDefault();
    setAttachError(null);
    const title = attachTitle.trim();
    if (!title) {
      setAttachError("Enter a title for this attachment.");
      return;
    }

    if (attachMode === "video_embed") {
      const check = validateVideoEmbedUrl(videoUrl);
      if (!check.ok) {
        setAttachError(check.error);
        return;
      }
      setBusyId(`attach-${lesson.id}`);
      const res = await createLessonAttachmentApi(lesson.id, {
        kind: "video_embed",
        title,
        provider: check.provider,
        embedUrl: check.url,
        caption: videoCaption.trim() || null,
      });
      setBusyId(null);
      if (!res.ok) {
        setAttachError(res.error.message);
        return;
      }
      appendAttachment(modId, lesson.id, res.data);
      setAttachTitle("");
      setVideoUrl("");
      setVideoCaption("");
      setNotice(`Attached video "${res.data.title}".`);
      return;
    }

    // File attachment
    const cleanPath = filePath.trim();
    const cleanName = fileName.trim();
    const parsedSize = Number(fileSize);
    if (!cleanPath || cleanPath.startsWith("/") || cleanPath.includes("..")) {
      setAttachError("Enter a relative storage path (for example: week-1/handout.pdf).");
      return;
    }
    if (!cleanName) {
      setAttachError("Enter a file name (for example: handout.pdf).");
      return;
    }
    if (!Number.isInteger(parsedSize) || parsedSize <= 0) {
      setAttachError("File size must be a positive whole number of bytes.");
      return;
    }
    setBusyId(`attach-${lesson.id}`);
    const res = await createLessonAttachmentApi(lesson.id, {
      kind: "file",
      title,
      storageBucket: fileBucket,
      storagePath: cleanPath,
      fileName: cleanName,
      fileSizeBytes: parsedSize,
      mimeType: fileMime.trim() || null,
    });
    setBusyId(null);
    if (!res.ok) {
      setAttachError(res.error.message);
      return;
    }
    appendAttachment(modId, lesson.id, res.data);
    setAttachTitle("");
    setFilePath("");
    setFileName("");
    setNotice(`Attached file "${res.data.title}".`);
  }

  function appendAttachment(modId: string, lessonId: string, item: LessonAttachment) {
    setModules((prev) =>
      prev.map((m) =>
        m.id === modId
          ? {
              ...m,
              lessons: m.lessons.map((l) =>
                l.id === lessonId ? { ...l, attachments: [...l.attachments, item] } : l
              ),
            }
          : m
      )
    );
  }

  async function handleDeleteAttachment(modId: string, lessonId: string, attachmentId: string) {
    setBusyId(attachmentId);
    setAttachError(null);
    const res = await deleteLessonAttachmentApi(lessonId, attachmentId);
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setModules((prev) =>
      prev.map((m) =>
        m.id === modId
          ? {
              ...m,
              lessons: m.lessons.map((l) =>
                l.id === lessonId
                  ? { ...l, attachments: l.attachments.filter((a) => a.id !== attachmentId) }
                  : l
              ),
            }
          : m
      )
    );
  }

  async function handleMoveAttachment(
    modId: string,
    lesson: ModuleLesson,
    index: number,
    delta: -1 | 1
  ) {
    const ids = swapIds(
      lesson.attachments.map((a) => a.id),
      index,
      delta
    );
    if (!ids) return;
    setBusyId(lesson.attachments[index].id);
    const res = await reorderLessonAttachmentsApi(lesson.id, ids);
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    const byId = new Map(lesson.attachments.map((a) => [a.id, a]));
    setModules((prev) =>
      prev.map((m) =>
        m.id === modId
          ? {
              ...m,
              lessons: m.lessons.map((l) =>
                l.id === lesson.id
                  ? {
                      ...l,
                      attachments: ids
                        .map((id, i) => {
                          const item = byId.get(id);
                          return item ? { ...item, sortOrder: i } : null;
                        })
                        .filter((x): x is LessonAttachment => x !== null),
                    }
                  : l
              ),
            }
          : m
      )
    );
  }

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <CourseWaveBHeader
        slug={slug}
        courseId={courseId}
        active="builder"
        context="Training · Course builder"
        title={courseTitle}
      />

      {unavailable ? (
        <WaveBUnavailableBanner featureName="Course builder" onRetry={loadModules} />
      ) : loading ? (
        <WaveBLoadingSkeleton label="Loading course modules..." />
      ) : (
        <div className="pb-12">
          <KpiStrip>
            <Kpi label="Modules" value={String(modules.length)} />
            <Kpi label="Published" value={String(stats.publishedModules)} />
            <Kpi label="Lessons" value={String(stats.totalLessons)} />
            <Kpi label="Attachments" value={String(stats.totalAttachments)} />
          </KpiStrip>

          {errorMsg ? <WaveBErrorNotice message={errorMsg} onRetry={loadModules} /> : null}
          {notice ? (
            <div
              role="status"
              className="mx-5 mt-4 border border-ink bg-bone px-4 py-3 text-sm text-ink md:mx-8"
            >
              {notice}
            </div>
          ) : null}

          {/* Sequential unlock & Add module bar */}
          <section className="mx-5 mt-6 grid gap-4 lg:grid-cols-12 md:mx-8">
            <form
              onSubmit={handleCreateModule}
              className="border border-ink bg-white p-4 lg:col-span-7 md:p-5"
            >
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                Add a module
              </p>
              <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                Group lessons by week or topic. Draft modules stay hidden from students until you
                publish them.
              </p>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                <label className="sr-only" htmlFor="new-module-title">
                  Module title
                </label>
                <input
                  id="new-module-title"
                  type="text"
                  value={newModTitle}
                  onChange={(e) => setNewModTitle(e.target.value)}
                  placeholder="e.g. Week 1 · Foundations of Prayer"
                  className="min-h-11 w-full flex-1 border border-rule bg-bone px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busyId === "create-module"}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  Add module
                </button>
              </div>
              <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={newModPublished}
                  onChange={(e) => setNewModPublished(e.target.checked)}
                  className="sr-only peer"
                />
                  <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center border border-ink bg-white peer-checked:bg-ink peer-focus-visible:ring-2 peer-focus-visible:ring-ink" />
                <span>Publish immediately so enrolled students can see it</span>
              </label>
            </form>

            <div className="border border-rule bg-bone p-4 lg:col-span-5 md:p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                    Student pacing
                  </p>
                  <h2 className="mt-1 text-base font-bold text-ink">Sequential module unlock</h2>
                </div>
                <Lock className="h-4 w-4 shrink-0 text-[color:var(--text-secondary)]" aria-hidden />
              </div>
              <p className="mt-1.5 text-sm text-[color:var(--text-secondary)]">
                Students unlock each published module automatically after finishing every lesson in
                the module before it. Use the Move Up / Move Down buttons to set the order.
              </p>
              <button
                type="button"
                role="switch"
                aria-checked={sequentialUnlock}
                onClick={() => setSequentialUnlock((v) => !v)}
                className="mt-3 inline-flex min-h-11 w-full items-center justify-between border border-ink bg-white px-3.5 py-2 text-left text-xs font-semibold text-ink hover:bg-bone-2"
              >
                <span>Show sequential unlock order badges</span>
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em]">
                  {sequentialUnlock ? "On" : "Off"}
                </span>
              </button>
            </div>
          </section>

          {/* Modules list */}
          <section className="mx-5 mt-6 space-y-5 md:mx-8" aria-label="Course modules">
            {modules.length === 0 ? (
              <div className="border border-dashed border-rule bg-bone p-8 text-center">
                <BookOpen className="mx-auto h-6 w-6 text-[color:var(--text-secondary)]" aria-hidden />
                <h2 className="mt-3 text-base font-bold text-ink">No modules yet</h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-[color:var(--text-secondary)]">
                  Start by creating your first module above, then add lessons, readings, videos, or
                  handouts inside it.
                </p>
              </div>
            ) : (
              modules.map((mod, modIndex) => {
                const isEditingMod = editingModId === mod.id;
                return (
                  <article key={mod.id} className="border border-ink bg-white">
                    {/* Module Header */}
                    <div className="flex flex-col gap-3 border-b border-rule bg-bone p-4 md:flex-row md:items-center md:justify-between md:px-5">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {sequentialUnlock ? (
                            <span className="border border-rule bg-white px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink">
                              Step {modIndex + 1}
                            </span>
                          ) : null}
                          <StatusPill tone={mod.published ? "good" : "quiet"}>
                            {mod.published ? "Published" : "Draft"}
                          </StatusPill>
                          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                            {mod.lessons.length}{" "}
                            {mod.lessons.length === 1 ? "lesson" : "lessons"}
                          </span>
                        </div>

                        {isEditingMod ? (
                          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                            <input
                              type="text"
                              value={editingModTitle}
                              onChange={(e) => setEditingModTitle(e.target.value)}
                              aria-label="Edit module title"
                              className="min-h-11 flex-1 border border-ink bg-white px-3 py-2 text-sm text-ink"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => handleSaveModuleTitle(mod)}
                                className="inline-flex min-h-11 items-center border border-ink bg-ink px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingModId(null)}
                                className="inline-flex min-h-11 items-center border border-rule bg-white px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <h2 className="text-lg font-bold text-ink break-words">{mod.title}</h2>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleMoveModule(modIndex, -1)}
                          disabled={modIndex === 0 || busyId === mod.id}
                          aria-label={`Move ${mod.title} up`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink hover:border-ink disabled:opacity-40"
                        >
                          <ArrowUp className="h-4 w-4" aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveModule(modIndex, 1)}
                          disabled={modIndex === modules.length - 1 || busyId === mod.id}
                          aria-label={`Move ${mod.title} down`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink hover:border-ink disabled:opacity-40"
                        >
                          <ArrowDown className="h-4 w-4" aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleModulePublished(mod)}
                          disabled={busyId === mod.id}
                          className="inline-flex min-h-11 items-center border border-ink bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:bg-bone-2"
                        >
                          {mod.published ? "Unpublish" : "Publish"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingModId(mod.id);
                            setEditingModTitle(mod.title);
                          }}
                          className="inline-flex min-h-11 items-center border border-rule bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteModule(mod)}
                          disabled={busyId === mod.id}
                          aria-label={`Delete ${mod.title}`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-destructive hover:border-destructive"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    </div>

                    {/* Lessons list */}
                    <div className="divide-y divide-rule">
                      {mod.lessons.length === 0 ? (
                        <p className="px-5 py-4 text-sm text-[color:var(--text-secondary)]">
                          No lessons in this module yet.
                        </p>
                      ) : (
                        mod.lessons.map((lesson, lessonIndex) => {
                          const isEditingLesson = editingLessonId === lesson.id;
                          const isAttachOpen = openAttachLessonId === lesson.id;
                          return (
                            <div key={lesson.id} className="p-4 md:px-5">
                              {isEditingLesson ? (
                                <div className="space-y-3 border border-ink bg-bone p-3.5">
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <div>
                                      <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                                        Lesson title
                                      </label>
                                      <input
                                        type="text"
                                        value={editLessonTitle}
                                        onChange={(e) => setEditLessonTitle(e.target.value)}
                                        className="mt-1 min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                      />
                                    </div>
                                    <div>
                                      <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                                        Content type
                                      </label>
                                      <select
                                        value={editLessonType}
                                        onChange={(e) =>
                                          setEditLessonType(e.target.value as LessonContentType)
                                        }
                                        className="mt-1 min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                      >
                                        <option value="rich_text">Reading / written lesson</option>
                                        <option value="link">External link</option>
                                      </select>
                                    </div>
                                  </div>
                                  {editLessonType === "rich_text" ? (
                                    <textarea
                                      rows={4}
                                      value={editLessonBody}
                                      onChange={(e) => setEditLessonBody(e.target.value)}
                                      placeholder="Write the lesson reading or instructions..."
                                      className="w-full border border-rule bg-white p-3 text-sm text-ink"
                                    />
                                  ) : (
                                    <input
                                      type="url"
                                      value={editLessonLink}
                                      onChange={(e) => setEditLessonLink(e.target.value)}
                                      placeholder="https://example.org/resource"
                                      className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                    />
                                  )}
                                  <div className="flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      onClick={() => handleSaveLesson(mod.id, lesson)}
                                      className="inline-flex min-h-11 items-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                                    >
                                      Save lesson
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingLessonId(null)}
                                      className="inline-flex min-h-11 items-center border border-rule bg-white px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      {lesson.contentType === "link" ? (
                                        <Link2
                                          className="h-4 w-4 shrink-0 text-[color:var(--text-secondary)]"
                                          aria-hidden
                                        />
                                      ) : (
                                        <FileText
                                          className="h-4 w-4 shrink-0 text-[color:var(--text-secondary)]"
                                          aria-hidden
                                        />
                                      )}
                                      <span className="font-semibold text-ink break-words">
                                        {lesson.title}
                                      </span>
                                      <StatusPill tone={lesson.published ? "good" : "quiet"}>
                                        {lesson.published ? "Published" : "Draft"}
                                      </StatusPill>
                                      <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                                        {lesson.attachments.length}{" "}
                                        {lesson.attachments.length === 1
                                          ? "attachment"
                                          : "attachments"}
                                      </span>
                                    </div>
                                    {lesson.contentType === "link" && lesson.linkUrl ? (
                                      <p className="text-xs text-[color:var(--text-secondary)] break-all">
                                        {lesson.linkUrl}
                                      </p>
                                    ) : lesson.body ? (
                                      <p className="line-clamp-2 text-sm text-[color:var(--text-secondary)]">
                                        {lesson.body}
                                      </p>
                                    ) : null}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleMoveLesson(mod, lessonIndex, -1)}
                                      disabled={lessonIndex === 0 || busyId === lesson.id}
                                      aria-label={`Move ${lesson.title} up`}
                                      className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink hover:border-ink disabled:opacity-40"
                                    >
                                      <ArrowUp className="h-4 w-4" aria-hidden />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMoveLesson(mod, lessonIndex, 1)}
                                      disabled={
                                        lessonIndex === mod.lessons.length - 1 ||
                                        busyId === lesson.id
                                      }
                                      aria-label={`Move ${lesson.title} down`}
                                      className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink hover:border-ink disabled:opacity-40"
                                    >
                                      <ArrowDown className="h-4 w-4" aria-hidden />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setOpenAttachLessonId(isAttachOpen ? null : lesson.id)
                                      }
                                      className="inline-flex min-h-11 items-center gap-1.5 border border-rule bg-bone px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink"
                                    >
                                      <Paperclip className="h-3.5 w-3.5" aria-hidden />
                                      Attachments ({lesson.attachments.length})
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleLessonPublished(mod.id, lesson)}
                                      className="inline-flex min-h-11 items-center border border-rule bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink"
                                    >
                                      {lesson.published ? "Unpublish" : "Publish"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => startEditLesson(lesson)}
                                      className="inline-flex min-h-11 items-center border border-rule bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteLesson(mod.id, lesson)}
                                      aria-label={`Delete ${lesson.title}`}
                                      className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-destructive hover:border-destructive"
                                    >
                                      <Trash2 className="h-4 w-4" aria-hidden />
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Attachments Panel */}
                              {isAttachOpen ? (
                                <div className="mt-4 border border-rule bg-bone p-4">
                                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                                    Lesson attachments
                                  </p>
                                  {lesson.attachments.length === 0 ? (
                                    <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
                                      No video embeds or files attached yet.
                                    </p>
                                  ) : (
                                    <ul className="mt-2 divide-y divide-rule border border-rule bg-white">
                                      {lesson.attachments.map((att, attIdx) => (
                                        <li
                                          key={att.id}
                                          className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                                        >
                                          <div className="min-w-0">
                                            <div className="flex items-center gap-2">
                                              {att.kind === "video_embed" ? (
                                                <Film
                                                  className="h-4 w-4 shrink-0 text-[color:var(--text-secondary)]"
                                                  aria-hidden
                                                />
                                              ) : (
                                                <Paperclip
                                                  className="h-4 w-4 shrink-0 text-[color:var(--text-secondary)]"
                                                  aria-hidden
                                                />
                                              )}
                                              <span className="text-sm font-semibold text-ink break-words">
                                                {att.title}
                                              </span>
                                            </div>
                                            <p className="mt-0.5 text-xs text-[color:var(--text-secondary)] break-all">
                                              {att.kind === "video_embed"
                                                ? `${att.provider ?? "video"} · ${att.embedUrl ?? ""}`
                                                : `${att.storageBucket ?? ""} · ${att.fileName ?? att.storagePath ?? ""}`}
                                            </p>
                                          </div>
                                          <div className="flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleMoveAttachment(mod.id, lesson, attIdx, -1)
                                              }
                                              disabled={attIdx === 0}
                                              aria-label={`Move attachment ${att.title} up`}
                                              className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink disabled:opacity-40"
                                            >
                                              <ArrowUp className="h-4 w-4" aria-hidden />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleMoveAttachment(mod.id, lesson, attIdx, 1)
                                              }
                                              disabled={attIdx === lesson.attachments.length - 1}
                                              aria-label={`Move attachment ${att.title} down`}
                                              className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink disabled:opacity-40"
                                            >
                                              <ArrowDown className="h-4 w-4" aria-hidden />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleDeleteAttachment(mod.id, lesson.id, att.id)
                                              }
                                              aria-label={`Remove attachment ${att.title}`}
                                              className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-destructive"
                                            >
                                              <Trash2 className="h-4 w-4" aria-hidden />
                                            </button>
                                          </div>
                                        </li>
                                      ))}
                                    </ul>
                                  )}

                                  {/* Add attachment form */}
                                  <form
                                    onSubmit={(e) => handleCreateAttachment(e, mod.id, lesson)}
                                    className="mt-4 space-y-3 border-t border-rule pt-4"
                                  >
                                    <div className="flex flex-wrap gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setAttachMode("video_embed");
                                          setAttachError(null);
                                        }}
                                        className={
                                          attachMode === "video_embed"
                                            ? "inline-flex min-h-11 items-center border border-ink bg-ink px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-white"
                                            : "inline-flex min-h-11 items-center border border-rule bg-white px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink"
                                        }
                                      >
                                        Video embed (YouTube / Vimeo / Loom)
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setAttachMode("file");
                                          setAttachError(null);
                                        }}
                                        className={
                                          attachMode === "file"
                                            ? "inline-flex min-h-11 items-center border border-ink bg-ink px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-white"
                                            : "inline-flex min-h-11 items-center border border-rule bg-white px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink"
                                        }
                                      >
                                        Storage file attachment
                                      </button>
                                    </div>

                                    {attachError ? (
                                      <p role="alert" className="text-sm text-destructive">
                                        {attachError}
                                      </p>
                                    ) : null}

                                    <input
                                      type="text"
                                      value={attachTitle}
                                      onChange={(e) => setAttachTitle(e.target.value)}
                                      placeholder="Attachment title (e.g. Session 1 Teaching Video)"
                                      className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                    />

                                    {attachMode === "video_embed" ? (
                                      <div className="grid gap-3 sm:grid-cols-2">
                                        <input
                                          type="url"
                                          value={videoUrl}
                                          onChange={(e) => setVideoUrl(e.target.value)}
                                          placeholder="https://www.youtube.com/watch?v=..."
                                          className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                        />
                                        <input
                                          type="text"
                                          value={videoCaption}
                                          onChange={(e) => setVideoCaption(e.target.value)}
                                          placeholder="Optional short caption"
                                          className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                        />
                                      </div>
                                    ) : (
                                      <div className="grid gap-3 sm:grid-cols-2">
                                        <select
                                          value={fileBucket}
                                          onChange={(e) =>
                                            setFileBucket(
                                              e.target.value as AllowedAttachmentBucket
                                            )
                                          }
                                          className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                        >
                                          {BUCKET_OPTIONS.map((b) => (
                                            <option key={b.value} value={b.value}>
                                              {b.label}
                                            </option>
                                          ))}
                                        </select>
                                        <input
                                          type="text"
                                          value={filePath}
                                          onChange={(e) => setFilePath(e.target.value)}
                                          placeholder="Storage path (e.g. week-1/notes.pdf)"
                                          className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                        />
                                        <input
                                          type="text"
                                          value={fileName}
                                          onChange={(e) => setFileName(e.target.value)}
                                          placeholder="File name (e.g. notes.pdf)"
                                          className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                        />
                                        <div className="grid grid-cols-2 gap-2">
                                          <input
                                            type="number"
                                            min={1}
                                            value={fileSize}
                                            onChange={(e) => setFileSize(e.target.value)}
                                            placeholder="Bytes"
                                            className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                          />
                                          <input
                                            type="text"
                                            value={fileMime}
                                            onChange={(e) => setFileMime(e.target.value)}
                                            placeholder="MIME type"
                                            className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                                          />
                                        </div>
                                      </div>
                                    )}

                                    <button
                                      type="submit"
                                      disabled={busyId === `attach-${lesson.id}`}
                                      className="inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white disabled:opacity-50"
                                    >
                                      <Plus className="h-3.5 w-3.5" aria-hidden />
                                      Save attachment
                                    </button>
                                  </form>
                                </div>
                              ) : null}
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Add lesson footer */}
                    <div className="border-t border-rule bg-bone px-4 py-3 md:px-5">
                      {addingLessonModId === mod.id ? (
                        <form
                          onSubmit={(e) => handleCreateLesson(e, mod)}
                          className="space-y-3 bg-white p-4 border border-ink"
                        >
                          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                            New lesson in {mod.title}
                          </p>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <input
                              type="text"
                              value={lessonTitle}
                              onChange={(e) => setLessonTitle(e.target.value)}
                              placeholder="Lesson title"
                              className="min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                            />
                            <select
                              value={lessonType}
                              onChange={(e) => setLessonType(e.target.value as LessonContentType)}
                              className="min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                            >
                              <option value="rich_text">Reading / written lesson</option>
                              <option value="link">External link</option>
                            </select>
                          </div>
                          {lessonType === "rich_text" ? (
                            <textarea
                              rows={3}
                              value={lessonBody}
                              onChange={(e) => setLessonBody(e.target.value)}
                              placeholder="Write the lesson reading, reflection prompts, or notes..."
                              className="w-full border border-rule bg-bone p-3 text-sm text-ink"
                            />
                          ) : (
                            <input
                              type="url"
                              value={lessonLink}
                              onChange={(e) => setLessonLink(e.target.value)}
                              placeholder="https://example.org/reading"
                              className="min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                            />
                          )}
                          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                            <input
                              type="checkbox"
                              checked={lessonPublished}
                              onChange={(e) => setLessonPublished(e.target.checked)}
                              className="sr-only peer"
                            />
                  <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center border border-ink bg-white peer-checked:bg-ink peer-focus-visible:ring-2 peer-focus-visible:ring-ink" />
                            <span>Publish lesson immediately</span>
                          </label>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="submit"
                              disabled={busyId === `add-lesson-${mod.id}`}
                              className="inline-flex min-h-11 items-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                            >
                              Add lesson
                            </button>
                            <button
                              type="button"
                              onClick={() => setAddingLessonModId(null)}
                              className="inline-flex min-h-11 items-center border border-rule bg-white px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setAddingLessonModId(mod.id);
                            setLessonTitle("");
                            setLessonBody("");
                            setLessonLink("");
                            setLessonType("rich_text");
                          }}
                          className="inline-flex min-h-11 items-center gap-1.5 border border-ink bg-white px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden />
                          Add lesson
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </section>
        </div>
      )}
    </div>
  );
}
