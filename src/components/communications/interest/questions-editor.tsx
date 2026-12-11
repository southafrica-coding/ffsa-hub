"use client";

import { useId } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import {
  INTEREST_LIMITS,
  QUESTION_TYPES,
  QUESTION_TYPE_LABELS,
  type InterestQuestion,
  type QuestionType,
} from "@/lib/interest/types";
import { hasOptions, moveQuestion, newQuestion, nextOptionValue } from "@/lib/interest/validation";
import { ActionButton, FieldError, FieldLabel } from "./ui";

/**
 * Extra questions: add, edit, reorder (up/down, no drag) and remove. The list
 * here, in this order, is exactly what the public form shows. A question's id
 * is set when it is added and never changes (answers are keyed by it).
 */
export function QuestionsEditor({
  questions,
  onChange,
  errors,
  allError,
  disabled,
  answeredIds,
}: {
  questions: InterestQuestion[];
  onChange: (next: InterestQuestion[]) => void;
  errors?: Record<string, string>;
  allError?: string;
  disabled?: boolean;
  /** Ids saved on the page already. Removing one of those asks first. */
  answeredIds?: Set<string>;
}) {
  const full = questions.length >= INTEREST_LIMITS.questionsMax;

  function patch(i: number, p: Partial<InterestQuestion>) {
    onChange(questions.map((q, j) => (j === i ? { ...q, ...p } : q)));
  }

  function setType(i: number, type: QuestionType) {
    const q = questions[i];
    const next: InterestQuestion = { ...q, type };
    if (hasOptions(type)) {
      const opts = [...(q.options ?? [])];
      while (opts.length < 2) opts.push({ value: nextOptionValue(opts.map((o) => o.value)), label: "" });
      next.options = opts;
    } else {
      delete next.options;
    }
    onChange(questions.map((x, j) => (j === i ? next : x)));
  }

  function remove(i: number) {
    const q = questions[i];
    if (answeredIds?.has(q.id) && !window.confirm("This question is already on the live form. Remove it? Answers people gave stay in the sign-ups list.")) return;
    onChange(questions.filter((_, j) => j !== i));
  }

  return (
    <div className="space-y-3">
      {questions.length === 0 && (
        <p className="border border-dashed border-rule-strong bg-bone px-4 py-4 text-[13px] leading-snug text-[color:var(--text-secondary)]">
          No extra questions yet. Add one if you need to know more, like which city someone will come from.
        </p>
      )}
      {questions.map((q, i) => (
        <QuestionCard
          key={q.id}
          index={i}
          count={questions.length}
          q={q}
          error={errors?.[q.id]}
          disabled={disabled}
          onPatch={(p) => patch(i, p)}
          onType={(t) => setType(i, t)}
          onMove={(dir) => onChange(moveQuestion(questions, i, dir))}
          onRemove={() => remove(i)}
        />
      ))}
      <FieldError>{allError}</FieldError>
      <ActionButton tone="outline" className="w-full" onClick={() => onChange([...questions, newQuestion(questions.map((q) => q.id))])} disabled={disabled || full}>
        <Plus className="h-3.5 w-3.5" aria-hidden />
        {full ? `Up to ${INTEREST_LIMITS.questionsMax} questions` : questions.length ? "Add another question" : "Add a question"}
      </ActionButton>
    </div>
  );
}

