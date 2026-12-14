import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
import rasterio
import shapely
from rasterio.transform import from_bounds

from tools.dioramas import build, channels, shard


class Dioramas(unittest.TestCase):
    def test_downstream_order_and_disjoint_clips(self):
        line = shapely.LineString([(3, 1.5), (-1, 1.5), (-1, 0.5), (3, 0.5)])
        index = shapely.STRtree([line]), [True]
        self.assertEqual(channels(index, [0, 0, 2, 2]), [
            {"river": True, "points": [[4096, 1024], [0, 1024]]},
            {"river": True, "points": [[0, 3072], [4096, 3072]]},
        ])
        self.assertEqual(channels(index, [4, 4, 6, 6]), [])

    def test_mosaic_pack(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "test-release"
            folder.mkdir()
            pins = {}
            for name, values in [
                ("dem.tif", np.arange(64 * 64, dtype="float32").reshape(64, 64) - 2050),
                ("cover.tif", np.full((64, 64), 10, dtype="uint8")),
            ]:
                with rasterio.open(root / name, "w", driver="GTiff", width=64, height=64,
                                   count=1, dtype=values.dtype, crs="EPSG:4326",
                                   transform=from_bounds(-121, 36, -120, 37, 64, 64)) as dst:
                    dst.write(values, 1)
                pins[name] = hashlib.sha256((root / name).read_bytes()).hexdigest()
            (root / "current.json").write_text(json.dumps({"release": folder.name}))
            (folder / "meta.json").write_text(json.dumps({"sample": False, "inputs": pins}))
            trail = {"id": "test", "bounds": [-120.6, 36.4, -120.4, 36.6]}
            hike = {"id": "hike-test", "bounds": [-120.65, 36.35, -120.35, 36.65]}
            trail["hike"] = hike
            (folder / "trail-0.json").write_text(json.dumps({"test": trail}))
            build(root, root / "rasters", "current.json", root / "terrain")
            pack = root / "terrain" / folder.name / f"{shard('test')}.bin"
            model = json.loads(gzip.decompress(pack.read_bytes()))["test"]
            self.assertEqual(len(model["z"]), model["size"] ** 2)
            self.assertLess(model["z"][0], 0)
            self.assertGreater(model["z"][-1], 0)
            self.assertEqual(set(model["cover"]), {10})
            hike_pack = root / "terrain" / folder.name / f"{shard(hike['id'])}.bin"
            route_grid = json.loads(gzip.decompress(hike_pack.read_bytes()))[hike["id"]]
            self.assertLess(route_grid["bounds"][0], model["bounds"][0])
            self.assertGreater(route_grid["bounds"][2], model["bounds"][2])
