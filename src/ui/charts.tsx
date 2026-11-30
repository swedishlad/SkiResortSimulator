import { useState } from 'preact/hooks';
import { shortMoney } from '../game';

interface Point {
  label: string;
  value: number;
}

const W = 320;
const H = 108;
const PAD = { l: 4, r: 4, t: 10, b: 16 };

/** Daily amounts around a zero line. Losses change both colour and direction. */
export function BarChart({ points, title }: { points: Point[]; title: string }) {
  const [hover, setHover] = useState(-1);
  if (points.length < 2) return <p class="muted small">The chart appears after two days of trading.</p>;
  const max = Math.max(1, ...points.map((p) => p.value));
  const min = Math.min(0, ...points.map((p) => p.value));
  const span = max - min || 1;
  const y = (v: number) => PAD.t + ((max - v) / span) * (H - PAD.t - PAD.b);
  const step = (W - PAD.l - PAD.r) / points.length;
  const bw = Math.max(2, Math.min(18, step - 2));
  const shown = hover >= 0 && hover < points.length ? points[hover] : points[points.length - 1];
  return (
    <figure class="chart">
      <figcaption>
        <span>{title}</span>
        <b>{shown.label}: {shortMoney(shown.value)}</b>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, ${points.length} days`} onPointerLeave={() => setHover(-1)}>
        {points.map((p, i) => (
          <g key={i}>
            <rect
              x={PAD.l + i * step + (step - bw) / 2} y={y(Math.max(0, p.value))} width={bw}
              height={Math.max(1, Math.abs(y(p.value) - y(0)))} rx={Math.min(3, bw / 2)}
              fill={p.value < 0 ? 'var(--loss)' : 'var(--series)'} opacity={hover < 0 || hover === i ? 1 : 0.45}
            />
            <rect x={PAD.l + i * step} y="0" width={step} height={H} fill="transparent" onPointerEnter={() => setHover(i)} />
          </g>
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--rule)" stroke-width="1" />
        <text x={PAD.l} y={H - 3}>{points[0].label}</text>
        <text x={W - PAD.r} y={H - 3} text-anchor="end">{points[points.length - 1].label}</text>
      </svg>
    </figure>
  );
}

export function LineChart({ points, title, format }: { points: Point[]; title: string; format: (v: number) => string }) {
  const [hover, setHover] = useState(-1);
  if (points.length < 2) return null;
  const max = Math.max(1, ...points.map((p) => p.value)) * 1.08;
  const inner = W - PAD.l - PAD.r - 8;
  const x = (i: number) => PAD.l + 4 + (i / (points.length - 1)) * inner;
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  const at = hover >= 0 && hover < points.length ? hover : points.length - 1;
  return (
    <figure class="chart">
      <figcaption>
        <span>{title}</span>
        <b>{points[at].label}: {format(points[at].value)}</b>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, ${points.length} days`} onPointerLeave={() => setHover(-1)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const f = ((e.clientX - box.left) / box.width) * W;
          setHover(Math.max(0, Math.min(points.length - 1, Math.round(((f - PAD.l - 4) / inner) * (points.length - 1)))));
        }}
      >
        <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--rule)" stroke-width="1" />
        {hover >= 0 && <line x1={x(at)} x2={x(at)} y1={PAD.t - 4} y2={y(0)} stroke="var(--rule)" stroke-width="1" />}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round" />
        <circle cx={x(at)} cy={y(points[at].value)} r="4.5" fill="var(--series)" stroke="var(--paper)" stroke-width="2" />
        <text x={PAD.l} y={H - 3}>{points[0].label}</text>
        <text x={W - PAD.r} y={H - 3} text-anchor="end">{points[points.length - 1].label}</text>
      </svg>
    </figure>
  );
}

/** A labelled 0-100 bar. The number carries the status as well as the colour. */
export function Meter({ label, value, note, invert }: { label: string; value: number; note?: string; invert?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  const good = invert ? 100 - v : v;
  const tone = good >= 65 ? 'good' : good >= 40 ? 'warn' : 'bad';
  return (
    <div class="meter">
      <div class="meter-top">
        <span>{label}</span>
        <b>{note ?? Math.round(v)}</b>
      </div>
      <div class="meter-track">
        <div class={`meter-fill ${tone}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}
