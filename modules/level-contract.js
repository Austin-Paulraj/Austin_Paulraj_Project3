// Shared level rules for the page and the node checks.
// ui.js and main.js both read this so a level cannot enable a later feature
// in the controls while the shader still selects something else.

const PROGRAMS = [
  ['basic'],
  ['basic'],
  ['basic'],
  ['normal', 'experimental'],
  ['show'],
];

export function levelContract(level) {
  const parsed = Number(level);
  const current = parsed === 0 || parsed === 1 || parsed === 2 || parsed === 3 || parsed === 4
    ? parsed
    : 1;
  return {
    level: current,
    programs: PROGRAMS[current].slice(),
    lit: current >= 1,
    models: current <= 1 ? ['spot', 'teapot'] : ['teapot'],
    normals: current === 3,
    stamps: false,
    reveal: false,
    undo: false,
    clickChannels: [],
    controls: {
      lightsToggle: current === 1 || current === 2,
      lightSwitches: current === 1 || current === 2,
      lightDetails: current === 2,
      color: current >= 2 && current < 4,
      normals: current === 3,
      shader: current === 3,
      bands: current === 3,
      paint: false,
      mouse: false,
      model: current <= 1,
      resetMaterials: current >= 2 && current < 4,
    },
  };
}

/** Program key for this level. Level 3 uses mode 'experimental' or 'normal'. */
export function programFor(level, mode) {
  const contract = levelContract(level);
  if (contract.level === 3) {
    return mode === 'experimental' ? 'experimental' : 'normal';
  }
  return contract.programs[0];
}
