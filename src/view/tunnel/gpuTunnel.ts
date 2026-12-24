import { ratesFor } from '../../core/tunnel/lattice.ts';
import { type Force, pullsOf, THICKEST, type TunnelSetup, type Turning, windAfter } from '../../core/tunnel/tunnel.ts';
import type { Walls } from '../../core/tunnel/walls.ts';
import stepCode from './step.wgsl?raw';

/** Room for cells next to a wall. A body of 256 cells has about a thousand. */
const MOST_WALLS = 8192;
/** Forces on their way back. The card answers a few frames later and nothing may wait for it. */
const ANSWERS = 4;

/** Bytes of `Params` in the shader, rounded up to 16. */
const PARAMS = 64;
const WORKGROUP = 64;
const groups = (count: number): number => Math.ceil(count / WORKGROUP);

/**
 * The wind tunnel on the graphics card. A shader is a small program that the card runs for every cell
 * at once. Two buffers with the air take turns: one step reads from the first and writes to the second.
 */
export class GpuTunnel {
  readonly setup: TunnelSetup;
  /** The two buffers with the air. `current` tells which one holds the last state. */
  readonly air: readonly [GPUBuffer, GPUBuffer];
  current: 0 | 1 = 0;
  readonly cells: GPUBuffer;
  private readonly device: GPUDevice;
  private readonly params: GPUBuffer;
  private readonly links: GPUBuffer;
  private readonly beside: GPUBuffer;
  private readonly pushes: GPUBuffer;
  private readonly answers: { buffer: GPUBuffer; isBusy: boolean }[];
  private readonly stepping: GPUComputePipeline;
  private readonly feeling: GPUComputePipeline;
  private readonly sharedGroup: GPUBindGroup;
  private readonly airGroups: readonly [GPUBindGroup, GPUBindGroup];
  private readonly pushGroup: GPUBindGroup;
  private walls: Walls;
  private turning: Turning = { x: 0, y: 0, rate: 0 };
  private steps = 0;

