import { Share } from "react-native";

import { shareText } from "../share";

describe("shareText", () => {
  it("opens the system share sheet with the title and message", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await expect(shareText({ title: "Youth Camp", message: "Youth Camp\nFri 4 Dec" })).resolves.toBe(true);
    expect(share).toHaveBeenCalledWith({ title: "Youth Camp", message: "Youth Camp\nFri 4 Dec" });
    share.mockRestore();
  });

  it("treats cancel and a missing share sheet as a quiet no", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    await expect(shareText({ title: "A", message: "B" })).resolves.toBe(false);
    share.mockRejectedValueOnce(new Error("unavailable"));
    await expect(shareText({ title: "A", message: "B" })).resolves.toBe(false);
    share.mockRestore();
  });
});
