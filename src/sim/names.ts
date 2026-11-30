import type { Rng } from './rng';

const PEAK_FIRST = ['Mount', 'Mount', 'Mount', 'Mont', 'Pic', 'Big', 'Old'];
const PEAK_NAMES = [
  'Halvard', 'Corrie', 'Ashdown', 'Tamarack', 'Ravensgate', 'Solberg', 'Kestrel', 'Fairweather', 'Ansel',
  'Brightwater', 'Lindqvist', 'Marrow', 'Orrin', 'Sable', 'Thornback', 'Winterley', 'Caldera', 'Ember', 'Larkspur',
  'Northing', 'Stellan', 'Vesper', 'Granite', 'Juniper', 'Hollis', 'Birchard', 'Elk Tooth', 'Torrin', 'Maren',
];

const RUN_NAMES: string[][] = [
  [
    'Easy Street', 'Meadow Lane', 'Morning Glide', 'Cocoa Trail', 'First Tracks', 'Snowshoe', 'Wren Way', 'Homeward',
    'Sundial', 'Porridge', 'Lullaby', 'Dawdle', 'Mitten', 'Long Way Home',
  ],
  [
    'Timberline', 'Foxglove', 'Switchback', 'Highwire', 'Cinder Cut', 'Bluejay', 'Half Moon', 'Riverbend', 'Two Pines',
    'Lantern', 'Sawmill', 'Juniper Run', 'Stagecoach', 'Weathervane', 'Copperline',
  ],
  [
    'Widow Pine', 'Plunge Line', 'Cold Iron', 'Ravens Drop', 'Crosscut', 'Hammerfall', 'North Wall', 'Nightjar',
    'Axe Handle', 'Steep Thrills', 'Blackthorn', 'Fault Line', 'Gravel Tooth', 'Wolverine', 'Anvil',
  ],
  [
    'The Coffin', 'No Return', 'Last Rites', 'Vertigo', 'Cathedral Chute', 'Freefall', 'Devils Staircase',
    'Glass Throat', 'Dead Reckoning', 'Avalanche Alley', 'Icarus', 'Oblivion', 'Broken Compass', 'Thin Air',
  ],
];

const LIFT_NAMES = [
  'Pioneer', 'Summit', 'Eagle', 'Ridgeline', 'Alpenglow', 'Northstar', 'Cascade', 'Bluebird', 'Outlook', 'Powderhorn',
  'Larch', 'Beacon', 'Condor', 'Panorama', 'Frontier', 'Silverline', 'Moraine', 'Glacier', 'Aurora', 'Sentinel',
];

const GUEST_FIRST = [
  'Ada', 'Ben', 'Cleo', 'Dan', 'Elin', 'Finn', 'Greta', 'Hugo', 'Iris', 'Jonas', 'Kaia', 'Leo', 'Maya', 'Nils',
  'Olive', 'Pia', 'Quinn', 'Rosa', 'Sven', 'Tess', 'Uma', 'Viktor', 'Wendy', 'Yara', 'Zane', 'Amara', 'Bo', 'Cyrus',
  'Dalia', 'Emil', 'Freya', 'Goran', 'Hana', 'Idris', 'June', 'Kofi', 'Lin', 'Marek', 'Noor', 'Otto',
];
const GUEST_LAST = 'ABCDEFGHJKLMNPRSTVWYZ';

export function peakName(rng: Rng): string {
  return `${rng.pick(PEAK_FIRST)} ${rng.pick(PEAK_NAMES)}`;
}

function firstUnused(pool: readonly string[], used: ReadonlySet<string>, rng: Rng): string {
  const free = pool.filter((n) => !used.has(n));
  if (free.length > 0) return rng.pick(free);
  for (let i = 2; ; i++) {
    const name = `${rng.pick(pool)} ${i}`;
    if (!used.has(name)) return name;
  }
}

export function runName(rating: number, used: ReadonlySet<string>, rng: Rng): string {
  return firstUnused(RUN_NAMES[rating], used, rng);
}

export function liftName(used: ReadonlySet<string>, rng: Rng): string {
  return firstUnused(LIFT_NAMES, used, rng);
}

export function guestName(id: number): string {
  return `${GUEST_FIRST[(id * 7) % GUEST_FIRST.length]} ${GUEST_LAST[(id * 5 + 3) % GUEST_LAST.length]}.`;
}