function QuestionCard({
  index,
  count,
  q,
  error,
  disabled,
  onPatch,
  onType,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  q: InterestQuestion;
  error?: string;
  disabled?: boolean;
  onPatch: (p: Partial<InterestQuestion>) => void;
  onType: (t: QuestionType) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const uid = useId();
  const n = index + 1;
  const options = q.options ?? [];
  return (
    <div data-question-card="" className={cn("border bg-white", error ? "border-destructive" : "border-rule-strong")}>
      <div className="flex items-center justify-between gap-2 border-b border-rule bg-bone pl-3">
        <span className="mono-label !text-ink">Question {n}</span>
        <div className="flex">
          <IconBtn label={`Move question ${n} up`} onClick={() => onMove(-1)} disabled={disabled || index === 0}><ArrowUp className="h-4 w-4" /></IconBtn>
          <IconBtn label={`Move question ${n} down`} onClick={() => onMove(1)} disabled={disabled || index === count - 1}><ArrowDown className="h-4 w-4" /></IconBtn>
          <IconBtn label={`Remove question ${n}`} onClick={onRemove} disabled={disabled} danger><Trash2 className="h-4 w-4" /></IconBtn>
        </div>
      </div>
      <div className="space-y-3 p-3">
        <div>
          <FieldLabel htmlFor={`${uid}-label`}>Question</FieldLabel>
          <input id={`${uid}-label`} value={q.label} onChange={(e) => onPatch({ label: e.target.value })} placeholder="e.g. Which city will you come from?"
            maxLength={INTEREST_LIMITS.questionLabelMax} disabled={disabled} aria-invalid={error ? true : undefined} aria-describedby={error ? `${uid}-err` : undefined} className="min-h-11 w-full" />
        </div>
        <div>
          <FieldLabel htmlFor={`${uid}-type`}>Answer type</FieldLabel>
          <select id={`${uid}-type`} value={q.type} onChange={(e) => onType(e.target.value as QuestionType)} disabled={disabled} className="min-h-11 w-full">
            {QUESTION_TYPES.map((t) => (
              <option key={t} value={t}>{QUESTION_TYPE_LABELS[t]}</option>
            ))}
          </select>
        </div>
        {hasOptions(q.type) && (
          <div>
            <span className="mono-label mb-1.5 block">Options</span>
            <div className="space-y-2">
              {options.map((o, oi) => (
                <div key={o.value || oi} className="flex gap-2">
                  <input aria-label={`Option ${oi + 1}`} value={o.label} placeholder={`Option ${oi + 1}`} maxLength={INTEREST_LIMITS.optionLabelMax} disabled={disabled}
                    onChange={(e) => onPatch({ options: options.map((x, j) => (j === oi ? { ...x, label: e.target.value } : x)) })} className="min-h-11 min-w-0 flex-1" />
                  <IconBtn label={`Remove option ${oi + 1}`} onClick={() => onPatch({ options: options.filter((_, j) => j !== oi) })} disabled={disabled || options.length <= 2} bordered>
                    <X className="h-4 w-4" />
                  </IconBtn>
                </div>
              ))}
              <ActionButton tone="quiet" onClick={() => onPatch({ options: [...options, { value: nextOptionValue(options.map((x) => x.value)), label: "" }] })} disabled={disabled || options.length >= INTEREST_LIMITS.optionsMax}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add option
              </ActionButton>
            </div>
          </div>
        )}
        <div>
          <FieldLabel htmlFor={`${uid}-help`} optional>Help text</FieldLabel>
          <input id={`${uid}-help`} value={q.help ?? ""} onChange={(e) => onPatch({ help: e.target.value })} placeholder="Shown under the question" maxLength={INTEREST_LIMITS.helpMax} disabled={disabled} className="min-h-11 w-full" />
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 normal-case tracking-normal">
          <input type="checkbox" checked={q.required} onChange={(e) => onPatch({ required: e.target.checked })} disabled={disabled} className="h-5 w-5 accent-[#0A0A0A]" />
          <span className="text-[13.5px] text-ink">Required</span>
        </label>
        <FieldError id={`${uid}-err`}>{error}</FieldError>
      </div>
    </div>
  );
}

export function IconBtn({ label, onClick, disabled, danger, bordered, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; bordered?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className={cn("inline-flex h-11 w-11 shrink-0 items-center justify-center text-ink disabled:opacity-30", bordered && "border border-rule-strong bg-white", danger ? "hover:text-destructive" : "hover:bg-white")}>
      {children}
    </button>
  );
}
