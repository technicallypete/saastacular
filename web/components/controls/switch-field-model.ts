// OS005 (Plan r5; DESIGN R21): the pure model of the on/off Switch (controls/switch-field.tsx). The switch is one
// submit control inside its own native POST form: role="switch" reports the current state in aria-checked, and the
// button carries name="enabled" with the opposite value, so exactly one `enabled` field posts (the existing routes accept
// exactly one enabled field, on or off) and pressing it asks for the other state. Nothing here decides authority: the
// route re-reads and re-decides the write. No import, no effect: it loads in components and the stack-free unit test.

export const SWITCH_FIELD_NAME = "enabled" as const;
export const SWITCH_ON = "on" as const;
export const SWITCH_OFF = "off" as const;
export type SwitchValue = typeof SWITCH_ON | typeof SWITCH_OFF;

export type SwitchSubmission = Readonly<{
  // The one posted field: its name and the requested (opposite) value.
  name: typeof SWITCH_FIELD_NAME;
  value: SwitchValue;
  // The current state, as the aria-checked attribute value.
  ariaChecked: "true" | "false";
}>;

export function switchSubmission(checked: boolean): SwitchSubmission {
  return { name: SWITCH_FIELD_NAME, value: checked ? SWITCH_OFF : SWITCH_ON, ariaChecked: checked ? "true" : "false" };
}

// The state a posted value asks for (undefined for anything but exactly "on" or "off"; the route stays the authority).
export function requestedState(value: unknown): boolean | undefined {
  if (value === SWITCH_ON) return true;
  if (value === SWITCH_OFF) return false;
  return undefined;
}
