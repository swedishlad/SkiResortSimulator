import '@fontsource/barlow/400.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import { render } from 'preact';
import { Game, randomSeed } from './game';
import { World } from './render/world';
import { App } from './ui/App';
import { Labels } from './ui/labels';
import './ui/style.css';

const canvas = document.getElementById('scene') as HTMLCanvasElement;

function boot(): void {
  const asked = new URLSearchParams(location.search).get('seed');
  const world = new World(canvas);
  const game = new Game(world, asked || randomSeed());
  const labels = new Labels(game);
  render(<App game={game} />, document.getElementById('ui')!);
  document.getElementById('loading')?.remove();

  let last = performance.now();
  const loop = (now: number): void => {
    // A long gap (hidden tab, slow frame) should not fast-forward the resort.
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    game.frame(dt);
    labels.update();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
}

// Let the loading screen paint before the first mountain is generated.
setTimeout(() => {
  try {
    boot();
  } catch (err) {
    const el = document.getElementById('loading');
    if (el) el.textContent = 'This game needs WebGL 2. Try another browser or turn on hardware acceleration.';
    throw err;
  }
}, 40);
