import type { Force } from '../../core/tunnel/tunnel.ts';
import { wallsOf } from '../../core/tunnel/walls.ts';
import { GpuTunnel } from './gpuTunnel.ts';
import pictureCode from './picture.wgsl?raw';

type Point = readonly [x: number, y: number];

export type What = 'swirls' | 'speed' | 'pressure';
const WHATS: readonly What[] = ['swirls', 'speed', 'pressure'];

/** Size of the tunnel in chords. The leading edge is this far from the inlet. */
export const TUNNEL = { length: 5, height: 2.5, nose: 1.25 };
/** The last part of it calms the air down, in chords. */
const CALMING = 0.6;
/** Airfoils turn around a quarter of the chord. */
export const PIVOT = 0.25;
/** Cells along the chord, from the best. A card that cannot keep up gets the next one. */
const CHORDS = [192, 128, 96];
/** Speed of the wind in cells per step. Around a stalled airfoil the air is four times faster, and 0.2 is safe for sure. */
export const WIND = 0.06;
/** Steps in one picture, and the least with which it is still worth watching. */
const [MOST_STEPS, LEAST_STEPS] = [32, 10];
/** Milliseconds of work in one picture. The rest of a sixtieth of a second is for the page. */
const BUDGET = 11;
/** The airfoil turns so fast that its ends move by this part of the wind. */
const TURNING = 0.15;
/** Lines of smoke and pieces in each of them. */
const SMOKE = { lanes: 44, perLane: 1100 };

export interface Colors {
  low: string;
  middle: string;
  high: string;
  smoke: string;
}

export interface Reading {
  /** Chords of air that passed since the start. */
  time: number;
  cl: number;
  cd: number;
}

export const hasTunnel = (): boolean => 'gpu' in navigator;

/** Outline of the airfoil in the grid, nose up for a positive angle. */
export function placed(outline: readonly Point[], alpha: number, chord: number): Point[] {
  const [cos, sin] = [Math.cos(alpha), Math.sin(alpha)];
  const x0 = (TUNNEL.nose + PIVOT) * chord;
  const y0 = (TUNNEL.height * chord - 1) / 2;
  return outline.map(([x, z]) => {
    const along = (x - PIVOT) * chord;
    const up = z * chord;
    return [x0 + along * cos + up * sin, y0 - along * sin + up * cos];
  });
}

/** Color from a style as four numbers from 0 to 1. */
function rgba(color: string, alpha = 1): number[] {
  const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((value) => (value / 255) * alpha).concat(alpha);
}

/** The running tunnel on a canvas: moves the air, draws it and reads the forces. */
export class TunnelView {
  /** Degrees do not jump, the airfoil turns to this angle at a speed the air can follow. */
  wanted = 0;
  what: What = 'swirls';
  hasSmoke = true;
  isPaused = false;
  onReading: (reading: Reading) => void = () => {};
  onTurn: (alpha: number) => void = () => {};
  onProblem: (message: string) => void = () => {};

  private readonly device: GPUDevice;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: GPUCanvasContext;
  private readonly pipelines: ReturnType<typeof pipelinesOf>;
  private readonly look: GPUBuffer;
  private readonly sampler: GPUSampler;
  private colors: { low: number[]; middle: number[]; high: number[]; smoke: number[] } | null = null;
  private outline: readonly Point[] = [];
  private alpha = 0;
  private reynolds = 5000;
  private level = 0;
  private run: { tunnel: GpuTunnel; chord: number; steps: number; textures: GPUTexture; smoke: GPUBuffer; groups: ReturnType<typeof groupsOf> } | null = null;
  private perPicture = 16;
  private slowPictures = 0;
  private isBusy = false;
  private request = 0;

  /** Null when the browser has no graphics card for this. */
  static async create(canvas: HTMLCanvasElement): Promise<TunnelView | null> {
    if (!hasTunnel()) return null;
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    const device = await adapter?.requestDevice();
    const context = canvas.getContext('webgpu');
    return device && context ? new TunnelView(device, canvas, context) : null;
  }

