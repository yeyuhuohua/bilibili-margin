import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULTS } from '../../src/shared/settings';
import { BackgroundLayer, compressImage } from '../../src/content/bg/background';
import { GateFlow } from '../../src/content/bg/gate';
import { WatchHdrController } from '../../src/content/ui/watch-hdr';

vi.mock('../../src/content/motion', () => ({ reducedMotion: () => false, onMotionChange: vi.fn() }));
vi.mock('../../src/content/dom', () => ({ h: (tag: string) => document.createElement(tag) }));
vi.mock('../../src/content/bg/program', () => ({
  setupQuad: vi.fn(), ShaderProgram: class { bind() {} draw() {} },
}));
const flux = vi.hoisted(() => ({ start: vi.fn(), dispose: vi.fn(), render: vi.fn() }));
vi.mock('../../src/content/bg/flux/index', () => ({ FluxField: class {
  ready = true;
  start = flux.start;
  dispose = flux.dispose;
  render = flux.render;
} }));

const gl = { getExtension: () => null, getParameter: () => 'GPU', viewport: vi.fn(), deleteProgram: vi.fn() };
const context = vi.fn();
let win: EventTarget;
beforeEach(() => {
  vi.clearAllMocks();
  win = new EventTarget();
  vi.stubGlobal('window', Object.assign(win, { setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args) }));
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('innerWidth', 640);
  vi.stubGlobal('innerHeight', 480);
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('chrome', { storage: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() }, local: { get: async () => ({}) } },
    runtime: { getURL: () => './flux/index' } });
  context.mockReturnValue(gl);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { createElement: () => Object.assign(new EventTarget(), {
    dataset: {}, style: { setProperty: vi.fn() }, getContext: context, append: vi.fn(),
    remove: vi.fn(), removeAttribute: vi.fn(), toggleAttribute: vi.fn(), insertBefore: vi.fn(),
    getBoundingClientRect: () => ({ width: 640, height: 480 }),
  }) }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('reads the persisted shader thumbnails only on first use', async () => {
  const getItem = vi.fn(() => JSON.stringify({ 'silk:light': 'data:image/jpeg;base64,fixture' }));
  vi.stubGlobal('localStorage', { getItem });
  const { cachedThumb } = await vi.importActual<typeof import('../../src/content/bg/program')>('../../src/content/bg/program');
  expect(getItem).not.toHaveBeenCalled();
  expect(cachedThumb('silk', 'light')).toBe('data:image/jpeg;base64,fixture');
  expect(cachedThumb('silk', 'dark')).toBeNull();
  expect(getItem).toHaveBeenCalledExactlyOnceWith('margin:thumbs:v2');
});

it('does not schedule shader frames after WebGL initialization fails', async () => {
  context.mockReturnValue(null);
  const layer = new BackgroundLayer();
  await layer.apply({ ...DEFAULTS.bg, mode: 'fixed', shader: 'gate' }, 'light');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(layer.el.dataset.mode).toBe('off');
  expect(requestAnimationFrame).not.toHaveBeenCalled();
});

it('stops frames after losing the WebGL context and resumes on restoration', async () => {
  const create = vi.spyOn(document, 'createElement');
  const layer = new BackgroundLayer();
  const canvas = create.mock.results[create.mock.calls.findIndex(([tag]) => tag === 'canvas')].value;
  await layer.apply({ ...DEFAULTS.bg, mode: 'fixed', shader: 'silk' }, 'light');
  expect(requestAnimationFrame).toHaveBeenCalledOnce();
  canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
  expect(layer.el.dataset.mode).toBe('off');
  expect(requestAnimationFrame).toHaveBeenCalledOnce();
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  expect(layer.el.dataset.mode).toBe('fixed');
  expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
});

