"""Resample ESA WorldCover 2021 COGs to the existing 70 km DEM windows.

Requires Python packages rasterio and numpy and an internet connection.
Reads cloud-optimized tiles by HTTP range requests; outputs 1024² byte maps.
"""
import json
import math
from pathlib import Path
import sys

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.windows import from_bounds

ROOT = Path(__file__).resolve().parent.parent
DEM = ROOT / "public/assets/dem"
OUT = ROOT / "public/assets/landcover"
BASE = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map"
N = 1024


def tile_name(lat, lon):
    return f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}{'E' if lon >= 0 else 'W'}{abs(lon):03d}"


def build(name):
    meta = json.loads((DEM / f"{name}.json").read_text())
    lat, lon, span = meta["site"]["lat"], meta["site"]["lon"], meta["span"]
    lat_span = span / 111132
    lon_span = span / (111320 * math.cos(math.radians(lat)))
    left, right = lon - lon_span / 2, lon + lon_span / 2
    bottom, top = lat - lat_span / 2, lat + lat_span / 2
    dx, dy = lon_span / N, lat_span / N
    result = np.zeros((N, N), dtype=np.uint8)
    for tile_lat in range(math.floor(bottom / 3) * 3, math.floor(top / 3) * 3 + 1, 3):
        for tile_lon in range(math.floor(left / 3) * 3, math.floor(right / 3) * 3 + 1, 3):
            name_tile = tile_name(tile_lat, tile_lon)
            url = f"{BASE}/ESA_WorldCover_10m_2021_v200_{name_tile}_Map.tif"
            c0 = max(0, math.ceil((tile_lon - left) / dx - 0.5))
            c1 = min(N, math.ceil((tile_lon + 3 - left) / dx - 0.5))
            r0 = max(0, math.ceil((top - (tile_lat + 3)) / dy - 0.5))
            r1 = min(N, math.ceil((top - tile_lat) / dy - 0.5))
            if c0 >= c1 or r0 >= r1:
                continue
            print(f"{name}: reading {name_tile}", flush=True)
            with rasterio.open(url) as source:
                window = from_bounds(left + c0 * dx, top - r1 * dy,
                                     left + c1 * dx, top - r0 * dy,
                                     transform=source.transform)
                result[r0:r1, c0:c1] = source.read(
                    1, window=window, out_shape=(r1-r0, c1-c0),
                    resampling=Resampling.nearest,
                )
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{name}.bin").write_bytes(result.tobytes())
    (OUT / f"{name}.json").write_text(json.dumps({
        "width": N, "height": N, "span": span,
        "source": "ESA WorldCover 2021 v200", "site": meta["site"],
        "license": "CC BY 4.0",
    }, indent=2) + "\n")
    print(f"{name}: classes {np.unique(result, return_counts=True)}", flush=True)


if __name__ == "__main__":
    for site in sys.argv[1:] or ["mountain", "rift", "coast", "glacier", "basin", "fault"]:
        build(site)
