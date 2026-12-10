// Run slow, best-effort work (Xero) after the response has gone, where Next
// allows it; anywhere else (tests, scripts) just run it now.
import { after } from "next/server";

export async function afterResponse(task: () => Promise<unknown>): Promise<void> {
  const run = () =>
    task().catch((e) => console.error("[store/after]", e instanceof Error ? e.message : e));
  try {
    after(run);
  } catch {
    await run();
  }
}
