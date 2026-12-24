// The same equations as in src/core/tunnel/tunnel.ts, where they are explained and tested.

struct Params {
  width: u32,
  height: u32,
  isSticky: u32,
  hasExactInlet: u32,
  viscosity: f32,
  bulk: f32,
  odd: f32,
  inletPull: f32,
  turnX: f32,
  turnY: f32,
  turnRate: f32,
  wind: f32,
  outletPull: f32,
  calming: f32,
  thickest: f32,
}

@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage, read> inflow: array<f32>;
@group(0) @binding(2) var<storage, read> cells: array<u32>;
@group(0) @binding(3) var<storage, read> links: array<f32>;
@group(0) @binding(4) var<storage, read> beside: array<u32>;
@group(1) @binding(0) var<storage, read> air: array<f32>;
@group(1) @binding(1) var<storage, read_write> next: array<f32>;
@group(2) @binding(0) var<storage, read_write> pushes: array<vec2f>;

const CX = array<i32, 9>(0, 1, 0, -1, 0, 1, -1, -1, 1);
const CY = array<i32, 9>(0, 0, 1, 0, -1, 1, 1, -1, -1);
const WEIGHT = array<f32, 9>(4.0 / 9, 1.0 / 9, 1.0 / 9, 1.0 / 9, 1.0 / 9, 1.0 / 36, 1.0 / 36, 1.0 / 36, 1.0 / 36);
const OPPOSITE = array<u32, 9>(0, 3, 4, 1, 2, 7, 8, 5, 6);
const MIRRORED = array<u32, 9>(0, 1, 4, 3, 2, 8, 7, 6, 5);
const SOLID = 1u;
const FIRST_WALL = 2u;
const SOUND_SPEED = 0.57735026919;

fn at(i: u32, x: i32, y: i32) -> f32 {
  return air[i * p.width * p.height + u32(y * i32(p.width) + x)];
}

/// What comes back in direction i from a wall that is a part `way` of the way to the next cell.
fn bounced(i: u32, x: i32, y: i32, way: f32) -> f32 {
  let out = OPPOSITE[i];
  let going = at(out, x, y);
  let c = vec2f(f32(CX[out]), f32(CY[out]));
  let place = vec2f(f32(x), f32(y)) + way * c - vec2f(p.turnX, p.turnY);
  let push = 6.0 * WEIGHT[out] * dot(c, p.turnRate * vec2f(-place.y, place.x));
  if (way < 0.5) {
    return 2.0 * way * going + (1.0 - 2.0 * way) * at(out, x + CX[i], y + CY[i]) - push;
  }
  return (going - push) / (2.0 * way) + (1.0 - 1.0 / (2.0 * way)) * at(i, x, y);
}

fn arriving(i: u32, x: i32, y: i32, kind: u32) -> f32 {
  if (kind >= FIRST_WALL) {
    let way = links[(kind - FIRST_WALL) * 8 + OPPOSITE[i] - 1];
    if (way > 0.0) {
      return bounced(i, x, y, way);
    }
  }
  let fromY = y - CY[i];
  if (fromY < 0 || fromY >= i32(p.height)) {
    if (p.isSticky == 1) {
      return at(OPPOSITE[i], x, y);
    }
    return at(MIRRORED[i], x - CX[i], y);
  }
  return at(i, x - CX[i], fromY);
}

struct Flow {
  rho: f32,
  u: f32,
  v: f32,
  pxx: f32,
  pxy: f32,
}

fn flowIn(x: i32, y: i32) -> Flow {
  var flow = Flow(0, 0, 0, 0, 0);
  for (var i = 0u; i < 9; i++) {
    let f = at(i, x, y);
    let c = vec2f(f32(CX[i]), f32(CY[i]));
    flow.rho += f;
    flow.u += c.x * f;
    flow.v += c.y * f;
    flow.pxx += (c.x * c.x - c.y * c.y) * f;
    flow.pxy += c.x * c.y * f;
  }
  return flow;
}

/// Balance for the given density and velocity, plus the friction in the flow.
fn calm(i: u32, rho: f32, u: f32, v: f32, flow: Flow) -> f32 {
  let c = vec2f(f32(CX[i]), f32(CY[i]));
  let along = c.x * u + c.y * v;
  let friction = (c.x * c.x - c.y * c.y) * (flow.pxx - (flow.u * flow.u - flow.v * flow.v)) + c.x * c.y * (flow.pxy - flow.u * flow.v);
  return WEIGHT[i] * (rho + 3.0 * along + 4.5 * along * along - 1.5 * (u * u + v * v)) + friction / 4.0;
}

