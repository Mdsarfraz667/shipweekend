import { GatePanel } from "@/components/gate";

/**
 * The GitHub experience check panel on /settings/profile (feature 3).
 * GatePanel reads the signed-in user and the stored gate result itself
 * (never calls GitHub while rendering) and renders its own section + h2.
 */
export function GateSlot() {
  return <GatePanel />;
}
