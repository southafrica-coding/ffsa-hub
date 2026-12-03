/** hulc_connect_links.token: 32–64 of [A-Za-z0-9_-]. Shape only; Backend decides if it is live. */
export const CONNECT_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

export function isConnectToken(value: unknown): value is string {
  return typeof value === "string" && CONNECT_TOKEN.test(value);
}
