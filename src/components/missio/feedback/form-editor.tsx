"use client";

import { useRef } from "react";
import { FormBuilder, type FormBuilderHandle, type FormBuilderMeta } from "@/components/forms/form-builder";
import type { FormSchema } from "@/lib/forms/schema";
import { isMissioPastor } from "../access";
import { useMissioViewer } from "../viewer";
import { HouseModuleTabs } from "../house-churches/module-tabs";
import { PublicFeedbackLink } from "./public-link";
import content from "../content.module.css";
import ui from "../house-churches/ui.module.css";
import styles from "./form-editor.module.css";

export type MissioWeeklyFormView = FormBuilderMeta & { schema: FormSchema };

/**
 * The weekly feedback form's questions, inside House churches (pastors only).
 * The page has already checked the org role on the server and only sends the
 * form to a pastor; this checks the shell's viewer too, as Finance does.
 */
export function MissioFeedbackFormEditor({ pastor, form }: { pastor: boolean; form: MissioWeeklyFormView | null }) {
  const me = useMissioViewer();
  const viewerPastor = me ? isMissioPastor(me) : false;
  const builderRef = useRef<FormBuilderHandle>(null);

  if (!pastor || !viewerPastor) {
    return (
      <div className={`${content.page} ${styles.page}`} data-testid="missio-feedback-form-denied">
        <HouseModuleTabs />
        <section className={styles.empty}>
          <h1 className={styles.emptyTitle}>Pastors only</h1>
          <p>The weekly feedback questions are edited by the church’s pastors.</p>
        </section>
      </div>
    );
  }

  if (!form) {
    return (
      <div className={`${content.page} ${styles.page}`} data-testid="missio-feedback-form-closed">
        <header className={styles.head}>
          <div className={styles.headText}>
            <h1 className={`${ui.serif} ${styles.title}`}>House churches</h1>
            <p className={styles.lede}>The questions leaders answer each week, and the link you send them.</p>
          </div>
        </header>
        <HouseModuleTabs />
        <section className={styles.empty}>
          <h1 className={styles.emptyTitle}>The feedback form isn’t open yet</h1>
          <p>
            The weekly feedback form hasn’t been set up, or it’s switched off. Ask a Hub admin to open it; its questions
            can be edited here once it is.
          </p>
        </section>
      </div>
    );
  }

  const { schema, ...meta } = form;
  return (
    <div className={`${ui.root} ${styles.page}`} data-testid="missio-feedback-form">
      <header className={styles.head}>
        <div className={styles.headText}>
          <h1 className={`${ui.serif} ${styles.title}`}>House churches</h1>
          <p className={styles.lede}>The questions leaders answer each week, and the link you send them.</p>
        </div>
      </header>
      <HouseModuleTabs />
      <PublicFeedbackLink />
      <div className={styles.saveRow}>
        <button type="button" className={`${ui.btn} ${ui.p} ${styles.save}`} onClick={() => void builderRef.current?.save()}>
          Save
        </button>
      </div>
      <FormBuilder
        ref={builderRef}
        form={meta}
        initialSchema={schema}
        responsesHref="/missio/house-churches/feedback"
        questionsOnly
        skin="missio"
      />
    </div>
  );
}
