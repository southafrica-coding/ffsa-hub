import { myRequests } from "@/lib/departments/internal/requests-api";

// GET /api/services/my-requests — the signed-in person's own department
// requests, leave requests and space bookings, newest change first.

export const dynamic = "force-dynamic";

export async function GET() {
  return myRequests();
}