@compute @workgroup_size(64)
fn step(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.width || id.y >= p.height) {
    return;
  }
  let count = p.width * p.height;
  let cell = id.y * p.width + id.x;
  let x = i32(id.x);
  let y = i32(id.y);

  if (id.x == 0) {
    let near = flowIn(x + 1, y);
    let old = flowIn(x, y);
    let wanted = p.wind * inflow[id.y];
    let u = select(old.u - SOUND_SPEED * (near.rho - old.rho) + p.inletPull * (wanted - old.u), wanted, p.hasExactInlet == 1);
    for (var i = 0u; i < 9; i++) {
      next[i * count + cell] = calm(i, near.rho, u, 0.0, near);
    }
    return;
  }
  if (id.x == p.width - 1) {
    let before = flowIn(x - 1, y);
    let own = flowIn(x, y).rho;
    let rho = own + SOUND_SPEED * (before.rho - own) - p.outletPull * own;
    for (var i = 0u; i < 9; i++) {
      next[i * count + cell] = calm(i, rho, before.u, before.v, before);
    }
    return;
  }
  let kind = cells[cell];
  if (kind == SOLID) {
    for (var i = 0u; i < 9; i++) {
      next[i * count + cell] = 0.0;
    }
    return;
  }

  var f: array<f32, 9>;
  if (kind == 0 && id.y > 0 && id.y < p.height - 1) {
    let w = p.width;
    f[0] = air[cell];
    f[1] = air[count + cell - 1];
    f[2] = air[2 * count + cell - w];
    f[3] = air[3 * count + cell + 1];
    f[4] = air[4 * count + cell + w];
    f[5] = air[5 * count + cell - 1 - w];
    f[6] = air[6 * count + cell + 1 - w];
    f[7] = air[7 * count + cell + 1 + w];
    f[8] = air[8 * count + cell - 1 + w];
  } else {
    f[0] = air[cell];
    for (var i = 1u; i < 9; i++) {
      f[i] = arriving(i, x, y, kind);
    }
  }

  let straight = f[1] + f[2] + f[3] + f[4];
  let slanted = f[5] + f[6] + f[7] + f[8];
  let rho = f[0] + straight + slanted;
  let slantX = f[5] - f[6] - f[7] + f[8];
  let slantY = f[5] + f[6] - f[7] - f[8];
  let u = f[1] - f[3] + slantX;
  let v = f[2] - f[4] + slantY;
  let squares = u * u + v * v;
  var e = -4.0 * f[0] - straight + 2.0 * slanted;
  var eps = 4.0 * f[0] - 2.0 * straight + slanted;
  var qx = -2.0 * (f[1] - f[3]) + slantX;
  var qy = -2.0 * (f[2] - f[4]) + slantY;
  var pxx = f[1] - f[2] + f[3] - f[4];
  var pxy = f[5] - f[6] + f[7] - f[8];
  e -= p.bulk * (e + 2.0 * rho - 3.0 * squares);
  eps -= p.bulk * (eps - rho + 3.0 * squares);
  qx -= p.odd * (qx + u);
  qy -= p.odd * (qy + v);
  let late = max(0.0, (f32(id.x) - (f32(p.width) - 1.0 - p.calming)) / max(p.calming, 1.0));
  let shear = 1.0 / (3.0 * p.viscosity * (1.0 + (p.thickest - 1.0) * late * late) + 0.5);
  pxx -= shear * (pxx - (u * u - v * v));
  pxy -= shear * (pxy - u * v);

  let a = rho / 9.0 - e / 36.0 - eps / 18.0;
  let b = rho / 9.0 + e / 18.0 + eps / 36.0;
  let ax = (u - qx) / 6.0;
  let ay = (v - qy) / 6.0;
  let bx = u / 6.0 + qx / 12.0;
  let by = v / 6.0 + qy / 12.0;
  next[cell] = (rho - e + eps) / 9.0;
  next[count + cell] = a + ax + pxx / 4.0;
  next[2 * count + cell] = a + ay - pxx / 4.0;
  next[3 * count + cell] = a - ax + pxx / 4.0;
  next[4 * count + cell] = a - ay - pxx / 4.0;
  next[5 * count + cell] = b + bx + by + pxy / 4.0;
  next[6 * count + cell] = b - bx + by - pxy / 4.0;
  next[7 * count + cell] = b - bx - by + pxy / 4.0;
  next[8 * count + cell] = b + bx - by - pxy / 4.0;
}

/// What the air does to each cell of the wall. The sum of them is the lift and drag.
@compute @workgroup_size(64)
fn feel(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&beside)) {
    return;
  }
  let x = i32(beside[id.x] % p.width);
  let y = i32(beside[id.x] / p.width);
  var push = vec2f(0);
  for (var out = 1u; out < 9; out++) {
    let way = links[id.x * 8 + out - 1];
    if (way > 0.0) {
      push += vec2f(f32(CX[out]), f32(CY[out])) * (at(out, x, y) + bounced(OPPOSITE[out], x, y, way));
    }
  }
  pushes[id.x] = push;
}
