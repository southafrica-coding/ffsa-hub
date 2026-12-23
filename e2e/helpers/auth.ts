import type { BrowserContext, Page } from "@playwright/test";
import { USER_ID } from "./ids";

const COOKIE_NAME = "sb-127-auth-token";

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export function fakeAccessToken(sub = USER_ID): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      role: "authenticated",
      aud: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
      iat: Math.floor(Date.now() / 1000),
    })
  ).toString("base64url");
  return `${header}.${payload}.e2e`;
}

export function sessionCookieValue(): string {
  const session = {
    access_token: fakeAccessToken(),
    refresh_token: "e2e-refresh",
    expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    token_type: "bearer",
    user: {
      id: USER_ID,
      aud: "authenticated",
      role: "authenticated",
      email: "qa.staff@example.test",
    },
  };
  return `base64-${b64urlJson(session)}`;
}

export async function signInAsStaff(context: BrowserContext, baseURL: string) {
  const url = new URL(baseURL);
  await context.addCookies([
    {
      name: COOKIE_NAME,
      value: sessionCookieValue(),
      domain: url.hostname,
      path: "/",
      httpOnly: false,
      secure: false,
      sameSite: "Lax",
    },
  ]);
}

export async function stubTurnstile(page: Page) {
  await page.addInitScript(() => {
    const turnstile = {
      render: (_el: unknown, opts: { callback?: (token: string) => void }) => {
        queueMicrotask(() => opts?.callback?.("e2e-turnstile-token"));
        return "e2e-widget";
      },
      reset: () => undefined,
      remove: () => undefined,
      getResponse: () => "e2e-turnstile-token",
    };
    Object.defineProperty(window, "turnstile", { value: turnstile, configurable: true });
  });
}
