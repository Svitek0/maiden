# /// script
# requires-python = "==3.12.*"
# dependencies = ["aerosandbox==4.2.10"]
# ///
"""Reference VLM results for the airplane in SPEC.md, computed with AeroSandbox.

Run:  uv run scripts/build-vlm-reference.py

Writes src/core/testdata/vlm-reference.json, which the Vitest suite reads.
AeroSandbox rotates the airplane about the geometry origin, not about xyz_ref.
So the file holds two sets:
  rotationAboutOrigin  the airplane as drawn in SPEC.md (this is the SPEC table)
  rotationAboutCg      the same airplane shifted so that the CG is at the origin

The table mesh is not converged: with more panels the numbers still move by several percent,
and the error falls as 1/n. So the file also holds values extrapolated to an infinitely fine
mesh. They use zero incidence, because AeroSandbox tilts the panels but not the wake, and on
fine meshes the two separate and the solution breaks down.
  convergedAirplane    the airplane with zero incidence, rotation about the CG
  convergedWing        flat rectangular wing with aspect ratio 6
  convergedSweptWing   30 degrees of sweep and 10 of dihedral, alpha = beta = 5 degrees,
                       pb/2V = 0.05, moments about x = 0.2
  velocities           air velocity divided by the flight speed at points around the same
                       swept wing, alpha = 5 degrees, geometry axes
  convergedControls    effect of one radian of a flap along the whole span and of an aileron
                       on the outer 40 % of each half, flat rectangular wing with aspect
                       ratio 6, hinge at 75 % of the chord, moments about x = 0.05
"""

import json
from importlib.metadata import version
from math import radians, tan
from pathlib import Path

import aerosandbox as asb
import numpy as np

X_CG = 0.06
# This mesh reproduces every number of the SPEC.md table to its last digit.
SPANWISE = 12  # per section, so 24 across the wing, cosine spacing
CHORDWISE = 8  # cosine spacing
VELOCITY = 13.0  # m/s, only sets the scale, coefficients do not depend on it
NAMES = [
    "CL", "Cm", "CLa", "Cma", "x_np", "CYb", "Clb", "Cnb",
    "Clp", "Cnp", "CLq", "Cmq", "Clr", "Cnr",
]  # fmt: skip
OUTPUT = Path(__file__).parent.parent / "src/core/testdata/vlm-reference.json"


def airplane(dx: float = 0.0, incidence: float = 2.0) -> asb.Airplane:
    """The SPEC.md airplane, moved by dx along the x axis (positive aft)."""
    flat = asb.Airfoil("naca0010")
    section = lambda x, y, z, chord, twist=0.0: asb.WingXSec(  # noqa: E731
        xyz_le=[x + dx, y, z], chord=chord, twist=twist, airfoil=flat
    )
    return asb.Airplane(
        wings=[
            asb.Wing(
                name="Wing",
                symmetric=True,
                xsecs=[
                    section(0, 0, 0, 0.2, twist=incidence),
                    section(0, 0.6, 0.6 * tan(radians(4)), 0.2, twist=incidence),
                ],
            ),
            asb.Wing(
                name="Horizontal tail",
                symmetric=True,
                xsecs=[section(0.62, 0, 0.03, 0.11), section(0.62, 0.22, 0.03, 0.11)],
            ),
            asb.Wing(
                name="Vertical tail",
                symmetric=False,
                xsecs=[
                    section(0.60, 0, 0.03, 0.13),
                    section(0.60 + 0.15 * tan(radians(15)), 0, 0.18, 0.09),
                ],
            ),
        ],
        xyz_ref=[X_CG + dx, 0, 0],
        s_ref=0.24,
        c_ref=0.2,
        b_ref=1.2,
    )


def flat_wing() -> asb.Airplane:
    plane = airplane(incidence=0)
    plane.wings = plane.wings[:1]
    plane.wings[0].xsecs[1].xyz_le = np.array([0, 0.6, 0])
    return plane


def swept_wing() -> asb.Airplane:
    plane = airplane(incidence=0)
    plane.wings = plane.wings[:1]
    root, tip = plane.wings[0].xsecs
    root.chord, tip.chord = 0.25, 0.15
    tip.xyz_le = np.array([0.6 * tan(radians(30)), 0.6, 0.6 * tan(radians(10))])
    plane.xyz_ref = [0.2, 0, 0]
    return plane


def solve(
    plane: asb.Airplane, spanwise: int = SPANWISE, chordwise: int = CHORDWISE
) -> dict[str, float]:
    result = asb.VortexLatticeMethod(
        airplane=plane,
        op_point=asb.OperatingPoint(velocity=VELOCITY, alpha=0, beta=0),
        spanwise_resolution=spanwise,
        chordwise_resolution=chordwise,
    ).run_with_stability_derivatives()
    return {name: round(float(result[name]), 6) for name in NAMES}


def converged(plane: asb.Airplane, names: list[str]) -> dict[str, float]:
    """Removes the 1/n error using 20 and 40 spanwise panels (Richardson extrapolation)."""
    coarse, fine = (solve(plane, spanwise=n, chordwise=4) for n in (20, 40))
    return {name: round(2 * fine[name] - coarse[name], 5) for name in names}


def converged_loads(plane: asb.Airplane) -> dict[str, float]:
    coarse, fine = (
        asb.VortexLatticeMethod(
            airplane=plane,
            op_point=asb.OperatingPoint(
                velocity=VELOCITY, alpha=5, beta=5, p=0.05 * 2 * VELOCITY / 1.2
            ),
            spanwise_resolution=n,
            chordwise_resolution=4,
        ).run()
        for n in (30, 60)
    )
    names = ["CL", "CY", "Cl", "Cm", "Cn"]
    return {name: round(float(2 * fine[name] - coarse[name]), 5) for name in names}


