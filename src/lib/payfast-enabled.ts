export function isPayfastEnabled(): boolean {
  const value = process.env.NEXT_PUBLIC_PAYFAST_ENABLED;
  return value !== "false" && value !== "0" && value !== "off";
}
