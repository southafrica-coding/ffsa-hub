"use client";

import { resolveTheme, type CampaignBody } from "@/lib/campaigns/blocks";
import type { EffectiveBrand } from "@/services/brand";
import { CanvasBlock } from "./CanvasBlock";
import { DropZone } from "./DropZone";

// The WYSIWYG canvas: reproduces the email "paper" (page bg, centered card,
// brand band + logo) as React, and hosts the root block list. Each block
// renders the real email HTML; the card chrome comes from the resolved theme,
// so the canvas closely matches the sent email.
export function EmailCanvas({
  body,
  brand,
  device,
  selectedId,
  dragActive,
  insertTarget,
  onSelect,
  onRemove,
  onDuplicate,
}: {
  body: CampaignBody;
  brand: EffectiveBrand;
  device: "desktop" | "mobile";
  selectedId: string | null;
  dragActive: boolean;
  /** Where the dragged block would land right now — drawn as a solid line. */
  insertTarget: { container: string; index: number } | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
}) {
  const theme = resolveTheme(brand, body.design);
  const plain = body.design?.layout === "plain";
  const width = device === "mobile" ? 390 : plain ? 560 : theme.contentWidth;
  const signatureName = body.design?.signature?.name?.trim() ?? "";
  const signatureRole = body.design?.signature?.role?.trim() ?? "";

  return (
    <div
      data-dnd-no-autoscroll
      className="theme-light flex min-h-[70vh] w-full min-w-0 items-start justify-center overflow-x-auto rounded p-4 sm:p-6 md:p-10"
      style={{ background: theme.pageBg }}
    >
      <div
        className="mx-auto"
        style={{
          width,
          maxWidth: "100%",
          background: theme.contentBg,
          borderRadius: plain ? 0 : theme.cardBorderRadius,
          border:
            !plain && theme.cardBorderWidth
              ? `${theme.cardBorderWidth}px solid ${theme.cardBorderColor}`
              : undefined,
        }}
      >
        {theme.showHeader && !plain && (
          <>
            <div
              style={{
                height: 4,
                background: theme.primary_color,
                borderRadius: `${theme.cardBorderRadius}px ${theme.cardBorderRadius}px 0 0`,
              }}
            />
            {theme.logo_url && (
              <div
                style={{ padding: "28px 56px 4px", textAlign: theme.logoAlign }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={theme.logo_url}
                  alt={theme.org_name}
                  style={{ maxHeight: 48, maxWidth: 200, height: "auto" }}
                />
              </div>
            )}
          </>
        )}
        <div
          style={{
            padding: plain || device === "mobile" ? "24px 20px 32px" : "20px 56px 40px",
            fontFamily: plain
              ? "Georgia, 'Iowan Old Style', Palatino, 'Times New Roman', serif"
              : undefined,
            fontSize: plain ? 17 : undefined,
            lineHeight: plain ? 1.65 : undefined,
          }}
        >
          {body.blocks.length === 0 ? (
            <DropZone
              container="root"
              index={0}
              dragActive={dragActive}
              insertTarget={insertTarget}
              full
            />
          ) : (
            <>
              <DropZone
                container="root"
                index={0}
                dragActive={dragActive}
                insertTarget={insertTarget}
              />
              {body.blocks.map((b, i) => (
                <div key={b.id}>
                  <CanvasBlock
                    block={b}
                    theme={theme}
                    container="root"
                    index={i}
                    selectedId={selectedId}
                    dragActive={dragActive}
                    insertTarget={insertTarget}
                    onSelect={onSelect}
                    onRemove={onRemove}
                    onDuplicate={onDuplicate}
                  />
                  <DropZone
                    container="root"
                    index={i + 1}
                    dragActive={dragActive}
                    insertTarget={insertTarget}
                  />
                </div>
              ))}
            </>
          )}
          {plain && (signatureName || signatureRole) && (
            <div style={{ marginTop: 28 }}>
              {signatureName && <div>{signatureName}</div>}
              {signatureRole && (
                <div style={{ color: "#5c5c5c" }}>{signatureRole}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
