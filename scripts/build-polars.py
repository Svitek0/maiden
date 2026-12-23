# /// script
# requires-python = "==3.12.*"
# dependencies = ["aerosandbox==4.2.10"]
# ///
"""Airfoil shapes and polars for the browser, computed with NeuralFoil.

Run:  uv run scripts/build-polars.py

Writes src/core/data/airfoils.json, which the app interpolates, and
src/core/testdata/polar-check.json with values between the grid points for the tests.

Coordinates come from the UIUC database bundled with AeroSandbox. Some of them do not lie on
their chord: AG35 sits on its flat bottom, 1.56 degrees off. Every airfoil is first turned and
scaled so that the chord runs from (0, 0) to (1, 0), and alpha is the angle of that chord.
"""

import json
from importlib.metadata import version
from pathlib import Path

import aerosandbox as asb
import numpy as np

# id for AeroSandbox and for saved designs, name for people
AIRFOILS = {
    "naca0009": "NACA 0009",
    "naca0012": "NACA 0012",
    "naca2412": "NACA 2412",
    "naca4412": "NACA 4412",
    "clarky": "Clark Y",
    "sd7037": "SD7037",
    "e387": "E387",
    "s7055": "S7055",
    "ag35": "AG35",
    "mh32": "MH32",
    "rg15": "RG15",
    "mh45": "MH45",
    "mh60": "MH60",
    "s5010": "S5010",
    "e186": "E186",
}
ALPHA = np.arange(-20.0, 21.0)  # degrees
REYNOLDS = np.array([30e3, 40e3, 50e3, 60e3, 80e3, 100e3, 150e3, 200e3, 300e3, 500e3])
# Dense at both ends, where the contour bends and where a reflexed tail matters most.
X = (1 - np.cos(np.linspace(0, np.pi, 41))) / 2
MODEL = "xxxlarge"  # the most accurate one, it runs only here

ROOT = Path(__file__).resolve().parent.parent / "src/core"


def polar(airfoil: asb.Airfoil, alpha: np.ndarray, reynolds: np.ndarray) -> dict[str, np.ndarray]:
    """cl, cd and cm with one row per Reynolds number and one column per alpha."""
    a, re = np.meshgrid(alpha, reynolds)
    result = airfoil.get_aero_from_neuralfoil(alpha=a.ravel(), Re=re.ravel(), mach=0.0, model_size=MODEL)
    return {key.lower(): np.asarray(result[key]).reshape(a.shape) for key in ("CL", "CD", "CM")}


def rounded(values: np.ndarray, digits: int) -> list:
    return (np.round(values, digits) + 0.0).tolist()  # + 0.0 turns -0.0 into 0.0


def main() -> None:
    airfoils, checks = {}, []
    for key, name in AIRFOILS.items():
        airfoil = asb.Airfoil(key).normalize()
        camber, thickness = airfoil.local_camber(X), airfoil.local_thickness(X)
        table = polar(airfoil, ALPHA, REYNOLDS)
        airfoils[key] = {
            "name": name,
            "upper": rounded(camber + thickness / 2, 5),
            "lower": rounded(camber - thickness / 2, 5),
            "cl": rounded(table["cl"], 4),
            "cd": rounded(table["cd"], 5),
            "cm": rounded(table["cm"], 4),
        }
        # Halfway between the grid points, where the interpolation is at its worst.
        middle_alpha = np.arange(-4.5, 9.0, 3.0)
        middle_re = np.sqrt(REYNOLDS[:-1] * REYNOLDS[1:])[[2, 4, 6, 8]]
        check = polar(airfoil, middle_alpha, middle_re)
        checks += [
            {"airfoil": key, "alphaDeg": float(a), "reynolds": round(float(re)), **{
                c: round(float(check[c][i, j]), 5) for c in ("cl", "cd", "cm")
            }}
            for i, re in enumerate(middle_re)
            for j, a in enumerate(middle_alpha)
        ]

    source = f"NeuralFoil {version('neuralfoil')} ({MODEL}), AeroSandbox {version('aerosandbox')}"
    data = {
        "source": source,
        "x": rounded(X, 6),
        "alphaDeg": ALPHA.tolist(),
        "reynolds": REYNOLDS.tolist(),
        "airfoils": airfoils,
    }
    write(ROOT / "data/airfoils.json", data)
    write(ROOT / "testdata/polar-check.json", {"source": source, "points": checks})


def write(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print(f"{path.relative_to(ROOT.parent.parent)}: {path.stat().st_size / 1000:.0f} kB")


main()
