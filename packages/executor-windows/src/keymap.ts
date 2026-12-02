/**
 * Windows virtual-key codes for the keys voice-access needs.
 *
 * Values are Win32 virtual-key codes (Winuser.h) — stable across Windows
 * versions. Key names are the platform-neutral names the executor accepts
 * ("enter", "escape", "arrowleft", "f5", "a"…"z", "0"…"9", "win", …),
 * the same names the macOS executor uses where they overlap.
 * Unknown names resolve to null and the executor refuses the action
 * instead of pressing a wrong key.
 */

/** Friendly key name → Win32 virtual-key code. */
export const KEY_CODES: Readonly<Record<string, number>> = {
  // Control keys
  enter: 0x0d,
  return: 0x0d,
  escape: 0x1b,
  esc: 0x1b,
  tab: 0x09,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  insert: 0x2d,
  // Arrows
  arrowleft: 0x25,
  left: 0x25,
  arrowup: 0x26,
  up: 0x26,
  arrowright: 0x27,
  right: 0x27,
  arrowdown: 0x28,
  down: 0x28,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  // Windows / menu keys
  win: 0x5b,
  meta: 0x5b,
  cmd: 0x5b,
  menu: 0x5d,
  // Locks / misc
  capslock: 0x14,
  numlock: 0x90,
  scrolllock: 0x91,
  printscreen: 0x2c,
  pause: 0x13,
  // Function keys
  f1: 0x70,
  f2: 0x71,
  f3: 0x72,
  f4: 0x73,
  f5: 0x74,
  f6: 0x75,
  f7: 0x76,
  f8: 0x77,
  f9: 0x78,
  f10: 0x79,
  f11: 0x7a,
  f12: 0x7b,
  // Letters (VK codes are layout-independent for A–Z)
  a: 0x41,
  b: 0x42,
  c: 0x43,
  d: 0x44,
  e: 0x45,
  f: 0x46,
  g: 0x47,
  h: 0x48,
  i: 0x49,
  j: 0x4a,
  k: 0x4b,
  l: 0x4c,
  m: 0x4d,
  n: 0x4e,
  o: 0x4f,
  p: 0x50,
  q: 0x51,
  r: 0x52,
  s: 0x53,
  t: 0x54,
  u: 0x55,
  v: 0x56,
  w: 0x57,
  x: 0x58,
  y: 0x59,
  z: 0x5a,
  // Digits
  "0": 0x30,
  "1": 0x31,
  "2": 0x32,
  "3": 0x33,
  "4": 0x34,
  "5": 0x35,
  "6": 0x36,
  "7": 0x37,
  "8": 0x38,
  "9": 0x39,
  // Punctuation (US layout VK codes)
  ";": 0xba,
  "=": 0xbb,
  ",": 0xbc,
  "-": 0xbd,
  ".": 0xbe,
  "/": 0xbf,
  "`": 0xc0,
  "[": 0xdb,
  "\\": 0xdc,
  "]": 0xdd,
  "'": 0xde,
};

/** Platform-neutral modifier name → Win32 virtual-key code. */
export const MODIFIER_CODES: Readonly<Record<string, number>> = {
  // The shared `cmd` modifier means "the OS key": Command on macOS,
  // the Windows key on Windows.
  cmd: 0x5b,
  ctrl: 0x11,
  control: 0x11,
  alt: 0x12,
  shift: 0x10,
  // `fn` has no Windows equivalent — modifierVkFor returns null for it
  // and the executor refuses the action instead of guessing.
};

/** Resolve a key name to its Windows virtual-key code, or null if unknown. */
export function keyCodeFor(key: string): number | null {
  const code = KEY_CODES[key.toLowerCase()];
  return code === undefined ? null : code;
}

/**
 * Resolve a modifier name to its Windows virtual-key code.
 * Returns null for `fn` (no Windows equivalent) and for unknown names.
 */
export function modifierVkFor(modifier: string): number | null {
  const code = MODIFIER_CODES[modifier.toLowerCase()];
  return code === undefined ? null : code;
}
