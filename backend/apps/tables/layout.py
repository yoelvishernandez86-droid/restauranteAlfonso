"""Límites de presentación del SVG existente; no decide asignaciones ni reservas."""

from copy import deepcopy
from itertools import combinations
import math


# Incluye las sillas y el rectángulo de foco del plano. Las zonas dejan 2 unidades
# respecto al trazo de las paredes; los recortes son los del plano público.
TABLE_PLAN = {
    "footprint": {"left": 46, "right": 44, "top": 48, "bottom": 48},
    "zones": {
        "interior": {"left": 26, "top": 18, "right": 422, "bottom": 574},
        "terraza": {"left": 490, "top": 98, "right": 894, "bottom": 574},
    },
    "viewports": {
        "desktop": {"left": 0, "top": 0, "right": 1000, "bottom": 656},
        "interior": {"left": 0, "top": 0, "right": 448, "bottom": 592},
        "terraza": {"left": 472, "top": 80, "right": 1000, "bottom": 640},
    },
}


def table_plan_geometry():
    return deepcopy(TABLE_PLAN)


def _contains(outer, inner):
    return all(outer[key] <= inner[key] for key in ("left", "top")) and all(
        outer[key] >= inner[key] for key in ("right", "bottom"))


def _finite(value):
    try:
        return type(value) in (int, float) and math.isfinite(value)
    except OverflowError:
        return False


def table_layout_conflicts(tables):
    """La figura completa debe caber en su zona y en ambos tamaños de pantalla."""
    footprint = TABLE_PLAN["footprint"]
    conflicts, positioned = [], []
    for table in tables:
        if (table.zone not in TABLE_PLAN["zones"] or
                not all(_finite(value) for value in (table.x, table.y))):
            conflicts.append({"rule": "TABLE_POSITION_INVALID", "table_id": table.id})
            continue
        bounds = {"left": table.x - footprint["left"], "right": table.x + footprint["right"],
                  "top": table.y - footprint["top"], "bottom": table.y + footprint["bottom"]}
        if not _contains(TABLE_PLAN["zones"][table.zone], bounds):
            conflicts.append({"rule": "TABLE_OUTSIDE_ZONE", "table_id": table.id})
        for viewport in ("desktop", table.zone):
            if not _contains(TABLE_PLAN["viewports"][viewport], bounds):
                conflicts.append({"rule": "TABLE_NOT_VISIBLE", "table_id": table.id,
                                  "viewport": "desktop" if viewport == "desktop" else "mobile"})
        positioned.append((table, bounds))
    for (first, a), (second, b) in combinations(positioned, 2):
        if (a["left"] < b["right"] and b["left"] < a["right"] and
                a["top"] < b["bottom"] and b["top"] < a["bottom"]):
            conflicts.append({"rule": "TABLE_OVERLAP", "table_id": first.id, "other_table_id": second.id})
    return tuple(conflicts)
