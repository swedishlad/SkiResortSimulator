import type { Game } from '../game';
import type { Rating } from '../sim/config';
import { outages } from './power';

interface Label {
  el: HTMLButtonElement;
  key: string;
  x: number;
  y: number;
  z: number;
}

const MARKS: Record<Rating, string> = {
  0: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#2f9e5b"/></svg>',
  1: '<svg viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" fill="#2176c7"/></svg>',
  2: '<svg viewBox="0 0 16 16"><path d="M8 0l8 8-8 8-8-8z" fill="#1b1f27"/></svg>',
  3: '<svg viewBox="0 0 28 16" style="width:22px"><path d="M8 0l8 8-8 8-8-8zM20 0l8 8-8 8-8-8z" fill="#1b1f27"/></svg>',
};

/** Trail and lift names that follow the mountain. Moved every frame, so plain DOM rather than components. */
export class Labels {
  private root = document.createElement('div');
  private items = new Map<string, Label>();

  constructor(private game: Game) {
    this.root.className = 'labels';
    document.body.insertBefore(this.root, document.getElementById('ui'));
  }

  update(): void {
    const g = this.game;
    const show = g.labels && g.screen === 'game';
    this.root.style.display = show ? '' : 'none';
    if (!show) return;
    const alive = new Set<string>();
    const surface = g.world.terrain.surface;
    for (const run of g.sim.state.runs) {
      const id = `r${run.id}`;
      alive.add(id);
      const info = g.sim.net.runs.get(run.id)!;
      const open = g.sim.runOpen(run, info);
      const p = info.path[Math.floor(info.path.length * 0.45)];
      this.put(id, `${run.name}|${run.rating}|${open}`, p.x, surface(p.x, p.z) + 6, p.z, (el) => {
        el.className = `label run ${open ? '' : 'closed'}`;
        el.innerHTML = MARKS[run.rating];
        el.append(run.name);
        el.onclick = () => g.select({ kind: 'run', id: run.id });
      });
    }
    for (const lift of g.sim.state.lifts) {
      const id = `l${lift.id}`;
      alive.add(id);
      const down = lift.broken > 0 || lift.windHold || !lift.open;
      const line = g.world.lifts.line(lift.id);
      const mx = (lift.base.x + lift.top.x) / 2;
      const mz = (lift.base.z + lift.top.z) / 2;
      this.put(id, `${lift.name}|${down}|${lift.type}`, mx, line ? line.y(line.length / 2) + 5 : surface(mx, mz) + 14, mz, (el) => {
        el.className = `label lift ${down ? 'closed' : ''}`;
        el.textContent = lift.name;
        el.onclick = () => g.select({ kind: 'lift', id: lift.id });
      });
    }
    for (const o of outages(g)) {
      const id = `o${o.key}`;
      alive.add(id);
      this.put(id, 'out', o.focus.x, surface(o.focus.x, o.focus.z) + 17, o.focus.z, (el) => {
        el.className = 'label outage';
        el.title = `${o.text} has no power`;
        el.innerHTML = '<svg viewBox="0 0 24 24"><path d="M13 2L5 13.5h6L10 22l9-12.5h-6.5z" fill="currentColor"/></svg>';
        el.onclick = () => g.openPanel('power');
      });
    }
    for (const [id, item] of this.items) {
      if (!alive.has(id)) {
        item.el.remove();
        this.items.delete(id);
        continue;
      }
      const p = g.world.project(item.x, item.y, item.z);
      item.el.style.display = p.visible ? '' : 'none';
      if (p.visible) item.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }

  private put(id: string, key: string, x: number, y: number, z: number, fill: (el: HTMLButtonElement) => void): void {
    let item = this.items.get(id);
    if (!item) {
      const el = document.createElement('button');
      el.tabIndex = -1;
      this.root.append(el);
      item = { el, key: '', x, y, z };
      this.items.set(id, item);
    }
    item.x = x;
    item.y = y;
    item.z = z;
    if (item.key !== key) {
      item.key = key;
      fill(item.el);
    }
  }
}
