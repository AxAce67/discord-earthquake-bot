"""Rebuilds assets/world.json, the land shown behind overseas quakes.

Usage: python scripts/build-world-map.py <ne_110m_admin_0_countries.geojson>
The source is Natural Earth (public domain). Needs: pip install shapely
"""

import json
import sys
from pathlib import Path

import shapely
from shapely.affinity import translate
from shapely.geometry import box, shape

features = json.loads(Path(sys.argv[1]).read_text())["features"]
land = shapely.union_all([shape(feature["geometry"]).buffer(0) for feature in features])
# Continues past 180 degrees, so that the Pacific is in one piece.
world = shapely.union_all([land, translate(land, 360)]).buffer(0.05).buffer(-0.05).intersection(box(-60, -60, 360, 80)).simplify(0.15)
rings = [
    [round(v, 1) for xy in ring.coords[:-1] for v in xy]
    for polygon in shapely.get_parts(world)
    if polygon.geom_type == "Polygon"
    for ring in (polygon.exterior, *polygon.interiors)
]
target = Path(__file__).parent.parent / "assets" / "world.json"
target.write_text(json.dumps(rings, separators=(",", ":")) + "\n")
print(len(rings), "rings,", target.stat().st_size // 1024, "KB")
