"""Fetch a small public USGS 3DEP survey of Mount St. Helens' 1980 crater.

The simulator adapts the measured crater (rim, headwall, benches, breach) to
the edifice; it does not claim this is a rock scan. Requires Pillow:

    python3 scripts/fetch-crater.py

The service's 7 m sample spacing is not increased by resampling the export.
"""
import io
import json
from pathlib import Path
import struct
import urllib.parse
import urllib.request
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "assets" / "dem"
SERVICE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer"

# Centred on the 1980 crater, with enough margin for the north breach and the
# dome. This is the same public 3DEP bare-earth service used by the site DEMs.
LON, LAT = -122.1873, 46.2005
HALF_METRES = 1800
DLON = HALF_METRES / (111320 * np.cos(np.radians(LAT)))
DLAT = HALF_METRES / 110540
BBOX = f"{LON - DLON:.6f},{LAT - DLAT:.6f},{LON + DLON:.6f},{LAT + DLAT:.6f}"

QUERY = {
    "bbox": BBOX,
    "bboxSR": "4326",
    "imageSR": "32610",
    "size": "513,513",
    "format": "tiff",
    "pixelType": "F32",
    "interpolation": "RSP_BilinearInterpolation",
    "renderingRule": json.dumps({"rasterFunction": "None"}),
    "f": "pjson",
}

request = SERVICE + "/exportImage?" + urllib.parse.urlencode(QUERY)
with urllib.request.urlopen(request, timeout=120) as response:
    result = json.load(response)
with urllib.request.urlopen(result["href"], timeout=120) as response:
    image = Image.open(io.BytesIO(response.read()))
    heights = np.asarray(image, dtype=np.float64)
    if heights.shape != (513, 513) or not np.isfinite(heights).all():
        raise ValueError("Missing or invalid surveyed crater elevations")
    if heights.min() < 500 or heights.max() > 5000:
        raise ValueError("Unexpected elevation range for Mount St. Helens")

extent = result["extent"]
width = 513
height = 513
span_x = extent["xmax"] - extent["xmin"]
span_z = extent["ymax"] - extent["ymin"]
mpp = span_x / (width - 1)

# Locate the crater centre from the surveyed bowl instead of assuming the
# request was centred perfectly. Row zero is north, matching the DEM convention.
rows, columns = np.meshgrid(np.arange(height), np.arange(width), indexing="ij")
distance = np.hypot(columns - width / 2, rows - height / 2) * mpp
bowl = (heights < heights.min() + 650) & (distance < 900)
centre_x = float((columns[bowl] * (3000 - heights[bowl])).sum() / (3000 - heights[bowl]).sum())
centre_z = float((rows[bowl] * (3000 - heights[bowl])).sum() / (3000 - heights[bowl]).sum())

# Rim: the highest point along each ray. Sector radii recover the real,
# non-circular horseshoe outline; the north breach rays have no lip within the
# survey, so they inherit the median radius.
rim_radius = []
rim_elevation = []
for sector in range(72):
    angle = sector * np.pi / 36
    best_height, best_radius = -1e9, -1.0
    for radius in np.arange(180, 1550, 3.0):
        cx = int(round(centre_x + np.cos(angle) * radius / mpp))
        cz = int(round(centre_z + np.sin(angle) * radius / mpp))
        if not (0 <= cx < width and 0 <= cz < height):
            break
        if heights[cz, cx] > best_height:
            best_height, best_radius = float(heights[cz, cx]), float(radius)
    rim_radius.append(best_radius)
    rim_elevation.append(best_height)

rim_radius = np.asarray(rim_radius)
rim_elevation = np.asarray(rim_elevation)
has_lip = rim_radius > 600
mean_rim_radius = float(np.median(rim_radius[has_lip]))
floor = float(np.median(heights[distance < 350]))
rim = float(np.median(rim_elevation[has_lip]))
# Replace the open north sector with the median radius so it remains part of
# the crater bowl; its lower wall still provides the breach and spillway.
rim_radius[~has_lip] = mean_rim_radius
rim_radius = np.clip(rim_radius, mean_rim_radius * 0.82, mean_rim_radius * 1.28).tolist()

metadata = {
    "name": "Mount St. Helens 1980 crater",
    "source": "USGS 3D Elevation Program (3DEP), public domain",
    "service": SERVICE,
    "request": request,
    "width": width,
    "height": height,
    "spanX": span_x,
    "spanZ": span_z,
    "scale": 0.25,
    "encoding": "uint16 little-endian, elevation metres = stored * scale",
    "orientation": "north at row zero",
    "centrePx": [centre_x, centre_z],
    "floor": floor,
    "rim": rim,
    "rimRadius": mean_rim_radius,
    "rimRadiusByAngle": rim_radius,
    "extent": extent,
    "min": float(heights.min()),
    "max": float(heights.max()),
    "usage": "Surveyed 1980 crater morphology adapted to the simulated edifice; not a rock scan.",
}

OUT.mkdir(parents=True, exist_ok=True)
stored = np.round(heights * 4).astype("<u2")
(OUT / "sthelens.bin").write_bytes(stored.tobytes())
(OUT / "sthelens.json").write_text(json.dumps(metadata, indent=2) + "\n")
print(json.dumps({
    "centrePx": metadata["centrePx"],
    "span": [round(span_x, 1), round(span_z, 1)],
    "floor": round(floor, 1),
    "rim": round(rim, 1),
    "rimRadius": round(mean_rim_radius, 1),
    "min": round(metadata["min"], 1),
    "max": round(metadata["max"], 1),
}))
