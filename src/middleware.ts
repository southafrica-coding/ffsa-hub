import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import {
  createBearerClient,
  getBearerToken,
  hasBearerHeader,
} from "@/lib/supabase/bearer";
import {
  ACTIVITY_COOKIE,
  activityCookieValue,
  activityDay,
  isCountableRequest,
  recordUserActivity,
  shouldRecordMobile,
  type ActivityClient,
} from "@/lib/user-activity";
import { missioSundayFeedbackEnabled } from "@/lib/missio/sunday-feedback/flags";
import { isOpenLinkEnabled } from "@/lib/missio/sunday-feedback/open-link/flags";
import { readMissioRoleNames, resolvePostLoginPath, safePostLoginRedirect } from "@/lib/auth/post-login";

/** Set by middleware only, on the public Sunday feedback form page. Never trusted from the client. */
const MISSIO_PUBLIC_PATH_HEADER = "x-missio-public-path";
const SUNDAY_FEEDBACK_FORM_PATH = /^\/missio\/sunday-feedback\/[A-Za-z0-9_-]+\/?$/;
/** The open (shareable) link has its own flag; a token form for a token called "open" can't exist (tokens are 43 characters). */
const SUNDAY_FEEDBACK_OPEN_PATH = /^\/missio\/sunday-feedback\/open\/?$/;

type RoleNameRow = { roles: { name: string } | { name: string }[] | null };

/**
 * Signed-in visit to /login: does the shared post-login rule send this person
 * to Missio? Two indexed reads, own rows only. Any read error or throw answers
 * "no", so /login falls back to /dashboard and never blocks.
 */
