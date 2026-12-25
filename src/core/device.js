// What kind of machine this is, asked once.
//
// A phone or a tablet: no mouse to hover with, and a finger to point with. A
// laptop with a touch screen answers no, because its first pointer is a mouse;
// it still gets the touch controls the moment somebody touches it.
//
// `?handheld=1` and `?handheld=0` settle it by hand, for testing.

const asked = new URLSearchParams(globalThis.location ? location.search : '').get('handheld');

export const HANDHELD = asked !== null ? asked !== '0'
  : !!globalThis.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches;
