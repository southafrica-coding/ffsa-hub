import { useLocalSearchParams } from "expo-router";

import DepartmentDetailScreen from "@/features/departments/screens/DepartmentDetailScreen";

function asList(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

/** Deep links such as /departments/media/l10 keep the sub-path. */
export default function DepartmentRestRoute() {
  const { slug, rest } = useLocalSearchParams<{ slug: string; rest?: string | string[] }>();
  return <DepartmentDetailScreen slug={slug ?? ""} rest={asList(rest)} />;
}