  constructor(device: GPUDevice, setup: TunnelSetup, walls: Walls) {
    this.device = device;
    this.setup = setup;
    this.walls = walls;
    const count = setup.width * setup.height;
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    const { STORAGE, UNIFORM, COPY_SRC, MAP_READ } = GPUBufferUsage;
    this.params = buffer(PARAMS, UNIFORM);
    const inflow = buffer(4 * setup.height, STORAGE);
    this.cells = buffer(4 * count, STORAGE);
    this.links = buffer(4 * 8 * MOST_WALLS, STORAGE);
    this.beside = buffer(4 * MOST_WALLS, STORAGE);
    this.pushes = buffer(8 * MOST_WALLS, STORAGE | COPY_SRC);
    this.air = [buffer(36 * count, STORAGE | COPY_SRC), buffer(36 * count, STORAGE | COPY_SRC)];
    this.answers = Array.from({ length: ANSWERS }, () => ({ buffer: buffer(8 * MOST_WALLS, MAP_READ), isBusy: false }));
    device.queue.writeBuffer(inflow, 0, Float32Array.from(setup.inflow));

    const { COMPUTE } = GPUShaderStage;
    const layoutOf = (...types: GPUBufferBindingType[]) =>
      device.createBindGroupLayout({ entries: types.map((type, binding) => ({ binding, visibility: COMPUTE, buffer: { type } })) });
    const shared = layoutOf('uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage', 'read-only-storage');
    const airs = layoutOf('read-only-storage', 'storage');
    const push = layoutOf('storage');
    const group = (layout: GPUBindGroupLayout, ...buffers: GPUBuffer[]) =>
      device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) });
    this.sharedGroup = group(shared, this.params, inflow, this.cells, this.links, this.beside);
    this.airGroups = [group(airs, this.air[0], this.air[1]), group(airs, this.air[1], this.air[0])];
    this.pushGroup = group(push, this.pushes);

    const module = device.createShaderModule({ code: stepCode });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [shared, airs, push] });
    this.stepping = device.createComputePipeline({ layout, compute: { module, entryPoint: 'step' } });
    this.feeling = device.createComputePipeline({ layout, compute: { module, entryPoint: 'feel' } });

    device.queue.writeBuffer(this.cells, 0, walls.cells as Uint32Array<ArrayBuffer>);
    this.sendWalls();
  }

  /** Puts another body into the running tunnel, or the same one turned. */
  setWalls(walls: Walls, turning: Turning): void {
    const { width } = this.setup;
    const first = width * Math.min(walls.rows[0], this.walls.rows[0]);
    const end = width * Math.max(walls.rows[1], this.walls.rows[1]);
    this.walls = walls;
    this.turning = turning;
    this.device.queue.writeBuffer(this.cells, 4 * first, walls.cells as Uint32Array<ArrayBuffer>, first, end - first);
    this.sendWalls();
  }

  private sendWalls(): void {
    const { beside, links } = this.walls;
    if (beside.length > MOST_WALLS) throw new Error('The body is too long for the tunnel');
    this.device.queue.writeBuffer(this.beside, 0, beside as Uint32Array<ArrayBuffer>);
    this.device.queue.writeBuffer(this.links, 0, links as Float32Array<ArrayBuffer>);
  }

  /** Adds steps to the work for the card. The wind and the turning stay the same during all of them. */
  step(encoder: GPUCommandEncoder, times: number): void {
    const { setup, turning } = this;
    const pulls = pullsOf(setup);
    const { bulk, odd } = ratesFor(setup.viscosity);
    const data = new ArrayBuffer(PARAMS);
    new Uint32Array(data).set([setup.width, setup.height, setup.sides === 'sticky' ? 1 : 0, pulls.inlet === 1 ? 1 : 0]);
    this.steps += times;
    const wind = windAfter(this.steps, setup.warmup);
    new Float32Array(data, 16).set([setup.viscosity, bulk, odd, pulls.inlet, turning.x, turning.y, turning.rate, wind, pulls.outlet, setup.calming, THICKEST]);
    this.device.queue.writeBuffer(this.params, 0, data);

    const pass = encoder.beginComputePass();
    pass.setPipeline(this.stepping);
    pass.setBindGroup(0, this.sharedGroup);
    pass.setBindGroup(2, this.pushGroup);
    for (let n = 0; n < times; n++) {
      pass.setBindGroup(1, this.airGroups[this.current]);
      pass.dispatchWorkgroups(groups(setup.width), setup.height);
      this.current = this.current === 0 ? 1 : 0;
    }
    pass.end();
  }

  /**
   * Asks what the body feels now. Add it to the work, submit it and then call the answer.
   * Null when too many questions are waiting. The answer is null when the tunnel ended in the meantime.
   */
  askForce(encoder: GPUCommandEncoder): (() => Promise<Force | null>) | null {
    const answer = this.answers.find(({ isBusy }) => !isBusy);
    const count = this.walls.beside.length;
    if (!answer || count === 0) return null;
    answer.isBusy = true;
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.feeling);
    pass.setBindGroup(0, this.sharedGroup);
    pass.setBindGroup(1, this.airGroups[this.current]);
    pass.setBindGroup(2, this.pushGroup);
    pass.dispatchWorkgroups(groups(count));
    pass.end();
    encoder.copyBufferToBuffer(this.pushes, 0, answer.buffer, 0, 8 * count);
    return async () => {
      try {
        await answer.buffer.mapAsync(GPUMapMode.READ, 0, 8 * count);
      } catch {
        return null;
      }
      const pushes = new Float32Array(answer.buffer.getMappedRange(0, 8 * count));
      const force = { x: 0, y: 0 };
      for (let n = 0; n < count; n++) {
        force.x += pushes[2 * n];
        force.y += pushes[2 * n + 1];
      }
      answer.buffer.unmap();
      answer.isBusy = false;
      return force;
    };
  }

  /** Brings the whole air back, for comparing with the plain version. */
  async readAir(): Promise<Float32Array> {
    const { size } = this.air[0];
    const buffer = this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.air[this.current], 0, buffer, 0, size);
    this.device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const air = new Float32Array(buffer.getMappedRange().slice(0));
    buffer.destroy();
    return air;
  }

  destroy(): void {
    for (const buffer of [...this.air, this.cells, this.params, this.links, this.beside, this.pushes, ...this.answers.map(({ buffer }) => buffer)]) buffer.destroy();
  }
}
