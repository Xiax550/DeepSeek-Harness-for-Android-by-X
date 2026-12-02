"""Prepare non-destructive, identity-preserving inputs for motion-pose edits."""
import json
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'payload/opt/dsh/android/ball-web/reference'
SOURCE = ROOT / 'assets/character/file_00000000b14481f586c88e3beafdd891.png'
OUT = ROOT / 'output/imagegen/qwen-motion-sp31'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    stand = Image.open(ASSETS / 'stand-front.png').convert('RGBA')
    w = 700
    h = round(stand.height * w / stand.width)
    stand = stand.resize((w, h), Image.Resampling.LANCZOS)
    target = Image.new('RGBA', (1024, 1024), (0, 255, 0, 255))
    target.alpha_composite(stand, ((1024 - w) // 2, 970 - h))
    target.convert('RGB').save(OUT / 'edit-base-stand.png', optimize=True)
    sit = Image.open(ASSETS / 'sit-front.png').convert('RGBA')
    scale = min(768 / sit.width, 768 / sit.height)
    size = (round(sit.width * scale), round(sit.height * scale))
    sit = sit.resize(size, Image.Resampling.LANCZOS)
    reference = Image.new('RGBA', (1024, 1024), (0, 255, 0, 255))
    reference.alpha_composite(sit, ((1024 - size[0]) // 2, 970 - size[1]))
    reference.convert('RGB').save(OUT / 'reference-sit.png', optimize=True)
    Image.open(SOURCE).convert('RGB').save(OUT / 'reference-original-sheet.jpg', quality=94)
    (OUT / 'edit-inputs.json').write_text(json.dumps({
        'source': str(SOURCE),
        'base': 'edit-base-stand.png',
        'references': ['reference-original-sheet.jpg', 'reference-sit.png'],
        'dimensions': [1024, 1024],
        'operation': 'copy inputs only; original model assets remain untouched'
    }, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('Prepared three non-destructive image references.')


if __name__ == '__main__':
    main()
