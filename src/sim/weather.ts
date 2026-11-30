import { SEASON_DAYS } from './config';
import type { Sim } from './sim';
import type { Weather, WeatherKind } from './types';

export const WEATHER_LABEL: Record<WeatherKind, string> = {
  sunny: 'Bluebird', cloudy: 'Overcast', snow: 'Snow', storm: 'Blizzard', fog: 'Fog', thaw: 'Thaw',
};

const NEXT: Record<WeatherKind, [WeatherKind, number][]> = {
  sunny: [['sunny', 46], ['cloudy', 34], ['snow', 12], ['fog', 5], ['thaw', 3]],
  cloudy: [['sunny', 24], ['cloudy', 24], ['snow', 38], ['storm', 8], ['fog', 6]],
  snow: [['sunny', 24], ['cloudy', 30], ['snow', 30], ['storm', 13], ['fog', 3]],
  storm: [['sunny', 30], ['cloudy', 34], ['snow', 34], ['storm', 2]],
  fog: [['sunny', 34], ['cloudy', 36], ['snow', 24], ['fog', 6]],
  thaw: [['sunny', 30], ['cloudy', 40], ['thaw', 18], ['snow', 12]],
};

export function rollWeather(sim: Sim, prev: WeatherKind, day: number): Weather {
  const rng = sim.rng;
  const f = ((day - 1) % SEASON_DAYS) / SEASON_DAYS;
  const spring = Math.max(0, (f - 0.7) / 0.3);
  const options = NEXT[prev].map(([k, w]): [WeatherKind, number] => {
    if (k === 'thaw') return [k, w + spring * 30];
    if (k === 'snow' || k === 'storm') return [k, w * (1 - spring * 0.4)];
    return [k, w];
  });
  const kind = rng.weighted(options, (o) => o[1])[0];
  // Cold mid-winter, mild at both ends.
  let temp = -4 - 6 * Math.sin(Math.min(1, f / 0.8) * Math.PI) + spring * 4 + rng.gauss() * 2;
  let wind = Math.max(0, 14 + rng.gauss() * 9);
  let snowfall = 0;
  if (kind === 'snow') snowfall = rng.range(6, 18);
  if (kind === 'storm') {
    snowfall = rng.range(18, 42);
    wind += rng.range(28, 50);
  }
  if (kind === 'thaw') temp = rng.range(2, 8);
  if (kind === 'sunny') temp += 1;
  if (snowfall > 0) temp = Math.min(temp, -1.5);
  return { kind, temp: Math.round(temp), wind: Math.round(wind), snowfall: Math.round(snowfall) };
}

export function rollForecast(sim: Sim, days: number): Weather[] {
  const out: Weather[] = [];
  let prev: WeatherKind = sim.state.weather.kind;
  for (let i = 0; i < days; i++) {
    const w = rollWeather(sim, prev, sim.state.day + 1 + i);
    out.push(w);
    prev = w.kind;
  }
  return out;
}

/** 1 in clear air, down to about 0.35 in fog and blizzards. */
export function visibility(kind: WeatherKind): number {
  switch (kind) {
    case 'sunny': return 1;
    case 'cloudy': return 0.92;
    case 'thaw': return 0.9;
    case 'snow': return 0.72;
    case 'fog': return 0.42;
    case 'storm': return 0.36;
  }
}
