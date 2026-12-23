import { Stack } from "expo-router";

import { useTheme } from "@/theme/use-theme";

export const unstable_settings = { anchor: "index" };

// Departments & Services: a hidden route of the signed-in tabs, opened from
// the Home shortcut. Screens draw their own header.
export default function DepartmentsLayout() {
  const { colors } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
