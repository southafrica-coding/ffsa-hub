import type { Metadata } from "next";
import { PublicFormInputStyles, PublicFormNotice, PublicFormShell } from "@/components/public-form-shell";
import { loadPublicInterestPage } from "@/lib/interest/server";
import { interestShareMetadata } from "@/lib/interest/share-metadata";
import { normalizeSource } from "@/lib/interest/validation";
import { InterestClosedView, InterestPublicView } from "./interest-public-view";

// Public interest sign-up page. No login: anyone with the link or QR can
// sign up. NOTE: middleware (not a UI file) must list "/interest" as a public
// route, or signed-out visitors and link-preview crawlers go to /login.
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ src?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  return interestShareMetadata(await loadPublicInterestPage(slug));
}

export default async function InterestPage({ params, searchParams }: Props) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const load = await loadPublicInterestPage(slug);

  if (load.kind === "not_available") {
    return (
      <PublicFormNotice
        eyebrow="Interest sign-up"
        heading="This sign-up isn’t available"
        body="It may not be open yet, or the link may be wrong. Please check the link you were sent."
      />
    );
  }

  if (load.kind === "closed") {
    return (
      <PublicFormShell maxWidth={520}>
        <InterestClosedView title={load.title} closedMessage={load.closedMessage} />
      </PublicFormShell>
    );
  }

  const rawSrc = Array.isArray(sp.src) ? sp.src[0] : sp.src;
  return (
    <PublicFormShell maxWidth={520}>
      <PublicFormInputStyles />
      <InterestPublicView page={load.page} src={normalizeSource(rawSrc)} />
    </PublicFormShell>
  );
}
