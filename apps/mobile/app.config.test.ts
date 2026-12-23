import createConfig from "./app.config";

const CAMERA =
  "FFSA Hub uses the camera to scan ticket QR codes at event check-in, to photograph receipts for outreach expenses, to photograph a vehicle when you collect or return it, and to photograph your driver's licence or passport page.";
const PHOTOS =
  "FFSA Hub lets you choose a photo of a receipt, a vehicle, or your driver's licence or passport page to attach in the app.";
const FACE_ID = "FFSA Hub uses Face ID to unlock the app when you turn on Lock with Face ID.";

function pluginOptions(plugins: unknown, name: string): Record<string, unknown> {
  const entry = (plugins as unknown[]).find((plugin) =>
    Array.isArray(plugin) ? plugin[0] === name : plugin === name,
  );
  if (!Array.isArray(entry) || typeof entry[1] !== "object" || entry[1] === null) {
    throw new Error(`missing plugin options for ${name}`);
  }
  return entry[1] as Record<string, unknown>;
}

describe("iOS App Store config", () => {
  const config = createConfig({ config: {} } as Parameters<typeof createConfig>[0]);

  it("declares exempt encryption so App Store Connect skips the export prompt", () => {
    expect(config.ios?.config?.usesNonExemptEncryption).toBe(false);
  });

  it("uses clear Info.plist permission strings with no Expo placeholder text", () => {
    expect(config.ios?.infoPlist?.NSCameraUsageDescription).toBe(CAMERA);
    expect(config.ios?.infoPlist?.NSPhotoLibraryUsageDescription).toBe(PHOTOS);
    expect(config.ios?.infoPlist?.NSFaceIDUsageDescription).toBe(FACE_ID);

    for (const value of [CAMERA, PHOTOS, FACE_ID]) {
      expect(value).not.toMatch(/Allow \$\(PRODUCT_NAME\)/i);
      expect(value.length).toBeGreaterThan(40);
    }
  });

  it("keeps the camera, photo library and Face ID plugin strings in step with Info.plist", () => {
    expect(pluginOptions(config.plugins, "expo-camera").cameraPermission).toBe(CAMERA);
    expect(pluginOptions(config.plugins, "expo-image-picker").cameraPermission).toBe(CAMERA);
    expect(pluginOptions(config.plugins, "expo-image-picker").photosPermission).toBe(PHOTOS);
    expect(pluginOptions(config.plugins, "expo-local-authentication").faceIDPermission).toBe(FACE_ID);
    expect(pluginOptions(config.plugins, "expo-camera").microphonePermission).toBe(false);
    expect(pluginOptions(config.plugins, "expo-image-picker").microphonePermission).toBe(false);
  });
});
