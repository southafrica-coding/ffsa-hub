import { describe, expect, it } from "vitest";
import { resolvePostLoginPath, safePostLoginRedirect, shellLandingPath } from "./post-login";

const FOLLOW_UP = "/departments/hulk/follow-up";

describe("post-login: HULC", () => {
  it("a live HULC role lands on Follow-up, after FFSA staff and before Missio", () => {
    expect(resolvePostLoginPath({ roleNames: [], missioRoles: [], hulcRole: true })).toBe(FOLLOW_UP);
    expect(resolvePostLoginPath({ roleNames: [], missioRoles: ["pastor"], hulcRole: true })).toBe(FOLLOW_UP);
    expect(resolvePostLoginPath({ roleNames: ["admin"], missioRoles: [], hulcRole: true })).toBe("/dashboard");
  });

  it("unknown or no HULC role answers as before", () => {
    for (const hulcRole of [undefined, null, false]) {
      expect(resolvePostLoginPath({ roleNames: [], missioRoles: ["pastor"], hulcRole })).toBe("/missio");
      expect(resolvePostLoginPath({ roleNames: [], missioRoles: [], hulcRole })).toBe("/profile");
    }
  });

  it("the shell keeps Follow-up as a landing", () => {
    expect(shellLandingPath(FOLLOW_UP)).toBe(FOLLOW_UP);
    expect(shellLandingPath("/missio")).toBe("/missio");
    expect(shellLandingPath("/dashboard")).toBe("/home");
    expect(shellLandingPath("/profile")).toBe("/home");
  });

  it("refuses /login and /auth however they are cased or encoded", () => {
    for (const path of ["/login", "/LOGIN", "/Login/x", "/%6Cogin", "/%6coGIN", "/%256Cogin", "/auth", "/AUTH/callback", "/%61uth/x"]) {
      expect(safePostLoginRedirect(path)).toBeNull();
    }
  });

  it("still allows look-alike paths", () => {
    for (const path of ["/loginhelp", "/authors", "/departments/hulk/follow-up", "/home"]) {
      expect(safePostLoginRedirect(path)).toBe(path);
    }
  });
});
