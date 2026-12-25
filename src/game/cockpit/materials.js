// What everything in here is made of.
//
// One table, read three times: by the shader (as uniforms), by the baker (which
// needs to know what colour light comes back off each surface), and by the
// model, which refers to materials by name.
//
// `kind` picks the detail treatment in the surface shader:
//   0 painted steel, chips to primer and bare metal at worn edges
//   1 bare metal, brushed along u
//   2 leather            3 woven cloth / canvas
//   4 wrinkle-finish enamel (instrument panels)
//   5 moulded plastic, rubber, cable jacket
//   6 paper
//   7 lacquer or Bakelite: dark dielectric under a clear coat
//
// Albedos are linear and measured-ish: real paint is rarely under 0.04 or over
// 0.7, and an interior built out of 0.02 blacks has no bounce light in it at all.

const M = [
  // name        albedo                 rough metal kind coat  scale(detail repeats per metre)
  ['sage',       [0.300, 0.345, 0.292], 0.52, 0, 0, 0.00, 3.0],   // hull paint
  ['frame',      [0.115, 0.140, 0.138], 0.46, 0, 0, 0.00, 3.0],   // cast window frames
  ['crinkle',    [0.036, 0.038, 0.040], 0.60, 0, 4, 0.00, 7.0],   // instrument panel
  ['panel',      [0.098, 0.130, 0.132], 0.56, 0, 4, 0.00, 7.0],   // dash plates: the blue-green nobody can explain
  ['alu',        [0.610, 0.615, 0.605], 0.36, 1, 1, 0.00, 4.0],
  ['steel',      [0.470, 0.460, 0.440], 0.40, 1, 1, 0.00, 6.0],
  ['brass',      [0.640, 0.450, 0.200], 0.34, 1, 1, 0.00, 6.0],
  ['leather',    [0.135, 0.072, 0.042], 0.50, 0, 2, 0.00, 9.0],   // brow, yoke
  ['quilt',      [0.420, 0.365, 0.270], 0.88, 0, 3, 0.00, 14.0],  // insulation pads
  ['bakelite',   [0.030, 0.021, 0.017], 0.42, 0, 7, 0.90, 4.0],
  ['rubber',     [0.030, 0.030, 0.031], 0.74, 0, 5, 0.00, 6.0],
  ['cable',      [0.038, 0.038, 0.041], 0.55, 0, 5, 0.00, 6.0],
  ['wireRed',    [0.300, 0.034, 0.022], 0.50, 0, 5, 0.00, 6.0],
  ['wireOchre',  [0.440, 0.260, 0.050], 0.50, 0, 5, 0.00, 6.0],
  ['red',        [0.400, 0.034, 0.020], 0.38, 0, 0, 0.35, 4.0],   // guards, handles
  ['yellow',     [0.470, 0.285, 0.046], 0.44, 0, 0, 0.20, 4.0],
  ['paper',      [0.600, 0.545, 0.420], 0.92, 0, 6, 0.00, 5.0],
  ['cream',      [0.500, 0.450, 0.335], 0.40, 0, 7, 0.55, 4.0],   // old plastic knobs
  ['deck',       [0.075, 0.076, 0.074], 0.72, 0, 0, 0.00, 3.0],
  ['housing',    [0.190, 0.200, 0.188], 0.44, 0, 0, 0.10, 4.0],   // monitor case
  ['chrome',     [0.700, 0.700, 0.690], 0.16, 1, 1, 0.00, 4.0],
  ['webbing',    [0.105, 0.112, 0.085], 0.85, 0, 3, 0.00, 30.0],
  ['dial',       [0.020, 0.020, 0.021], 0.60, 0, 5, 0.00, 4.0],   // instrument layer, for the baker
  ['lens',       [0.200, 0.150, 0.120], 0.20, 0, 7, 1.00, 4.0],
  ['thread',     [0.520, 0.440, 0.300], 0.80, 0, 5, 0.00, 6.0],   // stitching
  ['void',       [0.012, 0.013, 0.015], 0.95, 0, 5, 0.00, 2.0],
  ['placard',    [0.055, 0.055, 0.054], 0.50, 0, 5, 0.00, 4.0],
];

export const MATERIALS = M.map(([name, albedo, rough, metal, kind, coat, scale], id) => ({ id, name, albedo, rough, metal, kind, coat, scale }));
export const MAT = Object.fromEntries(MATERIALS.map((m) => [m.name, m.id]));

/** Diffuse reflectance the baker should use. Metal returns light too; it just
 *  does not return it diffusely, and at this resolution nobody can tell. */
export const bakeAlbedo = (m) => (m.metal ? m.albedo.map((c) => c * 0.62) : m.albedo);
