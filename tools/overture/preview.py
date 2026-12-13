"""Render a local, aggregate-only map. All map lines are public trail geometry."""
from pathlib import Path
import os

from PIL import Image, ImageDraw, ImageFont
from shapely.geometry import box

from pipeline.geometry import lines
from .coverage import union


BG = '#f8f6ee'
INK = '#172a26'
MUTED = '#435853'
EDGE = '#d2dbd3'
COLORS = ('#17775b', '#0b639d', '#a35421')
COMMON = {'8080937': 'California ground squirrel', '2482598': "Steller’s jay"}


def font(size, bold=False):
    candidates = [Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts' / ('segoeuib.ttf' if bold else 'segoeui.ttf'),
                  Path('/usr/share/fonts/truetype/dejavu') / ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')]
    for path in candidates:
        if path.exists():
            return ImageFont.truetype(str(path), size)
    return ImageFont.load_default(size)


def viewport(frame, bounds):
    x0, y0, x1, y1 = frame
    a,b,c,d = bounds
    scale = min((x1-x0)/(c-a), (y1-y0)/(d-b))
    cx, cy = (x0+x1)/2, (y0+y1)/2

    def screen(x, y):
        return cx + (x-(a+c)/2)*scale, cy - (y-(b+d)/2)*scale

    clip = box((a+c)/2+(x0-cx)/scale, (b+d)/2-(y1-cy)/scale,
               (a+c)/2+(x1-cx)/scale, (b+d)/2-(y0-cy)/scale)
    return screen, scale, clip


def draw_map(draw, geoms, frame, bounds, overlay=None):
    screen, scale, clip = viewport(frame, bounds)
    draw.rounded_rectangle(frame, radius=14, fill='#eaf0e9', outline=EDGE, width=2)
    x0,y0,x1,y1 = frame
    for x in range(x0+46,x1-8,48):
        draw.line((x,y0+5,x,y1-5), fill='#dfe8de')
    for y in range(y0+46,y1-8,48):
        draw.line((x0+5,y,x1-5,y), fill='#dfe8de')
    for idx in (2,1,0):
        for part in lines(geoms[idx].intersection(clip)):
            pts = [screen(*xy) for xy in part.coords]
            draw.line(pts, fill='#f9fcf7', width=12, joint='curve')
            draw.line(pts, fill=COLORS[idx], width=7, joint='curve')
    if overlay is not None:
        for part in lines(overlay.intersection(clip)):
            draw.line([screen(*xy) for xy in part.coords], fill='#152b27', width=2, joint='curve')
    metres = 50 if overlay is not None else 500
    bottom, left = y1-24, x0+20
    draw.line((left,bottom,left+metres*scale,bottom), fill=INK, width=3)
    draw.text((left,bottom-5), f'{metres} m', font=font(14), fill=INK, anchor='ls')
    draw.text((x1-21,y0+18), '↑ N', font=font(14,True), fill=INK, anchor='rs')
    return screen


def render(dest, fork, geoms, publish, overlay):
    if not publish:
        return
    shared = max(lines(geoms[0]), key=lambda g: g.length)
    endpoints = list(shared.boundary.geoms)
    fork_point = min(endpoints, key=lambda p: sum(p.distance(g) for g in geoms[1:]))
    start = max(endpoints, key=lambda p: p.distance(fork_point))
    image = Image.new('RGB', (1200, 790), BG)
    draw = ImageDraw.Draw(image)
    draw.text((24,25), 'YOSEMITE NATIONAL PARK', font=font(16,True), fill=COLORS[0])
    draw.text((24,51), 'Where wildlife was reported', font=font(38,True), fill=INK)
    draw.text((25,104), 'Mist Trail and John Muir Trail  ·  December 2026 evidence review', font=font(19), fill=MUTED)
    screen = draw_map(draw, geoms, (24,151,720,705), union(geoms[:2]).buffer(260).bounds)
    x,y = screen(*fork_point.coords[0])
    draw.ellipse((x-7,y-7,x+7,y+7), fill=INK, outline='white', width=2)
    draw.text((x+13,y-14), 'Fork', font=font(18,True), fill=INK, stroke_width=3, stroke_fill='#eaf0e9')
    x,y = screen(*start.coords[0])
    draw.text((x+10,y+8), 'Happy Isles', font=font(16,True), fill=INK, stroke_width=3, stroke_fill='#eaf0e9')
    rejoin = max(geoms[2].boundary.geoms, key=lambda p: p.distance(fork_point))
    x,y = screen(*rejoin.coords[0])
    draw.ellipse((x-6,y-6,x+6,y+6), fill=INK, outline='white', width=2)
    draw.text((x-11,y-12), 'Rejoin', font=font(16,True), anchor='ra', fill=INK,
              stroke_width=3, stroke_fill='#eaf0e9')
    draw.text((749,153), 'At the fork', font=font(21,True), fill=INK)
    draw.text((1174,164), 'Overture in dark lines', font=font(14), fill=MUTED, anchor='rm')
    sub = draw_map(draw, geoms, (747,184,1176,395), fork_point.buffer(120).bounds, overlay=overlay)
    x,y = sub(*fork_point.coords[0])
    draw.ellipse((x-6,y-6,x+6,y+6), fill=INK, outline='white', width=2)
    y = 414
    for i, area in enumerate(fork['geometry']):
        draw.line((750,y+12,779,y+12), fill=COLORS[i], width=6)
        draw.text((790,y), area['name'], font=font(19,True), fill=INK)
        y += 29
        if i in publish:
            for row in publish[i][:2]:
                name = COMMON.get(row['species'],row['scientific'])
                draw.text((790,y), f'{name}  ·  {row["detections"]} visits', font=font(17), fill=MUTED)
                y += 24
        else:
            draw.text((790,y), 'Outside the wildlife review scope', font=font(17), fill=MUTED)
            y += 25
        y += 12
    draw.text((25,722), 'Visit counts reflect reporting effort. A visit is one observer on one local day.',
              font=font(16), fill=MUTED)
    draw.text((25,748), 'Trail geometry © OpenStreetMap contributors / Overture Maps  ·  ODbL  ·  GBIF 10.15468/dl.3tj2zd',
              font=font(15), fill=MUTED)
    image.save(dest, optimize=True)
