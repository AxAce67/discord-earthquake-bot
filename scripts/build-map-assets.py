"""Rebuilds assets/map.json, assets/coasts.json, assets/stations.json and the font subsets.

Usage: python scripts/build-map-assets.py <source directory>
The source directory holds the unzipped JMA shapefiles AreaForecastLocalE_GIS and AreaTsunami_GIS,
stations.json from https://www.data.jma.go.jp/eqev/data/intens-st/ and NotoSansJP-{Regular,Bold}.otf.
Needs: pip install pyogrio shapely fonttools
"""

import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

import numpy as np
import pyogrio
import shapely
from shapely.geometry import MultiPolygon, Point, Polygon

SOURCE = Path(sys.argv[1])
ASSETS = Path(__file__).parent.parent / "assets"
GRID = 0.001
TOLERANCE = 0.008
MIN_ISLAND_AREA = 0.0002
MIN_COAST_LENGTH = 0.06


def dump(name, value):
    (ASSETS / name).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n")


def polygons(geometry):
    return list(geometry.geoms) if isinstance(geometry, MultiPolygon) else [geometry]


def drop_small_holes(polygon):
    return Polygon(polygon.exterior, [hole for hole in polygon.interiors if Polygon(hole).area >= MIN_ISLAND_AREA])


_, _, geometries, fields = pyogrio.raw.read(next(SOURCE.rglob("*LocalE*.shp")), columns=["name"], encoding="utf-8")
names, originals = [], []
for name, geometry in zip(fields[0], shapely.from_wkb(geometries)):
    if name and geometry:
        # Most of the ten million points belong to rocks and islets too small to draw.
        parts = sorted(polygons(geometry), key=lambda p: -p.area)
        names.append(name)
        originals.append(MultiPolygon([drop_small_holes(p) for i, p in enumerate(parts) if i == 0 or p.area >= MIN_ISLAND_AREA]))
# Borders are simplified once as lines, so that neighbours still share them exactly.
rounded = shapely.transform(originals, lambda points: np.round(points / GRID) * GRID)
borders = shapely.line_merge(shapely.union_all(shapely.remove_repeated_points(shapely.get_parts(shapely.boundary(rounded))), grid_size=GRID))
lines = shapely.union_all(shapely.simplify(shapely.get_parts(borders), TOLERANCE))
faces = [face for face in shapely.get_parts(shapely.polygonize(shapely.get_parts(lines))) if face.area >= MIN_ISLAND_AREA]
lookup = shapely.STRtree(originals)
pieces = {}
for face in faces:
    for index in lookup.query(face.representative_point(), predicate="intersects")[:1]:
        pieces.setdefault(int(index), []).append(face)
print("Areas without a shape:", [name for index, name in enumerate(names) if index not in pieces], flush=True)
simplified = [shapely.union_all(pieces[index]) if index in pieces else originals[index].simplify(TOLERANCE) for index in range(len(names))]

tree = shapely.STRtree(simplified)
stations, prefectures = {}, {}
for station in json.loads((SOURCE / "stations.json").read_text()):
    point = Point(float(station["lon"]), float(station["lat"]))
    index = int(tree.nearest(point))
    stations.setdefault(names[index], set()).add(station["name"].rstrip("＊*"))
    prefectures.setdefault(names[index], Counter())[int(station["pref"])] += 1

areas = []
for name, geometry in zip(names, simplified):
    kept = sorted(polygons(geometry), key=lambda p: -p.area)
    label = shapely.maximum_inscribed_circle(kept[0], tolerance=0.01).coords[0]
    rings = [[round(v, 3) for xy in ring.coords[:-1] for v in xy] for p in kept for ring in (p.exterior, *p.interiors)]
    prefecture = prefectures[name].most_common(1)[0][0] if name in prefectures else None
    areas.append({"name": name, "prefecture": prefecture, "label": [round(v, 3) for v in label], "rings": rings})

dump("map.json", areas)

def simplify_coast(geometry):
    lines = shapely.get_parts(geometry)
    lines = shapely.simplify(lines[shapely.length(lines) > 0], GRID, preserve_topology=False)
    lines = shapely.get_parts(shapely.line_merge(shapely.multilinestrings(shapely.get_parts(lines))))
    lengths = shapely.length(lines)
    return shapely.simplify(lines[(lengths >= MIN_COAST_LENGTH) | (lengths == lengths.max())], TOLERANCE)


def build_coasts():
    _, _, geometries, fields = pyogrio.raw.read(next(SOURCE.rglob("*AreaTsunami*.shp")), columns=["code", "name"], encoding="utf-8")
    dump("coasts.json", [
        {"name": name, "lines": [[round(v, 3) for xy in line.coords for v in xy] for line in simplify_coast(shapely.from_wkb(geometry))]}
        for code, name, geometry in zip(*fields, geometries)
        if code != "0"
    ])


build_coasts()
dump("stations.json", {name: sorted(values) for name, values in sorted(stations.items())})

# JIS level 1 and 2 kanji, kana and symbols, plus Latin.
characters = {chr(c) for c in range(0x20, 0x17F)} | {"–", "—", "’"}
for row in range(1, 85):
    for cell in range(1, 95):
        try:
            characters.add(bytes([row + 0xA0, cell + 0xA0]).decode("euc_jp"))
        except UnicodeDecodeError:
            pass
for weight in ("Regular", "Bold"):
    subprocess.run(
        [sys.executable, "-m", "fontTools.subset", SOURCE / f"NotoSansJP-{weight}.otf", f"--text={''.join(sorted(characters))}",
         f"--output-file={ASSETS / 'fonts' / f'NotoSansJP-{weight}.otf'}", "--layout-features=kern", "--no-hinting", "--desubroutinize"],
        check=True,
    )
