"""镜头抖动自查（镜头抖动的 bug 一定要修好）。
读渲染日志里每帧的 "QA cam 帧 x y mpp"，换算成屏幕像素的运动：
  · 抖动：短时间（8 帧）内运动方向来回反转 2 次以上，且幅度超过 3 像素
  · 急变：相邻两帧速度变化超过 25 像素/帧（等于镜头突然加速或急停，看起来像跳一下）
  · 缩放急变：相邻两帧缩放速度变化超过 1.5%
用法：.venv/bin/python tools/qa_camera.py <渲染日志>
"""
import re
import sys
from pathlib import Path

import numpy as np

log = Path(sys.argv[1]).read_text(errors="ignore")
rows = {}
for m in re.finditer(r"QA cam (\d+) (-?[\d.]+) (-?[\d.]+) ([\d.]+)", log):
    rows[int(m.group(1))] = (float(m.group(2)), float(m.group(3)), float(m.group(4)))
fr = np.array(sorted(rows))
if not len(fr):
    print("日志里没有镜头记录"); sys.exit(1)
C = np.array([rows[k] for k in fr])
# 屏幕像素运动：世界位移 / 当前每像素米数
v = np.diff(C[:, :2], axis=0) / C[1:, 2:3]
sp = np.linalg.norm(v, axis=1)
acc = np.linalg.norm(np.diff(v, axis=0), axis=1)
zr = np.diff(np.log(C[:, 2]))
zacc = np.abs(np.diff(zr))
issues = []
for i in np.where(acc > 25)[0]:
    issues.append((int(fr[i + 1]), f"急变：速度变化 {acc[i]:.0f} 像素/帧"))
for i in np.where(zacc > 0.015)[0]:
    issues.append((int(fr[i + 1]), f"缩放急变 {zacc[i] * 100:.1f}%"))
# 抖动：8 帧窗口内速度方向反转（相邻速度点积为负、且两帧都在动）2 次以上
dots = np.einsum("ij,ij->i", v[:-1], v[1:])
rev = (dots < 0) & (sp[:-1] > 3) & (sp[1:] > 3)
for i in range(len(rev) - 8):
    if rev[i:i + 8].sum() >= 2:
        issues.append((int(fr[i + 1]), "抖动：8 帧内方向来回反转"))
# 相邻帧号连在一起的合并成一段报告
issues.sort()
merged = []
for f_, msg in issues:
    if merged and f_ - merged[-1][1] <= 30:
        merged[-1][1] = f_; merged[-1][2].add(msg.split("：")[0].split(" ")[0])
    else:
        merged.append([f_, f_, {msg.split("：")[0].split(" ")[0]}])
out = Path(__file__).resolve().parent.parent / "out/qa/camera.txt"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text("镜头问题（帧号区间、类型）：\n" + "\n".join(f"{a}–{b}（{a / 30:.1f}–{b / 30:.1f} 秒）：{'、'.join(sorted(t))}" for a, b, t in merged), encoding="utf-8")
print(f"镜头记录 {len(fr)} 帧，问题 {len(merged)} 段 → {out}")
for a, b, t in merged[:30]:
    print(f"  {a}–{b}（{a / 30:.1f}–{b / 30:.1f} 秒）：{'、'.join(sorted(t))}")
