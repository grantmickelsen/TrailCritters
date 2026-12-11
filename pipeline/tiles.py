import gzip
from collections import defaultdict
from unittest.mock import patch

import mapbox_vector_tile
import mercantile
from pmtiles.writer import write
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from shapely import clip_by_rect


def archives(root, rows):
    manifest = []
    compress = gzip.compress
    def fixed(data):
        return compress(data, mtime=0)

    def save(tiles, tag):
        path = root/f"trails-{tag}.pmtiles"
        west,south,east,north = zip(*(mercantile.bounds(t) for t, _ in tiles))
        bounds = [min(west), min(south), max(east), max(north)]
        with write(path) as writer, patch("gzip.compress", fixed):
            for t, data in tiles:
                writer.write_tile(zxy_to_tileid(t.z,t.x,t.y), data)
            writer.finalize(dict(tile_compression=Compression.GZIP, tile_type=TileType.MVT,
                                 min_lon_e7=int(bounds[0]*1e7), min_lat_e7=int(bounds[1]*1e7),
                                 max_lon_e7=int(bounds[2]*1e7), max_lat_e7=int(bounds[3]*1e7)),
                            {"vector_layers":[{"id":"trails","fields":{"trail_id":"String","name":"String"}},
                                               {"id":"richness","fields":{"trail_id":"String"}}]})
        if path.stat().st_size > 4*1024**2:
            raise ValueError("Archive exceeds 4 MiB")
        manifest.append(dict(path=path.name,bounds=bounds,min=tiles[0][0].z,max=tiles[-1][0].z))

    for lo,hi in ((4,8),(9,10),(11,11),(12,12)):
        buckets = defaultdict(list)
        for row in rows:
            for t in mercantile.tiles(*row["bounds"],range(lo,hi+1)):
                buckets[t].append(row)
        batch, size = [], 0
        for t, rows_in_tile in sorted(buckets.items(),key=lambda p:(p[0].z,p[0].x,p[0].y)):
            bounds = mercantile.xy_bounds(t)
            pixel = (bounds.right-bounds.left)/4096
            x,y,u,v = bounds
            margin = 8 * pixel
            features = []
            for row in rows_in_tile:
                if t.z < 8 and row["length_m"] < 4*pixel:
                    continue
                geom = clip_by_rect(row["web"], x-margin,y-margin,u+margin,v+margin).simplify(pixel*1.3)
                if geom.is_empty or geom.length < pixel:
                    continue
                features.append(dict(geometry=geom,properties=dict(trail_id=row["id"],name=row["name"])))
            if not features:
                continue
            layers = [{"name":"trails","features":features}]
            if t.z == 12:
                markers = []
                for row in rows_in_tile:
                    if row["rich"] and mercantile.tile(*row["anchor"],12) == t:
                        from shapely.geometry import Point
                        markers.append(dict(geometry=Point(*mercantile.xy(*row["anchor"])),
                                            properties={"trail_id": row["id"]}))
                if markers:
                    layers.append({"name":"richness","features":markers})
            encoded = mapbox_vector_tile.encode(layers, default_options={"quantize_bounds":bounds})
            data = fixed(encoded)
            if batch and size+len(data)>3900000:
                save(batch,str(len(manifest)))
                batch,size = [],0
            batch.append((t,data))
            size += len(data)
        if batch:
            save(batch,str(len(manifest)))
    return manifest