# Ahead, above, below and behind. None lies in the wake, which is a sheet with a jump in velocity.
# The wing has dihedral, so the first point is only 21 mm above it, half a panel from a vortex.
# There even a good lattice is off by a percent. The other points are at least 80 mm away.
POINTS = [
    [0.3, 0.45, 0.1],
    [-0.2, 0.1, 0.0], [0.15, 0.1, 0.1], [0.15, 0.1, -0.08], [0.3, 0.45, 0.18], [0.3, 0.45, -0.1],
    [0.45, 0.7, 0.1], [0.8, 0.2, 0.2], [0.8, 0.2, -0.1], [1.5, 0.55, 0.25], [1.5, 0.75, 0.1],
]  # fmt: skip


def converged_velocities(plane: asb.Airplane) -> list[dict[str, list[float]]]:
    def velocities(n: int) -> np.ndarray:
        vlm = asb.VortexLatticeMethod(
            airplane=plane,
            op_point=asb.OperatingPoint(velocity=VELOCITY, alpha=5),
            spanwise_resolution=n,
            chordwise_resolution=8,
        )
        vlm.run()
        return vlm.get_velocity_at_points(np.array(POINTS)) / VELOCITY

    limit = 2 * velocities(40) - velocities(20)
    return [
        {"point": point, "velocity": [round(float(v), 5) for v in velocity]}
        for point, velocity in zip(POINTS, limit)
    ]


def controls() -> dict[str, float]:
    """AeroSandbox ignores control surfaces in its VLM, so the airfoil itself is bent.

    The chord is divided evenly by a multiple of four. The hinge then lies between two panels
    and the error falls as 1/n, which cosine spacing does not give.
    """
    deflection = 0.1  # degrees
    airfoil = asb.Airfoil("naca0010")
    down, up = (airfoil.add_control_surface(d, hinge_point_x=0.75) for d in (deflection, -deflection))
    gap = 0.002  # between the fixed wing and the aileron

    def wing(stations: list[tuple[float, asb.Airfoil]]) -> asb.Airplane:
        xsecs = [asb.WingXSec(xyz_le=[0, y, 0], chord=0.2, airfoil=foil) for y, foil in stations]
        return asb.Airplane(
            wings=[asb.Wing(xsecs=xsecs, symmetric=False)],
            xyz_ref=[0.05, 0, 0],
            s_ref=0.24,
            c_ref=0.2,
            b_ref=1.2,
        )

    flap = wing([(-0.6, down), (0, down), (0.6, down)])
    # Rolls right: the left aileron goes down and the right one up.
    aileron = wing(
        [(-0.6, down), (-0.36 - gap, down), (-0.36, airfoil), (0.36, airfoil), (0.36 + gap, up), (0.6, up)]
    )

    def effect(plane: asb.Airplane, name: str, spanwise: int) -> float:
        def solve_mesh(n: int, c: int) -> float:
            result = asb.VortexLatticeMethod(
                airplane=plane,
                op_point=asb.OperatingPoint(velocity=VELOCITY, alpha=0),
                spanwise_resolution=n,
                chordwise_resolution=c,
                chordwise_spacing_function=np.linspace,
            ).run()
            return float(result[name]) / radians(deflection)

        base = solve_mesh(spanwise, 16)
        finer_chord = solve_mesh(spanwise, 32) - base
        finer_span = solve_mesh(2 * spanwise, 16) - base
        return round(base + 2 * finer_chord + 2 * finer_span, 4)

    return {
        "flapCL": effect(flap, "CL", 20),
        "flapCm": effect(flap, "Cm", 20),
        "aileronCl": effect(aileron, "Cl", 10),
    }


if __name__ == "__main__":
    about_origin = solve(airplane())
    about_cg = solve(airplane(dx=-X_CG))
    about_cg["x_np"] = round(about_cg["x_np"] + X_CG, 6)  # back to SPEC coordinates

    derivatives = [name for name in NAMES if name not in ("CL", "Cm", "x_np")]
    converged_airplane = converged(airplane(dx=-X_CG, incidence=0), derivatives)
    converged_wing = converged(flat_wing(), ["CLa"])
    converged_swept = converged_loads(swept_wing())
    velocities = converged_velocities(swept_wing())
    converged_controls = controls()

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(
            {
                "source": f"AeroSandbox {version('aerosandbox')} VortexLatticeMethod",
                "script": "scripts/build-vlm-reference.py",
                "mesh": {"spanwise": SPANWISE, "chordwise": CHORDWISE},
                "rotationAboutOrigin": about_origin,
                "rotationAboutCg": about_cg,
                "convergedAirplane": converged_airplane,
                "convergedWing": converged_wing,
                "convergedSweptWing": converged_swept,
                "velocities": velocities,
                "convergedControls": converged_controls,
            },
            indent=2,
        )
        + "\n"
    )

    print(f"{'':6}{'origin':>12}{'CG':>12}")
    for name in NAMES:
        print(f"{name:6}{about_origin[name]:12.5f}{about_cg[name]:12.5f}")
    print("converged airplane, zero incidence:", converged_airplane)
    print("converged wing:", converged_wing)
    print("converged swept wing:", converged_swept)
    print("converged controls:", converged_controls)
