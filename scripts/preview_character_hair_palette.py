"""Render the fixed hair-color correction beside unmodified source drawings."""
import json
from PIL import Image, ImageDraw
import numpy as np
from build_character_motion_atlas import ROOT, CLIPS, endpoint, registered_frame, hair_palette, match_hair, palette_curves, match_palette

target = endpoint('stand-front')
palette = hair_palette([target])
sheet = Image.new('RGB', (256 * 3, 290 * len(CLIPS)), '#edf0f5')
draw = ImageDraw.Draw(sheet)
records = {}
for row, (name, (folder, _, _)) in enumerate(CLIPS.items()):
    files = sorted((ROOT / 'output/imagegen' / folder / 'frames').glob('*.png'))
    samples = [registered_frame(Image.open(path).convert('RGBA')) for path in files[::10]]
    delta = np.clip(palette - hair_palette(samples), [-10, -8, -8], [10, 8, 8])
    curves = palette_curves([match_hair(sample, delta) for sample in samples], target)
    frame = registered_frame(Image.open(files[len(files) // 2]).convert('RGBA'))
    for column, image in enumerate((target, frame, match_palette(match_hair(frame, delta), curves))):
        sheet.paste(image, (column * 256, row * 290), image)
    draw.text((8, row * 290 + 260), name + ': standing / source / matched', fill='#18202a')
    records[name] = {'delta': delta.tolist()}
destination = ROOT / 'build/hair-palette-comparison.png'
sheet.save(destination)
print(json.dumps({'preview': str(destination), 'clips': records}))
