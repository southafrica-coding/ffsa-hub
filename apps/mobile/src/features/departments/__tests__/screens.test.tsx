import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Share } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import DepartmentDetailScreen from "../screens/DepartmentDetailScreen";
import DepartmentsListScreen from "../screens/DepartmentsListScreen";
import { strings } from "../strings";

const mockRouter = { push: jest.fn(), back: jest.fn(), navigate: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/lib/api-client", () => ({ apiFetch: jest.fn() }));
jest.mock("@/auth/session-provider", () => ({ useSession: () => ({ status: "signedIn", session: { user: { id: "user-1" } } }) }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
jest.mock("@/features/finance/cache", () => ({ readCache: jest.fn(async () => null), writeCache: jest.fn(async () => {}), formatSavedAt: () => "09:05" }));
jest.mock("@/lib/saved-at", () => ({ formatSavedAt: () => "09:05" }));
jest.mock("../load", () => ({ loadDepartmentsIndex: jest.fn() }));
jest.mock("../api", () => ({ ...jest.requireActual("../api"), getDepartment: jest.fn() }));

const { loadDepartmentsIndex } = jest.requireMock("../load") as { loadDepartmentsIndex: jest.Mock };
const { getDepartment } = jest.requireMock("../api") as { getDepartment: jest.Mock };

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const show = (ui: ReactElement) => render(<SafeAreaProvider initialMetrics={METRICS}>{ui}</SafeAreaProvider>);

const MEDIA = {
  slug: "media",
  name: "Media",
  cluster: "backbone",
  parentSlug: null,
  parentName: null,
  purpose: "Tell the story",
  memberCount: 4,
  active: true,
  budgetOnly: false,
  access: {
    canSeeDepartmentDetail: true,
    canSeeBudget: false,
    canEditBudget: false,
    canEditRocks: false,
    canSeePeopleEmails: false,
  },
};

beforeEach(() => {
  mockRouter.push.mockReset();
  mockRouter.navigate.mockReset();
  loadDepartmentsIndex.mockReset();
  getDepartment.mockReset();
});

describe("Departments list", () => {
  it("shows departments and services, and opens a department", async () => {
    loadDepartmentsIndex.mockResolvedValue({
      departments: [MEDIA],
      services: [{ id: "prayer_room", name: "Prayer Room", summary: "", href: "/prayer-room", moduleId: "prayer-room", audience: "all_signed_in" }],
      unavailable: false,
    });
    await show(<DepartmentsListScreen />);
    expect(await screen.findByText("Media")).toBeTruthy();
    expect(screen.getByText("Prayer Room")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("department-media"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/departments/[slug]", params: { slug: "media" } });
  });

  it("empty departments: a calm card, not a dead end", async () => {
    loadDepartmentsIndex.mockResolvedValue({ departments: [], services: [], unavailable: false });
    await show(<DepartmentsListScreen />);
    expect(await screen.findByTestId("empty-departments")).toBeTruthy();
    expect(screen.getByText(strings.list.emptyBody)).toBeTruthy();
  });

  it("API not on this Hub: explains and offers the website", async () => {
    loadDepartmentsIndex.mockResolvedValue({ departments: [], services: [], unavailable: true });
    await show(<DepartmentsListScreen />);
    expect(await screen.findByTestId("unavailable")).toBeTruthy();
    expect(screen.getByText(strings.common.unavailable)).toBeTruthy();
    expect(screen.getByRole("button", { name: strings.common.openWebsite })).toBeTruthy();
  });

  it("shares the list through the system sheet", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    loadDepartmentsIndex.mockResolvedValue({ departments: [MEDIA], services: [], unavailable: false });
    await show(<DepartmentsListScreen />);
    await fireEvent.press(await screen.findByTestId("share-departments"));
    expect(share).toHaveBeenCalled();
    share.mockRestore();
  });
});

describe("Department detail", () => {
  it("no rocks yet: a clear fallback, plus L10 on the website", async () => {
    getDepartment.mockResolvedValue({
      department: MEDIA,
      access: MEDIA.access,
      people: [],
      okrs: null,
      rocks: [],
      budget: null,
    });
    await show(<DepartmentDetailScreen slug="media" />);
    expect(await screen.findByTestId("rocks-empty")).toBeTruthy();
    expect(screen.getByText(strings.detail.rocksEmptyBody)).toBeTruthy();
    expect(screen.getByText(strings.detail.openL10)).toBeTruthy();
  });
});