it('pauses background frames while cached and permanently releases the layer on page disposal', async () => {
  const layer = new BackgroundLayer();
  const cfg = { ...DEFAULTS.bg, mode: 'fixed', shader: 'silk' } as const;
  const pageEvent = (name: string) => win.dispatchEvent(Object.assign(new Event(name), { persisted: true }));
  await layer.apply(cfg, 'light');
  pageEvent('pagehide');
  expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(requestAnimationFrame).toHaveBeenCalledOnce();
  pageEvent('pageshow');
  expect(requestAnimationFrame).toHaveBeenCalledTimes(2);

  document.dispatchEvent(new Event('margin:page-dispose'));
  expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledWith(
    vi.mocked(chrome.storage.onChanged.addListener).mock.calls[0][0]);
  document.dispatchEvent(new Event('visibilitychange'));
  await layer.apply(cfg, 'dark');
  expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
  expect(layer.shader).toBeNull();
});

it('cancels both lens and loop frames and ignores late callbacks across page transitions', async () => {
  const callbacks: FrameRequestCallback[] = [];
  vi.mocked(requestAnimationFrame).mockImplementation(callback => callbacks.push(callback));
  const layer = new BackgroundLayer();
  const attributes = new Set<string>();
  const lens = document.createElement('div');
  lens.toggleAttribute = (name, force) => force ? !!attributes.add(name) : (attributes.delete(name), false);
  lens.hasAttribute = name => attributes.has(name);
  const cfg = { ...DEFAULTS.bg, mode: 'fixed', shader: 'silk' } as const;
  await layer.apply(cfg, 'light');
  layer.setLens(lens);
  expect(lens.hasAttribute('data-lens')).toBe(true);
  const draw = vi.spyOn(layer as unknown as { draw: FrameRequestCallback }, 'draw').mockImplementation(() => {});
  const transition = (name: string) => win.dispatchEvent(Object.assign(new Event(name), { persisted: true }));

  layer.redraw();
  expect(callbacks).toHaveLength(2);
  transition('pagehide');
  expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
  expect(cancelAnimationFrame).toHaveBeenCalledWith(2);
  callbacks[0](50);
  callbacks[1](50);
  layer.redraw();
  expect(callbacks).toHaveLength(2);
  expect(draw).not.toHaveBeenCalled();

  transition('pageshow');
  layer.redraw();
  expect(callbacks).toHaveLength(4);
  callbacks[0](55);
  callbacks[1](55);
  layer.redraw();
  expect(callbacks).toHaveLength(4);
  expect(draw).not.toHaveBeenCalled();

  document.dispatchEvent(new Event('margin:page-dispose'));
  expect(cancelAnimationFrame).toHaveBeenCalledWith(3);
  expect(cancelAnimationFrame).toHaveBeenCalledWith(4);
  callbacks[2](60);
  callbacks[3](60);
  layer.redraw();
  expect(callbacks).toHaveLength(4);
  expect(draw).not.toHaveBeenCalled();
});