async function landsInMissio(
  supabase: ReturnType<typeof createServerClient>,
  userId: string
): Promise<boolean> {
  try {
    const [roles, missioRoles] = await Promise.all([
      supabase.from("user_roles").select("roles!inner(name)").eq("user_id", userId),
      readMissioRoleNames(supabase, userId),
    ]);
    // A failed user_roles read must not send a staff person to /missio. A
    // failed Missio read comes back as null and the helper will not say /missio.
    if (roles.error) return false;
    const roleNames = ((roles.data ?? []) as unknown as RoleNameRow[]).flatMap((row) =>
      Array.isArray(row.roles) ? row.roles.map((r) => r.name) : row.roles ? [row.roles.name] : []
    );
    return resolvePostLoginPath({ roleNames, missioRoles }) === "/missio";
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest, event?: NextFetchEvent) {
  const { pathname } = request.nextUrl;
  const isApi = pathname === "/api" || pathname.startsWith("/api/");

  // The Missio layout drops its access frame when this header says
  // "sunday-feedback". Only middleware may set it (below, on the public form
  // page while the feature is on): a client-sent copy is dropped here, before
  // anything forwards the request headers.
  request.headers.delete(MISSIO_PUBLIC_PATH_HEADER);

  // Sign-out clears its own cookies on the redirect to /login. Do not
  // refresh the session here: getSession() would write the cookies back
  // onto the response, and /login would bounce a still-signed-in user
  // to /dashboard.
  if (pathname === "/auth/sign-out" && request.method === "POST") {
    return NextResponse.next({ request });
  }

  // A bearer token (the phone app) only ever authenticates /api/*. Pages are
  // cookie-only: drop the header before anything downstream can see it, so
  // server components' createClient() never switches to a bearer client.
  if (!isApi && request.headers.has("authorization")) {
    request.headers.delete("authorization");
  }

  let supabaseResponse = NextResponse.next({ request });

  // Public routes that don't require auth
  const publicRoutes = [
    "/login",
    "/forgot-password", // public: request a password-reset link
    "/reset-password", // public: set a new password from a recovery link
    "/api/auth/forgot-password", // public endpoint that issues the reset email
    "/account/confirm-email", // public: confirm an email change from the emailed link
    "/api/account/confirm-email", // public endpoint that applies the email change
    "/api/auth/login-attempt", // public: records failed sign-in attempts (best-effort)
    "/auth/callback",
    "/auth/confirm",
    // public: /setup/[token] — the 30-day onboarding invite lands here with NO
    // session. The invitee has no account yet, which is the whole point, so
    // bouncing them to /login made the invite impossible to complete.
    "/setup",
    "/apply",
    "/reference",
    "/legal", // public privacy / consent agreement
    "/e", // public ticket storefront (/e/[slug] + /e/[slug]/thanks)
    "/f", // public form runtime (/f/[slug]) — CRM lead-capture forms
    "/join", // public signup link (/join/[code]) — anyone with the active code can self-onboard
    "/connect/missio", // public Missio connect card (/connect/missio only — not /connect or any other /connect path)
    "/api/missio/connect", // public Missio connect submit (/api/missio/connect only — not any other /api/missio route)
    "/preferences", // public email preference / unsubscribe page
    "/subscribe", // public sign-up page for labels opened up with public_subscribe (196)
    "/interest", // public Communications interest sign-up pages (/interest/[slug]); submit is /api/public/interest/[slug]
    "/unsubscribe", // public one-click opt-out landing page from email footers
    "/schedule", // public: /schedule/[token] — applicants pick an interview slot
    "/fb", // public event-feedback runtime (/fb/[slug])
    "/scan", // public door scanner (/scan/[token]) — the welcome team has no Hub account, which is the point
    "/serve/missio", // public Missio serving link (/serve/missio/[token]) — the volunteer has no Hub account
    "/vr", // public vehicle request form (/vr/[token]) — shipped in 342 but never listed here, so every outsider was bounced to /login
    "/hire", // public equipment-hire storefront (/hire, /hire/c/[slug], /hire/p/[slug]) — browsing needs no account
    "/store", // public Hub Store (/store, /store/p/[slug], cart, checkout, redeem) + buyer library. NOT /store/admin — see storeStaffArea below
    "/api/store", // public Store endpoints (checkout, preview, page images, resend, redeem). NOT /api/store/admin — see storeStaffArea below
    "/t", // public tag landing (/t/[tag]) — the QR on every equipment tag; staff are sent on to the register
    "/track-intent", // public FFX track-intent survey (/track-intent/[token], migration 222) — same gotcha as /vr above
    "/alarm.webmanifest", // public: the /alarm home-screen manifest (static, no data). Browsers fetch it without cookies. /alarm itself still needs sign-in
    "/.well-known", // public app-link files (apple-app-site-association, assetlinks.json) — fetched by Apple / Google with no session
    "/api/scan", // public door scanner actions — authorised by the token in the path, not session cookies
    "/api/serve/missio", // public Missio availability — authorised by the hashed token, not session cookies
    "/api/upload/sign", // public applicants upload photos from /apply
    "/api/public", // public application submission + signup
    "/api/f", // public form submission (/api/f/[slug]/submit)
    "/api/fb", // public feedback submission (/api/fb/[slug]/submit)
    "/api/scheduling", // public interview-slot pick — authorised by the magic token
    "/api/preferences", // public email preference save — authorised by the signed prefs token
    "/api/unsubscribe", // RFC 8058 one-click unsubscribe (/api/unsubscribe/one-click) — Gmail/Yahoo POST with no cookies; authorised by the signed prefs token
    "/api/email/unsubscribe", // RFC 8058 one-click for campaign mail (/api/email/unsubscribe?t=) — same token, no cookies
    "/api/integrations", // payment webhooks (PayFast ITN, future Stripe, etc.) — must be reachable by external services with no auth cookies
    "/api/tickets", // public QR image endpoint (the code in the URL is the auth) — referenced from confirmation emails
    "/api/cron", // Vercel Cron endpoints — authenticated by CRON_SECRET bearer token in the route handler, not session cookies
    "/api/slack", // inbound Slack events (Q&A bot) — authenticated by Slack signing-secret HMAC in the route handler, not session cookies
    "/api/webhooks/missio/whatsapp", // Meta's WhatsApp webhook for the Missio number — verify token (GET) and X-Hub-Signature-256 HMAC (POST) in the route handler. Only this path: every other /api/missio route keeps its session check
    "/missio/sunday-feedback", // public Sunday team-lead feedback form (/missio/sunday-feedback/[token] only — not /missio or other /missio paths)
    "/api/missio/sunday-feedback", // public Sunday feedback submit, authorised by the hashed token
  ];
  // Match on whole path SEGMENTS, not raw prefixes. A bare startsWith()
  // let "/e" (public ticket storefront) swallow "/events" and "/f"
  // swallow "/finance" — both admin sections — so they skipped the auth
  // redirect below entirely. The admin layout does no auth check of its
  // own, so middleware is the only gate.
  // The Store's staff area sits under the public /store and /api/store
  // prefixes. It is never public: it goes through the normal auth gate (and
  // the pages and handlers check store.manage themselves).
  const storeStaffArea =
    pathname === "/store/admin" ||
    pathname.startsWith("/store/admin/") ||
    pathname === "/api/store/admin" ||
    pathname.startsWith("/api/store/admin/");
  const isPublicRoute =
    !storeStaffArea &&
    publicRoutes.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`)
    );

  // Public ticket checkout — the only public sub-route under
  // /api/events/. Everything else under /api/events/ is admin and
  // still requires auth (the route handlers also enforce roles).
  const isPublicCheckoutRoute = /^\/api\/events\/[^/]+\/checkout\/?$/.test(
    pathname
  );
  // Same exception for the promo-validate preview used by the public storefront.
  const isPublicPromoValidateRoute =
    /^\/api\/events\/[^/]+\/promo\/validate\/?$/.test(pathname);

  // Onboarding requires auth but should not redirect to login if unauthenticated
  // (the page itself handles the redirect)
  const isOnboarding = pathname.startsWith("/onboarding");

  // Fast-path: public routes that don't need ANY auth context can skip the
  // Supabase round-trip entirely (~200-300ms per request). We exclude /login
  // (needs to redirect logged-in users) and /auth/* (callback handlers may
  // need the Supabase client to set session cookies).
  // The Store's buyer pages read the session (My Library, orders, devices,
  // the reader's API), so they take the slow path too: middleware refreshes
  // an expired token there. A buyer is a bare auth user with no users row;
  // nothing below gives them more than "signed in".
  const isStoreBuyerArea =
    /^\/store\/(library|orders|auth|redeem|checkout)(\/|$)/.test(pathname) ||
    /^\/api\/store\/(library|devices|redeem|checkout)(\/|$)/.test(pathname);
  const isAuthAware =
    pathname === "/login" || pathname.startsWith("/auth/") || isStoreBuyerArea;
  // Only the form page itself (/missio/sunday-feedback/<token>), and only
  // while the feature is on.
  const isSundayFeedbackForm = SUNDAY_FEEDBACK_OPEN_PATH.test(pathname)
    ? isOpenLinkEnabled()
    : SUNDAY_FEEDBACK_FORM_PATH.test(pathname) && missioSundayFeedbackEnabled();

  if (
    !isAuthAware &&
    (isPublicRoute || isPublicCheckoutRoute || isPublicPromoValidateRoute)
  ) {
    if (isSundayFeedbackForm) {
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set(MISSIO_PUBLIC_PATH_HEADER, "sunday-feedback");
      return NextResponse.next({ request: { headers: requestHeaders } });
    }
    return supabaseResponse;
  }

  // Protected /api/* with `Authorization: Bearer …`: the phone app. The token
  // decides, even if cookies are present too; no cookie work happens.
  if (isApi && hasBearerHeader(request)) {
    return bearerGate(request, event);
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Check if the account has been deactivated. A PK lookup on every protected
  // request is acceptable — it is a single indexed read and the only way to
  // reliably block a still-valid Supabase session. Skip this check on public
  // routes (already bypassed above) to keep them fast.
  // `missing: true` only when the read worked and found no row — a Store
  // buyer (bare auth user). A failed read stays null, so a database hiccup
  // never reclassifies staff as buyers.
  const readIsActive = async (id: string) => {
    const { data, error } = await supabase
      .from("users")
      .select("is_active")
      .eq("id", id)
      .maybeSingle();
    if (data) return data as { is_active: boolean | null; missing?: boolean };
    return error ? null : { is_active: null, missing: true };
  };

  // Refresh session (important for Server Components). getSession() reads the
  // cookie and refreshes an expired token — the same first step getUser()
  // takes — so the token can then be validated with the Auth server while
  // the is_active lookup runs alongside it, rather than one after the other.
  // getUser(token) still has the Auth server vouch for the user; the token's
  // own claim is only used to start the lookup early, and is thrown away
  // unless it matches the validated user.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const accessToken = session?.access_token;
  const claimedUserId = accessToken ? jwtSubject(accessToken) : null;

  const [
    {
      data: { user },
    },
    claimedRow,
  ] = await Promise.all([
    accessToken ? supabase.auth.getUser(accessToken) : supabase.auth.getUser(),
    claimedUserId ? readIsActive(claimedUserId) : Promise.resolve(null),
  ]);

  let isDeactivated = false;
  let isStoreBuyerOnly = false;
  if (user) {
    const userRow =
      user.id === claimedUserId ? claimedRow : await readIsActive(user.id);
    isDeactivated = userRow?.is_active === false;
    isStoreBuyerOnly = userRow?.missing === true;
  }

  // A Store buyer (signed in by email link, no Hub account) stays in the
  // Store. Staff pages and APIs are not for them (and /login, below, sends
  // them to their library rather than /dashboard). Staff are invited with a users row up front, so this
  // never catches a Hub user; onboarding is left alone.
  if (isStoreBuyerOnly && !isPublicRoute && !isOnboarding) {
    if (isApi && !wantsHtml(request)) {
      return NextResponse.json(
        { error: "forbidden", message: "This is a Store account, not a Hub account." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/store/library";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Deactivated accounts may only visit /login (so they can see the error and
  // their session can be cleared client-side). Every other protected route
  // redirects them back there. This check must come BEFORE the "authenticated
  // users leave /login" block below to avoid a redirect loop.
  if (isDeactivated && !isPublicRoute && pathname !== "/login") {
    if (isApi && !wantsHtml(request)) return apiDeactivated();
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("error", "deactivated");
    url.searchParams.delete("redirect");
    return NextResponse.redirect(url);
  }

  if (!user && !isPublicRoute && !isOnboarding) {
    // API calls (fetch, the phone app) get a 401 they can act on, not a 307
    // to an HTML login page. A browser NAVIGATION to /api/* (an export link,
    // "Connect Xero") asks for text/html and still goes to /login below.
    if (isApi && !wantsHtml(request)) {
      return apiUnauthenticated("Sign in to use this endpoint.");
    }
    // Redirect to login. Skip for public routes — notably /login itself and
    // /auth/* — which are auth-aware (they bypass the fast-path above) but must
    // never redirect-loop back to /login when there's no session.
    // Remember the whole destination, query included (/x?tab=y), and put
    // nothing else on /login: the copied query must not ride along as login
    // params. URLSearchParams encodes the value once, so ?a=b%20c survives.
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("redirect", pathname + request.nextUrl.search);
    return NextResponse.redirect(url);
  }

  if (user && !isDeactivated && pathname === "/login") {
    // A failed sign-out often leaves the session cookie in place. Let that
    // one URL through so the login page can show the error instead of
    // bouncing straight back to the dashboard.
    if (request.nextUrl.searchParams.get("error") === "signout") {
      return supabaseResponse;
    }
    // Redirect authenticated (active) users away from login. A safe
    // same-site ?redirect= (via safeRedirect) wins; otherwise the Missio-first
    // default. A Store buyer only follows a Store path; otherwise the library.
    // Never leave a leftover ?redirect= on the destination.
    const url = request.nextUrl.clone();
    const intended = safePostLoginRedirect(request.nextUrl.searchParams.get("redirect"));
    const intendedPath = intended ? (intended.split(/[?#]/, 1)[0] ?? "") : "";
    // Store buyers only follow a Store path; a staff path would bounce to
    // /store/library on the next hop, so skip that extra redirect.
    const follow =
      intended &&
      (!isStoreBuyerOnly || intendedPath === "/store" || intendedPath.startsWith("/store/"))
        ? intended
        : null;
    if (follow) {
      const dest = new URL(follow, "https://hub.invalid");
      url.pathname = dest.pathname;
      url.search = dest.search;
      url.hash = dest.hash;
    } else if (isStoreBuyerOnly) {
      url.pathname = "/store/library";
      url.search = "";
      url.hash = "";
    } else if (await landsInMissio(supabase, user.id)) {
      url.pathname = "/missio";
      url.search = "";
      url.hash = "";
    } else {
      url.pathname = "/dashboard";
      url.search = "";
      url.hash = "";
    }
    return NextResponse.redirect(url);
  }

  // Daily activity (DAU / WAU): once per browser per day, after the response
  // is on its way. Never awaited, never throws. See src/lib/user-activity.ts.
  if (user && !isDeactivated && !isPublicRoute && isCountableRequest(request)) {
    const day = activityDay();
    const seen = activityCookieValue(user.id, day);
    if (request.cookies.get(ACTIVITY_COOKIE)?.value !== seen) {
      const pending = recordUserActivity(
        supabase as unknown as ActivityClient,
        "web"
      );
      if (event) event.waitUntil(pending);
      supabaseResponse.cookies.set(ACTIVITY_COOKIE, seen, {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 36,
      });
    }
  }

  return supabaseResponse;
}

// ────────────────────────────────────────────────────────────
// Bearer path (protected /api/* only)
// ────────────────────────────────────────────────────────────
// Same two checks as the cookie path, against the token instead of the
// cookie: the Auth server must vouch for the token, and the account must not
// be deactivated. is_active is read with a client carrying that same bearer,
// so RLS ("users can read own user record") applies; never the service role.
// The token's own `sub` is only used to start that read early, as above.
async function bearerGate(request: NextRequest, event?: NextFetchEvent) {
  const token = getBearerToken(request);
  if (!token) {
    return apiUnauthenticated("The access token is missing or malformed.");
  }

  const supabase = createBearerClient(token);
  const readIsActive = async (id: string) => {
    const { data } = await supabase
      .from("users")
      .select("is_active")
      .eq("id", id)
      .single();
    return data as { is_active: boolean | null } | null;
  };

  const claimedUserId = jwtSubject(token);
  const [
    {
      data: { user },
    },
    claimedRow,
  ] = await Promise.all([
    supabase.auth.getUser(token),
    claimedUserId ? readIsActive(claimedUserId) : Promise.resolve(null),
  ]);

  if (!user) {
    return apiUnauthenticated("The access token is invalid or has expired.");
  }
  const userRow =
    user.id === claimedUserId ? claimedRow : await readIsActive(user.id);
  if (userRow?.is_active === false) return apiDeactivated();

  // Daily activity for the phone app: no cookies here, so throttle in memory.
  if (isCountableRequest(request) && shouldRecordMobile(user.id, activityDay())) {
    const pending = recordUserActivity(
      supabase as unknown as ActivityClient,
      "mobile"
    );
    if (event) event.waitUntil(pending);
  }

  // The Authorization header is forwarded untouched, so the route's
  // createClient() runs as this user.
  return NextResponse.next({ request });
}

// Both bodies are part of the phone app's contract; keep the `error` codes.
function apiUnauthenticated(message: string) {
  return NextResponse.json(
    { error: "unauthenticated", message },
    { status: 401, headers: { "Cache-Control": "no-store" } }
  );
}

function apiDeactivated() {
  return NextResponse.json(
    {
      error: "deactivated",
      message: "This account has been deactivated. Contact an administrator.",
    },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
}

// A browser navigation (address bar, <a href>, window.open) sends
// Accept: text/html; fetch() sends */* unless told otherwise.
function wantsHtml(request: NextRequest): boolean {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

// The `sub` claim of a JWT, unverified. Only ever used as a hint to start a
// query early — see above; the Auth server's answer is what's trusted.
function jwtSubject(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const sub = JSON.parse(atob(padded))?.sub;
    return typeof sub === "string" && sub ? sub : null;
  } catch {
    return null;
  }
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
