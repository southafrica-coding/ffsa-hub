import { z } from "zod";
import { isKnownServeTeamId } from "@/lib/missio/serve-teams";
import { whatsAppE164 } from "@/lib/missio/whatsapp/phone";
import { JOIN_HONEYPOT_NAME } from "./constants";

export const PERSON_ROLES = ["submitter", "spouse", "child", "parent", "sibling", "other"] as const;
export const PERSON_KINDS = ["adult", "child"] as const;
export const AGE_BANDS = ["0-5", "6-11", "12-17"] as const;
export const TIME_OPTIONS = ["sunday_service", "setup", "teardown", "midweek"] as const;
export const AVAILABILITY_OPTIONS = ["most_sundays", "monthly", "midweek", "not_sure"] as const;
export const EXPERIENCE_OPTIONS = ["yes", "a_little", "not_yet"] as const;

const name = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(80);

const optionalPhone = z
  .string()
  .trim()
  .max(32)
  .optional()
  .or(z.literal(""))
  .transform((value) => (value ? value : undefined));

const optionalEmail = z
  .string()
  .trim()
  .max(200)
  .optional()
  .or(z.literal(""))
  .transform((value) => (value ? value : undefined))
  .refine((value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Enter a valid email");

const teamIds = z
  .array(z.string().trim().min(1).max(64))
  .min(1, "Pick at least one team")
  .max(12)
  .refine((ids) => ids.every(isKnownServeTeamId), "Unknown team");

export const personSchema = z
  .object({
    role: z.enum(PERSON_ROLES),
    kind: z.enum(PERSON_KINDS),
    ageBand: z.enum(AGE_BANDS).optional(),
    firstName: name,
    lastName: z
      .string()
      .trim()
      .max(80)
      .optional()
      .or(z.literal(""))
      .transform((value) => (value ? value : undefined)),
    phone: optionalPhone,
    email: optionalEmail,
    teamIds,
    servedBefore: z.record(z.string().trim().min(1).max(64), z.boolean()).optional(),
  })
  .superRefine((person, ctx) => {
    if (person.kind === "child" && !person.ageBand) {
      ctx.addIssue({ code: "custom", message: "Choose an age band", path: ["ageBand"] });
    }
    if (person.kind === "adult" && person.ageBand) {
      ctx.addIssue({ code: "custom", message: "Age band is only for children", path: ["ageBand"] });
    }
    if (person.phone && !whatsAppE164(person.phone)) {
      ctx.addIssue({ code: "custom", message: "Enter a valid WhatsApp number", path: ["phone"] });
    }
    if (person.role === "submitter" && !whatsAppE164(person.phone ?? "")) {
      ctx.addIssue({ code: "custom", message: "Enter a valid WhatsApp number", path: ["phone"] });
    }
    const served = person.servedBefore ?? {};
    for (const teamId of Object.keys(served)) {
      if (!person.teamIds.includes(teamId) || !isKnownServeTeamId(teamId)) {
        ctx.addIssue({
          code: "custom",
          message: "Served-before answers must match a selected team",
          path: ["servedBefore", teamId],
        });
      }
    }
  });

export const joinSubmitSchema = z
  .object({
    [JOIN_HONEYPOT_NAME]: z.string().optional(),
    startedAt: z.number().int().positive().optional(),
    people: z.array(personSchema).min(1, "Add at least one person").max(8),
    timeIds: z.array(z.enum(TIME_OPTIONS)).min(1, "Pick a time you can serve").max(TIME_OPTIONS.length),
    availability: z.enum(AVAILABILITY_OPTIONS),
    experience: z.enum(EXPERIENCE_OPTIONS),
    inHouseChurch: z.boolean(),
    houseId: z.string().uuid().optional(),
    campus: z.enum(["potch", "jhb"]).optional(),
    note: z
      .string()
      .trim()
      .max(1000)
      .optional()
      .or(z.literal(""))
      .transform((value) => (value ? value : undefined)),
    photoConsent: z.boolean().optional().default(false),
    whatsappOptIn: z.literal(true, { error: "WhatsApp opt-in is required" }),
    dataConsent: z.literal(true, { error: "Please agree so we can keep these details to arrange serving." }),
    guardianConsent: z.boolean().optional().default(false),
  })
  .superRefine((body, ctx) => {
    const submitters = body.people.filter((person) => person.role === "submitter");
    if (submitters.length !== 1) {
      ctx.addIssue({ code: "custom", message: "One person must be the person filling this in", path: ["people"] });
    }
    const submitter = submitters[0];
    if (submitter && (!submitter.phone || !submitter.email)) {
      ctx.addIssue({
        code: "custom",
        message: "Your phone and email are required",
        path: ["people", 0],
      });
    }
    if (body.inHouseChurch && !body.houseId) {
      ctx.addIssue({ code: "custom", message: "Choose a house church", path: ["houseId"] });
    }
    if (!body.inHouseChurch && body.houseId) {
      ctx.addIssue({ code: "custom", message: "Clear the house church if you are not in one", path: ["houseId"] });
    }
    if (!body.inHouseChurch && body.campus !== "potch" && body.campus !== "jhb") {
      ctx.addIssue({ code: "custom", message: "Choose a campus", path: ["campus"] });
    }
    if (body.people.some((person) => person.kind === "child") && !body.guardianConsent) {
      ctx.addIssue({
        code: "custom",
        message: "Please confirm you are the parent or guardian",
        path: ["guardianConsent"],
      });
    }
  });

export type JoinSubmitInput = z.infer<typeof joinSubmitSchema>;
export type JoinPersonInput = z.infer<typeof personSchema>;

export const TIME_LABELS: Record<(typeof TIME_OPTIONS)[number], string> = {
  sunday_service: "Sunday service",
  setup: "Setup (before)",
  teardown: "Teardown (after)",
  midweek: "Midweek",
};

export const AVAILABILITY_LABELS: Record<(typeof AVAILABILITY_OPTIONS)[number], string> = {
  most_sundays: "Most Sundays",
  monthly: "Once or twice a month",
  midweek: "Midweek or once-off",
  not_sure: "Not sure yet",
};

export const EXPERIENCE_LABELS: Record<(typeof EXPERIENCE_OPTIONS)[number], string> = {
  yes: "Yes",
  a_little: "A little",
  not_yet: "Not yet",
};

export const AGE_BAND_LABELS: Record<(typeof AGE_BANDS)[number], string> = {
  "0-5": "0–5",
  "6-11": "6–11",
  "12-17": "12–17",
};

export const ROLE_LABELS: Record<(typeof PERSON_ROLES)[number], string> = {
  submitter: "You",
  spouse: "Spouse",
  child: "Child",
  parent: "Parent",
  sibling: "Sibling",
  other: "Family",
};