it.each([false, true])('releases the uploaded bitmap when canvas encoding fails=%s', async fail => {
  const bitmap = { width: 120, height: 240, close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  context.mockReturnValue({ drawImage: vi.fn() });
  vi.spyOn(document, 'createElement').mockReturnValue({
    getContext: context,
    toDataURL: () => {
      if (fail) throw new Error('encode failed');
      return 'data:image/jpeg;base64,fixture';
    },
  } as unknown as HTMLCanvasElement);
  const upload = compressImage(new File(['fixture'], 'background.png'));
  if (fail) await expect(upload).rejects.toThrow('encode failed');
  else await expect(upload).resolves.toBe('data:image/jpeg;base64,fixture');
  expect(bitmap.close).toHaveBeenCalledOnce();
});

it.each(['image', 'off'] as const)('unbinds Gate clicks in %s mode and rebinds once on return', async mode => {
  vi.spyOn(GateFlow.prototype, 'render').mockImplementation(() => {});
  vi.spyOn(GateFlow.prototype, 'resize').mockImplementation(() => {});
  const explode = vi.spyOn(GateFlow.prototype, 'explode');
  const dispose = vi.spyOn(GateFlow.prototype, 'dispose');
  const layer = new BackgroundLayer();
  const cfg = { ...DEFAULTS.bg, mode: 'fixed', shader: 'gate' } as const;
  const click = () => win.dispatchEvent(Object.assign(new Event('pointerdown'), { isPrimary: true }));
  await layer.apply(cfg, 'light');
  click();
  expect(explode).toHaveBeenCalledTimes(1);
  const unbind = vi.spyOn(win, 'removeEventListener');
  await layer.apply({ ...cfg, mode }, 'light');
  click();
  expect(explode).toHaveBeenCalledTimes(1);
  expect(unbind).toHaveBeenCalledWith('pointerdown', expect.any(Function));
  expect(dispose).toHaveBeenCalledOnce();
  await layer.apply(cfg, 'light');
  click();
  expect(explode).toHaveBeenCalledTimes(2);
});

it('disposes a pending Flux field without installing it over a newer Flux field', async () => {
  vi.stubGlobal('navigator', { gpu: {} });
  let resolve!: (ok: boolean) => void;
  flux.start.mockImplementationOnce(() => new Promise<boolean>(done => { resolve = done; }))
    .mockResolvedValueOnce(true);
  const layer = new BackgroundLayer();
  const cfg = { ...DEFAULTS.bg, mode: 'fixed', shader: 'flux' } as const;
  await layer.apply(cfg, 'light');
  await vi.waitFor(() => expect(flux.start).toHaveBeenCalledTimes(1), { timeout: 5000 });
  await layer.apply({ ...cfg, mode: 'off' }, 'light');
  expect(flux.dispose).toHaveBeenCalledOnce();
  await layer.apply(cfg, 'dark');
  await vi.waitFor(() => expect(flux.render).toHaveBeenCalledOnce(), { timeout: 5000 });
  resolve(true);
  await Promise.resolve();
  expect(flux.render).toHaveBeenCalledOnce();
  expect(flux.start).toHaveBeenCalledTimes(2);
});

it('retries a lost HDR device twice for the active video, then keeps the CSS fallback', async () => {
  vi.useFakeTimers();
  let lose!: (info: { reason: string }) => void;
  const device = () => Object.assign(new EventTarget(), {
    lost: new Promise(done => { lose = done; }), destroy: vi.fn(), pushErrorScope: vi.fn(),
    popErrorScope: () => new Promise(() => {}),
  });
  const requestDevice = vi.fn(async () => device());
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ requestDevice }) } });
  const classes = new Set<string>();
  const wrap = { dataset: {}, classList: { add: (c: string) => classes.add(c),
    remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) } };
  const player = { closest: () => null, querySelector: () => null };
  class Video {
    isConnected = true;
    closest(selector: string) { return selector === '.bpx-player-container' ? player : wrap; }
  }
  vi.stubGlobal('HTMLVideoElement', Video);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { createElement: () => ({
    setAttribute: vi.fn(), getContext: () => ({ configure: vi.fn(), unconfigure: vi.fn() }),
  }) }));
  const video = new Video() as unknown as HTMLVideoElement;
  const hdr = new WatchHdrController({ ...DEFAULTS, hdrEnhance: true }, vi.fn());
  hdr.sync(video);
  await vi.advanceTimersByTimeAsync(0);
  for (let attempt = 1; attempt <= 3; attempt++) {
    expect(requestDevice).toHaveBeenCalledTimes(attempt);
    lose({ reason: 'unknown' });
    await vi.advanceTimersByTimeAsync(0);
    expect(classes.has('m-hdr-fallback')).toBe(true);
    hdr.sync(video);
    expect(requestDevice).toHaveBeenCalledTimes(attempt);
    await vi.advanceTimersByTimeAsync(5000);
  }
  hdr.sync(video);
  await vi.advanceTimersByTimeAsync(5000);
  expect(requestDevice).toHaveBeenCalledTimes(3);
  document.dispatchEvent(new Event('margin:page-dispose'));
  expect(classes.has('m-hdr-fallback')).toBe(false);
  hdr.sync(video);
  win.dispatchEvent(new Event('pageshow'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(requestDevice).toHaveBeenCalledTimes(3);
  expect(classes.has('m-hdr-fallback')).toBe(false);
});
