// What everything in here is made of.
//
// One table, read three times: by the shader (as uniforms), by the baker (which
// needs to know what colour light comes back off each surface), and by the
// model, which refers to materials by name.
//
// `kind` picks the detail treatment in the surface shader:
//   0 painted steel: scratches, chips to primer and bare metal at worn edges
//   1 bare metal, brushed along u
//   4 wrinkle-finish enamel
//   5 moulded plastic, rubber, cable jacket
//   7 lacquer or Bakelite: dark dielectric under a clear coat
//
// `wet` is how much of the condensation in here has settled on it. She is a
// submarine in cloud, and everything cold in her sweats.
//
// Albedos are linear. Real paint is rarely under 0.03: a cabin built out of
// 0.02 blacks has no bounced light in it at all.

const M = [
  // name        albedo                 rough metal kind coat  scale wet
  ['navy',       [0.088, 0.120, 0.198], 0.46, 0, 0, 0.25, 3.0, 1.00],   // frames and walls
  ['navyDeep',   [0.036, 0.050, 0.088], 0.50, 0, 0, 0.15, 3.0, 0.60],   // recesses, back plates
  ['hull',       [0.044, 0.062, 0.112], 0.48, 0, 0, 0.20, 3.0, 0.80],   // the walls: close to their own lights, and mostly out of the picture
  ['housing',    [0.066, 0.094, 0.170], 0.40, 0, 0, 0.30, 4.0, 0.35],   // display cases
  ['black',      [0.020, 0.022, 0.028], 0.44, 0, 0, 0.25, 4.0, 0.30],   // hoods
  ['desk',       [0.012, 0.013, 0.016], 0.70, 0, 5, 0.00, 4.0, 0.00],
  ['gasket',     [0.018, 0.018, 0.020], 0.66, 0, 5, 0.00, 6.0, 0.00],
  ['orange',     [0.420, 0.108, 0.014], 0.42, 0, 0, 0.18, 5.0, 0.00],   // grab handles, collars
  ['green',      [0.205, 0.282, 0.198], 0.42, 0, 0, 0.25, 4.0, 0.20],   // the box behind the left display
  ['grey',       [0.270, 0.262, 0.240], 0.48, 0, 0, 0.10, 4.0, 0.20],   // the box behind the right one
  ['steelbox',   [0.080, 0.092, 0.120], 0.40, 0, 0, 0.20, 5.0, 0.30],
  ['gunmetal',   [0.230, 0.225, 0.220], 0.34, 1, 1, 0.00, 6.0, 0.00],   // bolts
  ['steel',      [0.470, 0.465, 0.455], 0.36, 1, 1, 0.00, 6.0, 0.00],
  ['chrome',     [0.660, 0.670, 0.690], 0.18, 1, 1, 0.00, 4.0, 0.00],
  ['alu',        [0.560, 0.565, 0.560], 0.38, 1, 1, 0.00, 4.0, 0.00],
  ['bakelite',   [0.022, 0.021, 0.022], 0.40, 0, 7, 0.80, 4.0, 0.00],   // the lever's grip
  ['rubber',     [0.026, 0.026, 0.028], 0.62, 0, 5, 0.00, 6.0, 0.00],
  ['cable',      [0.030, 0.030, 0.033], 0.50, 0, 5, 0.00, 6.0, 0.00],
  ['void',       [0.012, 0.012, 0.014], 0.95, 0, 5, 0.00, 2.0, 0.00],
  ['screen',     [0.014, 0.016, 0.016], 0.40, 0, 5, 0.00, 4.0, 0.00],   // instrument layer, for the baker
  ['lens',       [0.300, 0.220, 0.130], 0.30, 0, 7, 1.00, 4.0, 0.00],
  ['placard',    [0.150, 0.160, 0.150], 0.50, 0, 5, 0.00, 4.0, 0.00],
];

export const MATERIALS = M.map(([name, albedo, rough, metal, kind, coat, scale, wet], id) => ({ id, name, albedo, rough, metal, kind, coat, scale, wet }));
export const MAT = Object.fromEntries(MATERIALS.map((m) => [m.name, m.id]));

/** Diffuse reflectance the baker should use. Metal returns light too; it just
 *  does not return it diffusely, and at this resolution nobody can tell. */
export const bakeAlbedo = (m) => (m.metal ? m.albedo.map((c) => c * 0.62) : m.albedo);
