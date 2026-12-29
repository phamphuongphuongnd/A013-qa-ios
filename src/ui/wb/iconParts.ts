/**
 * One shape of a generated drawing (assets/build/wb-icons.mjs): `d` its path, `p` how it is painted — `s` stroke 2 in the
 * icon colour, `f` soft fill (the colour at 20 %), `d` solid fill (dots) — and `t` an SVG transform of its group.
 */
export interface IconPart {
  d: string;
  p: 's' | 'f' | 'd';
  t?: string;
}
