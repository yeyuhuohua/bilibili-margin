import { afterEach, expect, it, vi } from 'vitest';
import { WatchHdrPlayback } from '../../src/content/ui/watch-hdr';

afterEach(() => vi.unstubAllGlobals());

function setup(architecture: string) {
  const rect = () => ({ left: 0, top: 0, width: 960, height: 540 });
  class Video extends EventTarget {
    isConnected = true; paused = true; readyState = 4;
    videoWidth = 1920; videoHeight = 1080;
    getBoundingClientRect = rect;
  }
  const canvas = { setAttribute: vi.fn(), remove: vi.fn(), getContext: () => ({
    configure: vi.fn(), unconfigure: vi.fn(), getConfiguration: () => ({ toneMapping: { mode: 'extended' } }),
    getCurrentTexture: () => ({ createView: vi.fn() }),
  }) };
  const wrap = { contains: () => true, getBoundingClientRect: rect, append: vi.fn(), dataset: {},
    classList: { add: vi.fn(), remove: vi.fn(), contains: () => false } };
  const gpu = Object.assign(new EventTarget(), {
    lost: new Promise(() => {}), destroy: vi.fn(), pushErrorScope: vi.fn(), popErrorScope: vi.fn(),
    limits: { maxTextureDimension2D: 8192 }, createShaderModule: vi.fn(),
    createRenderPipelineAsync: async () => ({ getBindGroupLayout: vi.fn() }),
    createBuffer: () => ({ destroy: vi.fn() }), createSampler: vi.fn(), createBindGroup: vi.fn(),
    createTexture: vi.fn(({size}) => ({width: size[0], height: size[1], createView: vi.fn(), destroy: vi.fn()})),
    importExternalTexture: vi.fn(), queue: { copyExternalImageToTexture: vi.fn(), writeBuffer: vi.fn(), submit: vi.fn() },
    createCommandEncoder: () => ({ finish: vi.fn(), beginRenderPass: () => ({
      setPipeline: vi.fn(), setBindGroup: vi.fn(), draw: vi.fn(), end: vi.fn(),
    }) }),
  });
  const make = vi.fn(async () => ({ width: 1920, height: 1080, close: vi.fn() }));
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({
    info: { vendor: 'amd', architecture }, requestDevice: async () => gpu,
  }) } });
  vi.stubGlobal('document', Object.assign(new EventTarget(), {createElement: () => canvas}));
  vi.stubGlobal('HTMLVideoElement', Video);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('getComputedStyle', () => ({}));
  vi.stubGlobal('GPUBufferUsage', { UNIFORM: 1, COPY_DST: 2 });
  vi.stubGlobal('GPUTextureUsage', { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 });
  vi.stubGlobal('createImageBitmap', make);
  const playback = new WatchHdrPlayback();
  const video = new Video();
  playback.sync(video as unknown as HTMLVideoElement, wrap as unknown as HTMLElement, true, 'standard');
  return { playback, gpu, video, make };
}

it('uploads RGB frames only on RDNA2, reuses the texture and closes stale bitmaps', async () => {
  const { playback, gpu, make, video } = setup('rdna-2');
  await vi.waitFor(() => expect(playback.gpuActive).toBe(true));
  expect(gpu.createShaderModule.mock.calls[0][0].code).toContain('textureSampleLevel(');
  expect(gpu.importExternalTexture).not.toHaveBeenCalled();
  const first = gpu.createTexture.mock.results[0].value;
  playback.refreshFrame();
  await vi.waitFor(() => expect(gpu.queue.submit).toHaveBeenCalledTimes(2));
  expect(gpu.createTexture).toHaveBeenCalledOnce();
  expect((await make.mock.results[1].value).close).toHaveBeenCalledOnce();
  make.mockResolvedValueOnce({ width: 1280, height: 720, close: vi.fn() });
  video.dispatchEvent(new Event('resize'));
  await vi.waitFor(() => expect(first.destroy).toHaveBeenCalledOnce());
  const final = gpu.createTexture.mock.results[1].value;
  playback.refreshFrame();
  playback.refreshFrame();
  playback.stop();
  expect(make).toHaveBeenCalledTimes(4);
  expect((await make.mock.results[3].value).close).toHaveBeenCalledOnce();
  expect(gpu.queue.copyExternalImageToTexture).toHaveBeenCalledTimes(3);
  expect(final.destroy).toHaveBeenCalledOnce();
});

it('preserves external textures for other adapters', async () => {
  const { playback, gpu, make } = setup('rdna-3');
  await vi.waitFor(() => expect(playback.gpuActive).toBe(true));
  expect(gpu.importExternalTexture).toHaveBeenCalledOnce();
  expect(make).not.toHaveBeenCalled();
  playback.stop();
});
