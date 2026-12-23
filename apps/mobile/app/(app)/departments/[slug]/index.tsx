import { useLocalSearchParams } from "expo-router";

import DepartmentDetailScreen from "@/features/departments/screens/DepartmentDetailScreen";

export default function DepartmentRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <DepartmentDetailScreen slug={slug ?? ""} />;
}
