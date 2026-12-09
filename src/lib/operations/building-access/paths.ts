// Where Building Access lives. Standalone routes, so they work on main
// without the Departments framework (carve-out of #852, Jack's call):
//   /operations/access…        the full service (list, onboarding, admin, alarm, lockups)
//   /api/operations/access     every action (POST)
//   /alarm                     the quick alarm page (home-screen app)
// After the Departments merge, /departments/operations/access mounts the
// same components with its own `base` (see the fold-in plan in the PR body).

export const ACCESS_PAGE_BASE = "/operations/access";
export const ACCESS_API_PATH = "/api/operations/access";
export const ALARM_QUICK_PATH = "/alarm";
export const ACCESS_ALARM_FULL_SCREEN = `${ACCESS_PAGE_BASE}/alarm`;

/** Where "← Hub" goes from /alarm: the dashboard on main (Departments' /home after the fold-in). */
export const HUB_HOME_PATH = "/dashboard";
