import type { Rating } from '../sim/config';
import type { WeatherKind } from '../sim/types';

const PATHS: Record<string, string> = {
  pause: 'M7 5h4v14H7zM14 5h4v14h-4z',
  play: 'M7 4.5v15l12-7.5z',
  run: 'M5 4c9 1 2 8 8 9s7 2 6 7M4 8l3-4 3 4',
  lift: 'M3 8l18-4M9 6.6V11M6 11h6v5H6zM6 16v3M12 16v3',
  lodge: 'M3 12l9-8 9 8M6 10v9h12v-9M10 19v-5h4v5',
  service: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 8a4 4 0 100 8 4 4 0 000-8z',
  slope: 'M3 19h18L3 7zM8 19v-5',
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  bolt: 'M13 2L5 13.5h6L10 22l9-12.500h-6.500z',
  lamp: 'M12 3v2M6 9h12l-2-4H8zM9 9v1.500a3 3 0 006 0V9M12 13.500V21M8 21h8',
  edges: 'M3 18L8 6l8-1 5 12-10 3zM8 6l3 14M16 5l-5 15M8 6l13 11',
  label: 'M3 5h11l6 7-6 7H3zM7 12h.01',
  money: 'M12 3v18M16.5 7.5C15.5 6 14 5.5 12 5.5c-2.5 0-4.5 1.2-4.5 3.2 0 4.6 9 2 9 6.6 0 2-2 3.2-4.5 3.2-2.2 0-4-.8-5-2.5',
  gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4.5v5M8 14.5v5',
  guests: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-4 3-6.5 6.5-6.5s6.5 2.5 6.5 6.5M16 4.5a3.5 3.5 0 010 6.5M18 14c2.2.8 3.5 3 3.5 6',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  help: 'M9 9a3 3 0 115 2.3c-1.2.9-2 1.5-2 3M12 18h.01',
  close: 'M6 6l12 12M18 6L6 18',
  star: 'M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z',
  smile: 'M12 3a9 9 0 100 18 9 9 0 000-18zM8.5 10h.01M15.5 10h.01M8 14c1 1.7 2.4 2.5 4 2.5s3-.8 4-2.5',
  shield: 'M12 3l7.5 3v5.5c0 4.5-3 7.7-7.5 9.5-4.5-1.8-7.5-5-7.5-9.5V6zM9 12l2.2 2.2L15.5 10',
  undo: 'M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-2',
  route: 'M5 20a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM19 9a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM7.5 17.5H14a3 3 0 003-3V9',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  door: 'M14 4H6v16h8M11 12h10M18 9l3 3-3 3',
  dice: 'M4 4h16v16H4zM8.5 8.5h.01M15.5 8.5h.01M8.5 15.5h.01M15.5 15.5h.01M12 12h.01',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  target: 'M12 5a7 7 0 100 14 7 7 0 000-14zM12 2v4M12 18v4M2 12h4M18 12h4',
};

export function Icon({ name, size = 18, fill = false }: { name: string; size?: number; fill?: boolean }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'}
      stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The trail sign: circle, square, diamond, double diamond. */
export function TrailMark({ rating, size = 14 }: { rating: Rating; size?: number }) {
  const label = ['Green circle', 'Blue square', 'Black diamond', 'Double black diamond'][rating];
  return (
    <svg class="mark" width={rating === 3 ? size * 1.7 : size} height={size} viewBox={rating === 3 ? '0 0 27 16' : '0 0 16 16'} role="img" aria-label={label}>
      {rating === 0 && <circle cx="8" cy="8" r="6.6" fill="#2f9e5b" stroke="#fff" stroke-width="1.4" />}
      {rating === 1 && <rect x="1.7" y="1.7" width="12.6" height="12.6" fill="#2176c7" stroke="#fff" stroke-width="1.4" />}
      {rating === 2 && <path d="M8 .9L15.1 8 8 15.1.9 8z" fill="#1b1f27" stroke="#fff" stroke-width="1.4" />}
      {rating === 3 && (
        <>
          <path d="M8 .9L15.1 8 8 15.1.9 8z" fill="#1b1f27" stroke="#fff" stroke-width="1.4" />
          <path d="M19 .9L26.1 8 19 15.1 11.9 8z" fill="#1b1f27" stroke="#fff" stroke-width="1.4" />
        </>
      )}
    </svg>
  );
}

export function WeatherIcon({ kind, size = 20 }: { kind: WeatherKind; size?: number }) {
  const sun = (
    <>
      <circle cx="12" cy="12" r="4.3" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
    </>
  );
  const cloud = <path d="M7 16a4 4 0 01.4-8 5.5 5.5 0 0110.3 1.5A3.3 3.3 0 0117.5 16z" />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {kind === 'sunny' && sun}
      {kind === 'cloudy' && cloud}
      {kind === 'snow' && (
        <>
          {cloud}
          <path d="M8 20h.01M12 20h.01M16 20h.01" stroke-width="2.6" />
        </>
      )}
      {kind === 'storm' && (
        <>
          {cloud}
          <path d="M7 19.5l10-1M9 22l9-1" />
        </>
      )}
      {kind === 'fog' && <path d="M4 8h13M7 12h13M4 16h14" />}
      {kind === 'thaw' && <path d="M12 4c3 4 5 6.5 5 9.5a5 5 0 01-10 0C7 10.5 9 8 12 4z" />}
    </svg>
  );
}

export function Stars({ value }: { value: number }) {
  return (
    <span class="stars" role="img" aria-label={`${value.toFixed(1)} of 5 stars`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span class="star" key={i}>
          <Icon name="star" size={14} fill />
          <span class="star-on" style={{ width: `${Math.max(0, Math.min(1, value - i)) * 100}%` }}>
            <Icon name="star" size={14} fill />
          </span>
        </span>
      ))}
    </span>
  );
}
