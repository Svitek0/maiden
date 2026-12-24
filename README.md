<img src="docs/images/logo.png" alt="" width="96">

# Wingmesh

**RC plane design in the browser.** Design an airplane, fly it, and find out what could go wrong on its first flight, before you build it.

**[Open Wingmesh](https://wingmesh.app/)**

> [!NOTE]
> **This is a vibecoded project.** All the code was written by AI ([Claude Code](https://claude.com/claude-code)). I set the goals, chose the direction and tried out every step.
>
> The aerodynamics are checked against other programs, but not against a real flight. Use the numbers as an estimate and check your airplane on the ground before you throw it.

![The editor: a trainer with the air flowing around it, its dimensions on the left and its stability on the right](docs/images/editor.jpg)

## What it does

| ![Flying the trainer over a grass runway](docs/images/fly.jpg) | ![Paths of a hundred throws, most of them end on the ground](docs/images/first-flight.jpg) |
| --- | --- |
| **Fly it.** The flight model comes from the geometry you drew. Keyboard, gamepad, or two sticks on a phone. | **Throw it hundreds of times.** Every throw has small errors in building, throwing and wind. You see which one brings it down most often. |

| ![Export with a live preview of the wing and the tail](docs/images/export.jpg) | ![Design sheet with three views, dimensions and numbers](docs/images/design-sheet.jpg) |
| --- | --- |
| **Take it to CAD.** Wing, tails and controls as STEP or STL, airfoils as `.dat`. | **Print it.** Three views, dimensions, balance and graphs on one A4 page. |

- **Editor:** change the wing, tails, motor and battery, and see the center of gravity, static margin, stall speed and advice right away.
- **Airflow:** streamlines around the airplane at any angle of attack, with the controls moving.
- **Airfoils:** start from NACA digits, a `.dat` file or the list, and pull points on the surface. You see the pressure, where the flow turns turbulent and where it separates. Save one and the airplane flies with its own polars, or the app tells you where the flow gives up.
- **Wind tunnel:** the air around any airfoil, live on your graphics card. Turn it and watch it stall. It runs at Reynolds 1 000 to 10 000, slower than a real model, so it is for looking, not for measuring.
- **Graphs:** lift, moment, polar and glide ratio, saved as PNG or CSV.
- **XFLR5:** opens airplanes from `.xfl` projects.
- **Sharing:** the whole design fits in a link.

There is no server and no account. Everything is calculated in your browser.

## Run it

You need [Node.js](https://nodejs.org) 26.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. The tests run with `npm test`.

## How it works

- **Editor:** a vortex lattice for the wing and both tails, corrected by airfoil polars. The solver is written from scratch, without an aerodynamics library.
- **Flight:** strips along the span that can stall one by one, six degrees of freedom, wind with gusts.
- **First flight:** the same flight model, a simple pilot and random errors, repeated 200 times for every kind of error.
- **Built with** TypeScript, [Three.js](https://threejs.org), [uPlot](https://github.com/leeoniya/uPlot) and [Vite](https://vite.dev).
- **Your own airfoils:** vortex panels and a boundary layer solved together, the same principle as XFOIL. Also written from scratch.
- **Airfoils in the list:** shapes from the [UIUC Airfoil Coordinates Database](https://m-selig.ae.illinois.edu/ads/coord_database.html), polars computed with [NeuralFoil](https://github.com/peterdsharpe/NeuralFoil).

## How accurate it is

| Compared with | Result |
| --- | --- |
| [AeroSandbox](https://github.com/peterdsharpe/AeroSandbox), stability derivatives | within 1 %, one of them (Cnp) within 15 % |
| XFLR5, a real 600 mm airplane | neutral point 0.1 mm apart, lift slope 2.5 % lower, controls 10 to 15 % weaker |
| XFOIL, NACA 0012 and 4412 at Re 104 000 | before the stall lift within 0.002 and drag within 0.2 %, after it lift within 0.05 and drag within 10 % |
| A real flight | not compared yet |

The fuselage is not in the solver. A real one moves the neutral point forward, so the true static margin is smaller than the one you see.

More in [docs/validation.md](docs/validation.md). The decisions, derivations and dead ends are in [docs/notes.md](docs/notes.md). Both are in Czech.

## Problems and ideas

Write them to [Issues](https://github.com/Svitek0/wingmesh/issues). A link to your design helps, you get it with **Copy link**.

## License

Copyright © 2026 Martin Svítek. [AGPL-3.0](LICENSE): use it, change it and share it. If you publish a changed version, even just as a website, publish its source code too.

XFLR5 projects are read by an own reader, no code from XFLR5 is used here.
