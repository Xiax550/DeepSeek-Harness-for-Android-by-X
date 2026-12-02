"""Extract unwarped full-character video frames for visual review, never production."""
import argparse
import json
from pathlib import Path
import subprocess

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]


def chroma(image):
    pixels = np.array(image.convert('RGBA'))
    rgb = pixels[:, :, :3].astype(np.float32)
    dominance = rgb[:, :, 1] - np.maximum(rgb[:, :, 0], rgb[:, :, 2])
    alpha = np.clip((45 - dominance) / 35, 0, 1)
    pixels[:, :, 3] = np.round(alpha * 255).astype(np.uint8)
    # Remove only green screen spill; no body reconstruction or geometry warp.
    edge = (alpha > 0) & (alpha < 1)
    pixels[:, :, 1][edge] = np.minimum(pixels[:, :, 1][edge],
                                     np.maximum(pixels[:, :, 0][edge], pixels[:, :, 2][edge]))
    return Image.fromarray(pixels)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', type=Path, default=ROOT / 'output/imagegen/wake-video-v1')
    args = parser.parse_args()
    directory = args.directory.resolve()
    if not directory.is_relative_to((ROOT / 'output/imagegen').resolve()):
        parser.error('Review output must remain under output/imagegen')
    source = directory / 'wake.mp4'
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    size, fps = 320, 20
    # All frames share a single fixed canvas; never resize each pose to its bbox.
    command = [ffmpeg, '-v', 'error', '-i', str(source), '-an', '-vf',
               f'fps={fps},scale={size}:{size}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']
    raw = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         check=True, timeout=120).stdout
    frame_bytes = size * size * 3
    if len(raw) % frame_bytes:
        raise ValueError('Incomplete raw video frame')
    frames = [chroma(Image.frombytes('RGB', (size, size), raw[i:i + frame_bytes]))
              for i in range(0, len(raw), frame_bytes)]
    if not 2 <= len(frames) <= 320:
        raise ValueError('Unexpected video frame count')
    frames[0].save(directory / 'wake-keyed.webp', save_all=True, append_images=frames[1:],
                   duration=1000 // fps, loop=0, lossless=True, method=4)
    samples = np.linspace(0, len(frames) - 1, 20).round().astype(int)
    sheet = Image.new('RGB', (5 * size, 4 * (size + 24)), '#dce4eb')
    draw = ImageDraw.Draw(sheet)
    for slot, index in enumerate(samples):
        x, y = slot % 5 * size, slot // 5 * (size + 24)
        sheet.paste(frames[index], (x, y), frames[index])
        draw.text((x + 8, y + size + 5), f'{index / fps:.2f}s', fill='#202124')
    sheet.save(directory / 'wake-contact.png')
    frame_directory = directory / 'frames'
    frame_directory.mkdir(exist_ok=True)
    for index, frame in enumerate(frames):
        frame.save(frame_directory / f'{index:04d}.png')
    info = {'source': source.name, 'fps': fps, 'frames': len(frames), 'size': [size, size],
            'duration': len(frames) / fps, 'geometry': 'unwarped full frames; fixed canvas',
            'production_assets_changed': False, 'visual_approval': 'pending'}
    (directory / 'extraction.json').write_text(json.dumps(info, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(info, indent=2))


if __name__ == '__main__':
    main()
