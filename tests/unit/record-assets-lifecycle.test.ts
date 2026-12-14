import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Group, Mesh, BoxGeometry, MeshBasicMaterial, Texture } from 'three';
import { shelf } from '../../src/content/ui/records/cases.js';

const hooks = vi.hoisted(() => ({ load: vi.fn(), loaderDispose: vi.fn(), formInit: vi.fn() }));

vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class { dispose() {} forceContextLoss() {} },
}));
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({ GLTFLoader: class {
  setMeshoptDecoder() { return this; }
  loadAsync = hooks.load;
} }));
vi.mock('three/addons/loaders/KTX2Loader.js', () => ({ KTX2Loader: class {
  setTranscoderPath() { return this; }
  setWorkerLimit() { return this; }
  detectSupport() { return this; }
  loadAsync = hooks.load;
  dispose = hooks.loaderDispose;
} }));
vi.mock('../../src/content/ui/records/optics.js', () => ({ optics: () => ({ lighting() {}, dispose() {} }) }));
vi.mock('../../src/content/ui/records/bindings.js', () => ({ dressing: () => ({ dispose() {} }) }));
vi.mock('../../src/content/ui/records/form-case.js', () => ({ formLibrary: () => ({ init: hooks.formInit, dispose() {} }) }));

const loads = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
const names = ['jewel.glb', 'hardware.glb', 'normal.ktx2', 'orm.ktx2', 'base.ktx2', 'detail.ktx2'];

function start() {
  const notify = vi.fn();
  const canvas = { hasAttribute: () => false, dataset: {} } as unknown as HTMLCanvasElement;
  return { instance: shelf(canvas, notify), notify };
}

function asset(name: string) {
  const texture = new Texture({ width: 8, height: 8 });
  if (name.endsWith('ktx2')) {
    return { value: texture, disposals: [vi.spyOn(texture, 'dispose')] };
  }
  const geometry = new BoxGeometry(), material = new MeshBasicMaterial();
  const scene = new Group();
  scene.add(new Mesh(geometry, material));
  return { value: { scene }, disposals: [vi.spyOn(geometry, 'dispose'), vi.spyOn(material, 'dispose')] };
}

beforeEach(() => {
  vi.clearAllMocks();
  loads.clear();
  hooks.load.mockImplementation((url: string) => {
    const load = Promise.withResolvers<unknown>();
    loads.set(url.split('/').at(-1)!, load);
    return load.promise;
  });
  vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => path } });
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => new EventTarget());
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('releases GLB and KTX2 assets resolved before and after one decode fails', async () => {
  const { instance, notify } = start();
  const fill = names.slice(0, 4).map(name => [name, asset(name)] as const);
  for (const [name, part] of fill.slice(0, 3)) loads.get(name)!.resolve(part.value);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  loads.get('base.ktx2')!.reject(new Error('decode failed'));
  await vi.waitFor(() => expect(notify).toHaveBeenCalledExactlyOnceWith('unavailable'));
  expect(hooks.loaderDispose).not.toHaveBeenCalled();
  for (const [, part] of fill.slice(0, 3)) {
    for (const dispose of part.disposals) expect(dispose).toHaveBeenCalledOnce();
  }
  instance.dispose();
  const late = asset('detail.ktx2');
  loads.get('orm.ktx2')!.resolve(fill[3][1].value);
  loads.get('detail.ktx2')!.resolve(late.value);
  await vi.waitFor(() => expect(hooks.loaderDispose).toHaveBeenCalledOnce());
  for (const dispose of [...fill[3][1].disposals, ...late.disposals]) expect(dispose).toHaveBeenCalledOnce();
  expect(hooks.formInit).not.toHaveBeenCalled();
});

it('discards a closed shelf’s late assets while a reopened shelf gets its own assets', async () => {
  const closed = start();
  const closingLoads = new Map(loads);
  closed.instance.dispose();
  const opened = start();
  const oldAssets = names.map(name => [name, asset(name)] as const);
  for (const [name, part] of oldAssets) closingLoads.get(name)!.resolve(part.value);
  await vi.waitFor(() => expect(hooks.loaderDispose).toHaveBeenCalledOnce());
  expect(hooks.formInit).not.toHaveBeenCalled();
  for (const [, part] of oldAssets) {
    for (const dispose of part.disposals) expect(dispose).toHaveBeenCalledOnce();
  }
  expect(closed.notify).not.toHaveBeenCalled();
  for (const name of names) loads.get(name)!.resolve(asset(name).value);
  await vi.waitFor(() => expect(hooks.formInit).toHaveBeenCalledOnce());
  expect(opened.notify).not.toHaveBeenCalled();
  opened.instance.dispose();
});
