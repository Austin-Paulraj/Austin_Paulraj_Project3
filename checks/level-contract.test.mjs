import { levelContract, programFor } from '../modules/level-contract.js';

let failed = 0;

function check(name, ok) {
  if (ok) {
    console.log(`pass ${name}`);
    return;
  }
  failed += 1;
  console.error(`fail ${name}`);
}

function only(list, expected) {
  return list.length === expected.length && expected.every((item) => list.includes(item));
}

const level0 = levelContract(0);
check('level 0 is unlit basic only', !level0.lit && only(level0.programs, ['basic']));
check('level 0 has no normal or stamp program', programFor(0, 'experimental') === 'basic');
check('level 0 shows both models', only(level0.models, ['spot', 'teapot']));

const level1 = levelContract(1);
check('level 1 is lit basic', level1.lit && only(level1.programs, ['basic']));
check('level 1 keeps Spot', level1.models.includes('spot'));
check('level 1 has no normals or stamps', !level1.normals && !level1.stamps);
check('level 1 can switch both lights', level1.controls.lightSwitches && !level1.controls.normals);

const level2 = levelContract(2);
check('level 2 stays on the basic program', programFor(2, 'normal') === 'basic');
check('level 2 is teapot only', only(level2.models, ['teapot']));
check('level 2 has material controls and no normal program', level2.controls.color && !level2.normals);

const level3 = levelContract(3);
check('level 3 names normal and experimental', only(level3.programs, ['normal', 'experimental']));
check('level 3 program follows the shader mode', programFor(3, 'normal') === 'normal' && programFor(3, 'experimental') === 'experimental');
check('level 3 does not enable stamps', !level3.stamps && !level3.controls.paint);
check('level 3 has no light controls', !level3.controls.lightsToggle && !level3.controls.lightSwitches && !level3.controls.lightDetails);

const level4 = levelContract(4);
check('level 4 selects the show program', only(level4.programs, ['show']) && programFor(4, 'normal') === 'show');
check('level 4 has no stamp channels or controls', !level4.stamps && !level4.reveal && !level4.undo && level4.clickChannels.length === 0);
check('level 4 enables no control groups', Object.values(level4.controls).every((enabled) => enabled === false));

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log('all level contract checks passed');
