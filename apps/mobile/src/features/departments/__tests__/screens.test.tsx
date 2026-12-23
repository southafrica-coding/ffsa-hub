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
jest.mock("../load", () => ({ loadDepartmentsIndex: jest.fn(), loadDepartmentHome: jest.fn() }));

const { loadDepartmentsIndex, loadDepartmentHome } = jest.requireMock("../load") as {
  loadDepartmentsIndex: jest.Mock;
  loadDepartmentHome: jest.Mock;
};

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

const INDEX = {
  departments: [MEDIA],
  services: [{ id: "prayer_room", name: "Prayer Room", summary: "", href: "/prayer-room", moduleId: "prayer-room", audience: "all_signed_in" }],
  unavailable: false,
  servicesUnavailable: false,
  servicesError: false,
};

beforeEach(() => {
  mockRouter.push.mockReset();
  mockRouter.navigate.mockReset();
  loadDepartmentsIndex.mockReset();
  loadDepartmentHome.mockReset();
});

describe("Departments list", () => {
  it("shows departments and department tools, and opens a department", async () => {
    loadDepartmentsIndex.mockResolvedValue(INDEX);
    await show(<DepartmentsListScreen />);
    expect(await screen.findByText("Media")).toBeTruthy();
    expect(screen.getByText("Prayer Room")).toBeTruthy();
    expect(screen.getByText(strings.list.services)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("department-media"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/departments/[slug]", params: { slug: "media" } });
  });

  it("empty departments: a calm card, not a dead end", async () => {
    loadDepartmentsIndex.mockResolvedValue({ ...INDEX, departments: [], services: [] });
    await show(<DepartmentsListScreen />);
    expect(await screen.findByTestId("empty-departments")).toBeTruthy();
    expect(screen.getByText(strings.list.emptyBody)).toBeTruthy();
  });

  it("API not on this Hub: coming soon, and Ministries on the website", async () => {
    loadDepartmentsIndex.mockResolvedValue({ departments: [], services: [], unavailable: true, servicesUnavailable: false, servicesError: false });
    await show(<DepartmentsListScreen />);
    expect(await screen.findByTestId("unavailable")).toBeTruthy();
    expect(screen.getByText(strings.common.comingSoon)).toBeTruthy();
    expect(screen.getByRole("button", { name: strings.common.openMinistries })).toBeTruthy();
    expect(screen.queryByText(/\/departments/)).toBeNull();
  });

  it("empty services stay distinct from a services error", async () => {
    loadDepartmentsIndex.mockResolvedValue({ ...INDEX, services: [] });
    await show(<DepartmentsListScreen />);
    expect(await screen.findByTestId("empty-services")).toBeTruthy();
    expect(screen.queryByText(strings.list.servicesErrorTitle)).toBeNull();
  });

  it("a services failure is not shown as an empty list", async () => {
    loadDepartmentsIndex.mockResolvedValue({ ...INDEX, services: [], servicesError: true });
    await show(<DepartmentsListScreen />);
    expect(await screen.findByText(strings.list.servicesErrorTitle)).toBeTruthy();
    expect(screen.queryByTestId("empty-services")).toBeNull();
  });

  it("shares the list through the system sheet", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    loadDepartmentsIndex.mockResolvedValue({ ...INDEX, services: [] });
    await show(<DepartmentsListScreen />);
    await fireEvent.press(await screen.findByTestId("share-departments"));
    expect(share).toHaveBeenCalled();
    share.mockRestore();
  });
});

describe("Department detail", () => {
  it("no quarterly goals yet: a clear fallback, plus the weekly team meeting on the website", async () => {
    loadDepartmentHome.mockResolvedValue({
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
    expect(screen.getByText(strings.detail.openMeeting)).toBeTruthy();
    expect(screen.queryByText(/L10|OKRs|Quarterly rocks/)).toBeNull();
  });

  it("budget-only access shows the budget, not empty quarterly goals", async () => {
    loadDepartmentHome.mockResolvedValue({
      department: { ...MEDIA, budgetOnly: true, access: { ...MEDIA.access, canSeeDepartmentDetail: false, canSeeBudget: true } },
      access: { ...MEDIA.access, canSeeDepartmentDetail: false, canSeeBudget: true },
      people: null,
      okrs: null,
      rocks: null,
      budget: { departmentSlug: "media", links: [{ projectId: "p1", name: "Outreach", budgetCents: 100000, spentCents: 25000, currency: "ZAR" }] },
    });
    await show(<DepartmentDetailScreen slug="media" />);
    expect(await screen.findByTestId("budget-p1")).toBeTruthy();
    expect(screen.queryByTestId("rocks-empty")).toBeNull();
    expect(screen.queryByText(strings.detail.rocksEmptyTitle)).toBeNull();
  });

  it("budget-only with no figures says the budget view is on the website", async () => {
    loadDepartmentHome.mockResolvedValue({
      department: { ...MEDIA, budgetOnly: true },
      access: { ...MEDIA.access, canSeeBudget: true, canSeeDepartmentDetail: false },
      people: null,
      okrs: null,
      rocks: [],
      budget: null,
    });
    await show(<DepartmentDetailScreen slug="media" />);
    expect(await screen.findByTestId("budget-website")).toBeTruthy();
    expect(screen.getByText(strings.detail.budgetEmptyTitle)).toBeTruthy();
    expect(screen.queryByTestId("rocks-empty")).toBeNull();
  });

  it("a missing slug is not the coming-soon state", async () => {
    const { ApiError } = jest.requireActual("@/lib/api") as typeof import("@/lib/api");
    loadDepartmentHome.mockRejectedValue(new ApiError("http", "x", 404));
    await show(<DepartmentDetailScreen slug="missing" />);
    expect(await screen.findByTestId("detail-missing")).toBeTruthy();
    expect(screen.getByText(strings.common.notFound)).toBeTruthy();
    expect(screen.queryByText(strings.common.comingSoon)).toBeNull();
  });

  it("keeps a weekly-meeting deep link on the detail screen", async () => {
    loadDepartmentHome.mockResolvedValue({
      department: MEDIA,
      access: MEDIA.access,
      people: [],
      okrs: null,
      rocks: [],
      budget: null,
    });
    await show(<DepartmentDetailScreen slug="media" rest={["l10"]} />);
    expect(await screen.findByTestId("meeting-deeplink")).toBeTruthy();
  });
});