  private constructor(device: GPUDevice, canvas: HTMLCanvasElement, context: GPUCanvasContext) {
    this.device = device;
    this.canvas = canvas;
    this.context = context;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format });
    this.pipelines = pipelinesOf(device, format);
    this.look = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    void device.lost.then(({ message, reason }) => {
      if (reason === 'destroyed') return;
      this.stop();
      this.onProblem(`The graphics card stopped. ${message}`);
    });
    device.addEventListener('uncapturederror', ({ error }) => {
      if (!this.run) return; // the first error says why, the others only follow from it
      this.stop();
      this.onProblem(error.message);
    });
  }

  paint(colors: Colors): void {
    this.colors = { low: rgba(colors.low), middle: rgba(colors.middle), high: rgba(colors.high), smoke: rgba(colors.smoke, 0.55) };
  }

  /** Cells along the chord now. */
  get chord(): number {
    return CHORDS[this.level];
  }

  /** Starts with calm air and lets the wind grow. */
  start(outline: readonly Point[], alpha: number, reynolds: number): void {
    this.outline = outline;
    this.alpha = this.wanted = alpha;
    this.reynolds = reynolds;
    this.build();
    this.go();
  }

  /** Another shape in the running wind. */
  reshape(outline: readonly Point[]): void {
    this.outline = outline;
    this.putWalls(0);
  }

  stop(): void {
    cancelAnimationFrame(this.request);
    this.request = 0;
    this.run?.tunnel.destroy();
    this.run?.textures.destroy();
    this.run?.smoke.destroy();
    this.run = null;
  }

  private go(): void {
    cancelAnimationFrame(this.request);
    this.request = requestAnimationFrame(this.frame);
  }

  private build(): void {
    this.stop();
    const { chord, device } = this;
    const [width, height] = [TUNNEL.length * chord, TUNNEL.height * chord];
    const walls = wallsOf(placed(this.outline, this.alpha, chord), width, height);
    const inflow = new Float32Array(height).fill(WIND);
    const setup = { width, height, viscosity: (WIND * chord) / this.reynolds, inflow, sides: 'sliding', openEnd: 'inlet', calming: chord * CALMING, warmup: chord / WIND } as const;
    const tunnel = new GpuTunnel(device, setup, walls);
    const { STORAGE_BINDING, TEXTURE_BINDING } = GPUTextureUsage;
    const textures = device.createTexture({ size: [width, height], format: 'rgba16float', usage: STORAGE_BINDING | TEXTURE_BINDING });

    // All pieces wait at the beginning. Each one starts in its own time, so the lines are even.
    const life = this.life();
    const pieces = new Float32Array(4 * SMOKE.lanes * SMOKE.perLane);
    for (let n = 0; n < SMOKE.lanes * SMOKE.perLane; n++) {
      const lane = n % SMOKE.lanes;
      const turn = Math.floor(n / SMOKE.lanes) / SMOKE.perLane;
      pieces.set([-100, 0, turn * life, lane], 4 * n);
    }
    const smoke = device.createBuffer({ size: pieces.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(smoke, 0, pieces);
    this.run = { tunnel, chord, steps: 0, textures, smoke, groups: groupsOf(device, this.pipelines, { look: this.look, tunnel, textures, smoke, sampler: this.sampler }) };
    this.onTurn(this.alpha);
  }

  /** Steps in which the wind passes the tunnel, with a reserve for smoke caught behind the airfoil. */
  private life(): number {
    return (1.3 * TUNNEL.length * this.chord) / WIND;
  }

  private putWalls(rate: number): void {
    if (!this.run) return;
    const { tunnel, chord } = this.run;
    const { width, height } = tunnel.setup;
    const pivot = { x: (TUNNEL.nose + PIVOT) * chord, y: (height - 1) / 2 };
    // Nose up is clockwise here: the air flies to the right.
    tunnel.setWalls(wallsOf(placed(this.outline, this.alpha, chord), width, height), { ...pivot, rate: -rate });
  }

  private isTurning = false;
  private turn(steps: number): void {
    const left = this.wanted - this.alpha;
    if (left === 0 && !this.isTurning) return;
    const most = ((TURNING * WIND) / ((1 - PIVOT) * this.chord)) * steps;
    const by = Math.max(-most, Math.min(most, left));
    this.alpha = Math.abs(left) <= most ? this.wanted : this.alpha + by;
    this.isTurning = by !== 0;
    this.putWalls(by / steps);
    this.onTurn(this.alpha);
  }

  private readonly frame = (): void => {
    this.request = requestAnimationFrame(this.frame);
    const { run, device } = this;
    // The card still works on the last picture. Asking for more would only make a queue.
    if (!run || this.isBusy) return;
    const steps = this.isPaused ? 0 : this.perPicture;
    if (steps > 0) this.turn(steps);
    this.resize();
    this.sendLook(steps);

    const encoder = device.createCommandEncoder();
    if (steps > 0) run.tunnel.step(encoder, steps);
    run.steps += steps;
    const answer = steps > 0 ? run.tunnel.askForce(encoder) : null;
    this.draw(encoder, run, steps);
    const started = performance.now();
    this.isBusy = true;
    device.queue.submit([encoder.finish()]);
    void device.queue.onSubmittedWorkDone().then(() => {
      this.isBusy = false;
      if (steps > 0) this.keepPace(performance.now() - started);
    });
    const time = (run.steps * WIND) / run.chord;
    void answer?.().then((force: Force | null) => {
      if (!force || this.run !== run) return;
      if (!Number.isFinite(force.x + force.y)) {
        this.stop();
        this.onProblem('The solution fell apart here. Start again, or try a smaller angle.');
        return;
      }
      const unit = 0.5 * WIND * WIND * run.chord;
      this.onReading({ time, cl: force.y / unit, cd: force.x / unit });
    });
  };

  /** More steps for a fast card, a coarser grid for a slow one. */
  private keepPace(took: number): void {
    const wanted = (this.perPicture * BUDGET) / Math.max(took, 1);
    this.perPicture = Math.round(Math.max(LEAST_STEPS, Math.min(MOST_STEPS, this.perPicture + 0.1 * (wanted - this.perPicture))));
    this.slowPictures = took > 2.5 * BUDGET && this.perPicture === LEAST_STEPS ? this.slowPictures + 1 : 0;
    if (this.slowPictures > 40 && this.level < CHORDS.length - 1) {
      this.level++;
      this.slowPictures = 0;
      this.build();
    }
  }

  private resize(): void {
    const ratio = Math.min(devicePixelRatio, 2);
    const [width, height] = [Math.round(this.canvas.clientWidth * ratio), Math.round(this.canvas.clientHeight * ratio)];
    if (width === 0 || (this.canvas.width === width && this.canvas.height === height)) return;
    [this.canvas.width, this.canvas.height] = [width, height];
  }

  private sendLook(steps: number): void {
    const { colors, run, canvas } = this;
    if (!colors || !run) return;
    const { width, height } = run.tunnel.setup;
    const dot = Math.max(1.4, canvas.width / 900);
    const numbers = [width, height, canvas.width, canvas.height, WIND, run.chord, WHATS.indexOf(this.what), steps, this.life(), SMOKE.lanes, dot, 0];
    const low = this.what === 'speed' ? colors.middle : colors.low;
    // One color for speed, two for things that have a zero in the middle.
    const high = this.what === 'speed' ? colors.low : colors.high;
    this.device.queue.writeBuffer(this.look, 0, new Float32Array([...low, ...colors.middle, ...high, ...colors.smoke, ...numbers]));
  }

  private draw(encoder: GPUCommandEncoder, { tunnel, groups, smoke }: NonNullable<TunnelView['run']>, steps: number): void {
    const { gather, blow, paint, puff } = this.pipelines;
    const { width, height } = tunnel.setup;
    const gathering = encoder.beginComputePass();
    gathering.setPipeline(gather);
    gathering.setBindGroup(0, groups.look);
    gathering.setBindGroup(1, groups.air[tunnel.current]);
    gathering.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
    gathering.end();
    if (steps > 0) {
      const blowing = encoder.beginComputePass();
      blowing.setPipeline(blow);
      blowing.setBindGroup(0, groups.look);
      blowing.setBindGroup(1, groups.nothing);
      blowing.setBindGroup(2, groups.flow);
      blowing.setBindGroup(3, groups.smoke);
      blowing.dispatchWorkgroups(Math.ceil(smoke.size / 16 / 64));
      blowing.end();
    }
    const painting = encoder.beginRenderPass({
      colorAttachments: [{ view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
    });
    painting.setBindGroup(0, groups.look);
    painting.setBindGroup(1, groups.nothing);
    painting.setBindGroup(2, groups.flow);
    painting.setPipeline(paint);
    painting.draw(3);
    if (this.hasSmoke) {
      painting.setPipeline(puff);
      painting.setBindGroup(3, groups.pieces);
      painting.draw(4, smoke.size / 16);
    }
    painting.end();
  }
}

function pipelinesOf(device: GPUDevice, format: GPUTextureFormat) {
  const { COMPUTE, FRAGMENT, VERTEX } = GPUShaderStage;
  const layout = (...entries: Omit<GPUBindGroupLayoutEntry, 'binding'>[]) =>
    device.createBindGroupLayout({ entries: entries.map((entry, binding) => ({ ...entry, binding })) });
  const look = layout({ visibility: COMPUTE | FRAGMENT | VERTEX, buffer: { type: 'uniform' } });
  const air = layout(
    { visibility: COMPUTE, buffer: { type: 'read-only-storage' } },
    { visibility: COMPUTE, buffer: { type: 'read-only-storage' } },
    { visibility: COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } },
  );
  const nothing = layout();
  const flow = layout({ visibility: COMPUTE | FRAGMENT, texture: {} }, { visibility: COMPUTE | FRAGMENT, sampler: {} });
  const smoke = layout({ visibility: COMPUTE, buffer: { type: 'storage' } });
  const pieces = device.createBindGroupLayout({ entries: [{ binding: 1, visibility: VERTEX, buffer: { type: 'read-only-storage' } }] });
  const module = device.createShaderModule({ code: pictureCode });
  const pipeline = (...bindGroupLayouts: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts });
  const blend = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
  return {
    layouts: { look, air, nothing, flow, smoke, pieces },
    gather: device.createComputePipeline({ layout: pipeline(look, air), compute: { module, entryPoint: 'gather' } }),
    blow: device.createComputePipeline({ layout: pipeline(look, nothing, flow, smoke), compute: { module, entryPoint: 'blow' } }),
    paint: device.createRenderPipeline({
      layout: pipeline(look, nothing, flow),
      vertex: { module, entryPoint: 'wholeCanvas' },
      fragment: { module, entryPoint: 'paint', targets: [{ format }] },
    }),
    puff: device.createRenderPipeline({
      layout: pipeline(look, nothing, flow, pieces),
      vertex: { module, entryPoint: 'puff' },
      fragment: { module, entryPoint: 'puffColor', targets: [{ format, blend: { color: blend, alpha: blend } }] },
      primitive: { topology: 'triangle-strip' },
    }),
  };
}

function groupsOf(
  device: GPUDevice,
  { layouts }: ReturnType<typeof pipelinesOf>,
  { look, tunnel, textures, smoke, sampler }: { look: GPUBuffer; tunnel: GpuTunnel; textures: GPUTexture; smoke: GPUBuffer; sampler: GPUSampler },
) {
  const view = textures.createView();
  const group = (layout: GPUBindGroupLayout, ...resources: GPUBindingResource[]) =>
    device.createBindGroup({ layout, entries: resources.map((resource, binding) => ({ binding, resource })) });
  const airOf = (buffer: GPUBuffer) => group(layouts.air, { buffer }, { buffer: tunnel.cells }, view);
  return {
    look: group(layouts.look, { buffer: look }),
    air: [airOf(tunnel.air[0]), airOf(tunnel.air[1])] as const,
    nothing: group(layouts.nothing),
    flow: group(layouts.flow, view, sampler),
    smoke: group(layouts.smoke, { buffer: smoke }),
    pieces: device.createBindGroup({ layout: layouts.pieces, entries: [{ binding: 1, resource: { buffer: smoke } }] }),
  };
}
