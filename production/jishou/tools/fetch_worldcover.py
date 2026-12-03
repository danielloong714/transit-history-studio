"""从 ESA WorldCover 2021（10 米，CC BY 4.0）的云端 COG 里只裁出吉首这一块，存成 data/worldcover/jishou.tif。"""
import sys
from pathlib import Path
import rasterio
from rasterio.windows import from_bounds

ROOT = Path(__file__).resolve().parent.parent
URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N27E108_Map.tif"
W, S, E, N = 109.43, 28.09, 109.97, 28.57  # 盖住远景底图范围（render_basemap 的 wide 层）
# --region：吉首、凤凰、花垣、古丈四县市整块（存到 data/region/worldcover.tif）
REGION = "--region" in sys.argv
if REGION:
    W, S, E, N = 109.08, 27.68, 110.37, 29.07

with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif"):
    with rasterio.open("/vsicurl/" + URL) as src:
        win = from_bounds(W, S, E, N, src.transform)
        data = src.read(1, window=win)
        prof = src.profile.copy()
        prof.update(height=data.shape[0], width=data.shape[1], transform=src.window_transform(win), compress="deflate")
        out = (ROOT / "data/region/worldcover.tif") if REGION else ROOT / "data/worldcover/jishou.tif"
        with rasterio.open(out, "w", **prof) as dst:
            dst.write(data, 1)
import numpy as np
vals, cnt = np.unique(data, return_counts=True)
names = {10:"林地",20:"灌木",30:"草地",40:"耕地",50:"建成区",60:"裸地",80:"水体",90:"湿地",95:"红树林",100:"苔原"}
print(out, data.shape)
for v, c in zip(vals, cnt):
    print(f"  {names.get(int(v), v)}: {c/data.size*100:.1f}%")
