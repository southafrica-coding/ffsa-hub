"use client";

import { useId } from "react";
import {
  DEFAULT_FIELD_LABELS,
  INTEREST_LIMITS,
  STANDARD_FIELD_KEYS,
  type InterestFormDefinition,
  type InterestWording,
  type StandardFieldKey,
} from "@/lib/interest/types";
import type { DefinitionErrors } from "@/lib/interest/validation";
import { FieldError, FieldHint, FieldLabel } from "./ui";

/** The four standard fields: label, shown, required (contract §2 rules). */
export function StandardFieldsEditor({
  fields,
  onChange,
  errors,
  disabled,
}: {
  fields: InterestFormDefinition["fields"];
  onChange: (next: InterestFormDefinition["fields"]) => void;
  errors?: DefinitionErrors;
  disabled?: boolean;
}) {
  function patch(k: StandardFieldKey, p: Partial<InterestFormDefinition["fields"][StandardFieldKey]>) {
    const f = { ...fields[k], ...p };
    if (!f.show) f.required = false;
    onChange({ ...fields, [k]: f });
  }
  return (
    <div className="space-y-2">
      {STANDARD_FIELD_KEYS.map((k) => (
        <FieldRow key={k} k={k} field={fields[k]} locked={k === "first_name"} disabled={disabled} error={errors?.fieldLabels?.[k]} onPatch={(p) => patch(k, p)} />
      ))}
      <FieldError>{errors?.fields}</FieldError>
      <FieldHint>First name is always asked. Ask for email or phone (or both) so each sign-up can be matched to a contact.</FieldHint>
    </div>
  );
}

function FieldRow({ k, field, locked, disabled, error, onPatch }: {
  k: StandardFieldKey;
  field: InterestFormDefinition["fields"][StandardFieldKey];
  locked: boolean;
  disabled?: boolean;
  error?: string;
  onPatch: (p: Partial<InterestFormDefinition["fields"][StandardFieldKey]>) => void;
}) {
  const uid = useId();
  return (
    <div data-field-row={k} className="border border-rule-strong bg-white p-3">
      <FieldLabel htmlFor={`${uid}-l`}>{DEFAULT_FIELD_LABELS[k]} · label on the form</FieldLabel>
      <input id={`${uid}-l`} value={field.label ?? ""} placeholder={DEFAULT_FIELD_LABELS[k]} maxLength={INTEREST_LIMITS.fieldLabelMax} disabled={disabled}
        onChange={(e) => onPatch({ label: e.target.value })} className="min-h-11 w-full" />
      <FieldError>{error}</FieldError>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Toggle label="Show" checked={field.show} disabled={disabled || locked} onChange={(v) => onPatch({ show: v })} />
        <Toggle label="Required" checked={field.required} disabled={disabled || locked || !field.show} onChange={(v) => onPatch({ required: v })} />
      </div>
      {locked && <FieldHint>Always shown and required.</FieldHint>}
    </div>
  );
}

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 border border-rule bg-bone px-3 normal-case tracking-normal has-[:disabled]:cursor-default has-[:disabled]:opacity-60">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 accent-[#0A0A0A]" />
      <span className="text-[13.5px] text-ink">{label}</span>
    </label>
  );
}

const WORDING_ROWS: { key: keyof InterestWording; label: string; hint: string; max: number; long?: boolean; optional?: boolean }[] = [
  { key: "submit_label", label: "Button", hint: "The yellow button at the bottom of the form.", max: INTEREST_LIMITS.submitLabelMax },
  { key: "consent_label", label: "Tick-box", hint: "The optional tick. Only people who tick it give marketing consent for this label.", max: INTEREST_LIMITS.consentLabelMax },
  { key: "consent_help", label: "Under the tick-box", hint: "Say what you'll send and that they can unsubscribe.", max: INTEREST_LIMITS.consentHelpMax, long: true, optional: true },
  { key: "success_message", label: "Thank-you message", hint: "Shown after someone signs up.", max: INTEREST_LIMITS.messageMax, long: true },
  { key: "closed_message", label: "Closed message", hint: "Shown once sign-ups close, next to “Join FFSA News”.", max: INTEREST_LIMITS.messageMax, long: true },
];

/** Wording staff can change. Every required line must have text. */
export function WordingEditor({ wording, onChange, errors, disabled }: { wording: InterestWording; onChange: (w: InterestWording) => void; errors?: DefinitionErrors["wording"]; disabled?: boolean }) {
  const uid = useId();
  return (
    <div className="space-y-4">
      {WORDING_ROWS.map((r) => {
        const id = `${uid}-${r.key}`;
        const value = wording[r.key] ?? "";
        const err = errors?.[r.key];
        const common = {
          id,
          value,
          maxLength: r.max,
          disabled,
          "aria-invalid": err ? true : undefined,
          "aria-describedby": `${id}-hint`,
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...wording, [r.key]: e.target.value }),
        };
        return (
          <div key={r.key}>
            <FieldLabel htmlFor={id} optional={r.optional}>{r.label}</FieldLabel>
            {r.long ? <textarea {...common} rows={2} className="min-h-11 w-full" /> : <input {...common} className="min-h-11 w-full" />}
            <FieldError>{err}</FieldError>
            <FieldHint id={`${id}-hint`}>{r.hint}</FieldHint>
          </div>
        );
      })}
    </div>
  );
}
