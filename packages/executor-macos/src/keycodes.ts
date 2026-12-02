/**
 * macOS virtual keycodes (CGKeyCode) and modifier flags (CGEventFlags).
 *
 * Values are from Apple's HIToolbox/Events.h — stable across macOS
 * versions. Only the keys voice-access needs are listed; add more from
 * Events.h (`kVK_ANSI_*`, `kVK_F1`…) when a new voice command needs one.
 *
 * Key names are the platform-neutral names the executor accepts
 * ("enter", "escape", "arrowleft", "f11", "a"…"z", "0"…"9", …).
 * Unknown names resolve to null and the executor refuses the action
 * instead of pressing a wrong key.
 */

export const KEY_CODES: Readonly<Record<string, number>> = {
  // Control keys
  enter: 36,
  return: 36,
  escape: 53,
  esc: 53,
  tab: 48,
  space: 49,
  backspace: 51,
  delete: 51,
  forward_delete: 117,
  // Arrows
  arrowleft: 123,
  left: 123,
  arrowright: 124,
  right: 124,
  arrowdown: 125,
  down: 125,
  arrowup: 126,
  up: 126,
  home: 115,
  end: 119,
  pageup: 116,
  pagedown: 121,
  // Function keys
  f1: 122,
  f2: 120,
  f3: 99,
  f4: 118,
  f5: 96,
  f6: 97,
  f7: 98,
  f8: 100,
  f9: 101,
  f10: 109,
  f11: 103,
  f12: 111,
  // Letters (ANSI layout)
  a: 0,
  s: 1,
  d: 2,
  f: 3,
  h: 4,
  g: 5,
  z: 6,
  x: 7,
  c: 8,
  v: 9,
  b: 11,
  q: 12,
  w: 13,
  e: 14,
  r: 15,
  y: 16,
  t: 17,
  // Digits and punctuation (ANSI layout)
  "1": 18,
  "2": 19,
  "3": 20,
  "4": 21,
  "6": 22,
  "5": 23,
  "=": 24,
  "9": 25,
  "7": 26,
  "-": 27,
  "8": 28,
  "0": 29,
  "]": 30,
  o: 31,
  u: 32,
  "[": 33,
  i: 34,
  p: 35,
  l: 37,
  j: 38,
  "'": 39,
  k: 40,
  ";": 41,
  "\\": 42,
  ",": 43,
  "/": 44,
  n: 45,
  m: 46,
  ".": 47,
  "`": 50,
};

/** CGEventFlags values (CGEvent.h). */
export const MODIFIER_FLAGS: Readonly<Record<string, number>> = {
  cmd: 0x100000, // kCGEventFlagMaskCommand
  command: 0x100000,
  shift: 0x20000, // kCGEventFlagMaskShift
  alt: 0x80000, // kCGEventFlagMaskAlternate
  option: 0x80000,
  ctrl: 0x40000, // kCGEventFlagMaskControl
  control: 0x40000,
  fn: 0x800000, // kCGEventFlagMaskSecondaryFn
};

/** Resolve a key name to its macOS keycode, or null when unknown. */
export function keyCodeFor(key: string): number | null {
  const code = KEY_CODES[key.toLowerCase()];
  return code === undefined ? null : code;
}

/** Combine modifier names into a CGEventFlags bitmask. */
export function flagsFor(modifiers: readonly string[]): number {
  let flags = 0;
  for (const m of modifiers) {
    flags |= MODIFIER_FLAGS[m.toLowerCase()] ?? 0;
  }
  return flags;
}
