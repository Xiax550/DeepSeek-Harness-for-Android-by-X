"""Prepare artwork-only identity references and a review-only pose board."""
import hashlib
import json
from pathlib import Path

from PIL import Image

from build_character_motion_atlas import ROOT, DEST, endpoint, source_time, CLIPS


OUT = ROOT / 'assets/character/motion-inputs/identity-redraw-v1'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    references = Image.new('RGBA', (1536, 1024), (0, 255, 0, 255))
    for index, name in enumerate(('stand-front', 'sit-front', 'sleep-front')):
        pose = endpoint(name, 512)
        references.alpha_composite(pose, (index * 512, 256))
    references.convert('RGB').save(OUT / 'fixed-pose-reference.png')
    spec = json.loads((DEST / 'clips.json').read_text(encoding='utf-8'))
    selected = [('sit', .45), ('sit', .7), ('lie', .4), ('lie', .68),
                ('wake', .63), ('stretch', .45)]
    board = Image.new('RGBA', (1536, 1024), (0, 255, 0, 255))
    frames = []
    for index, (name, progress) in enumerate(selected):
        clip = spec['clips'][name]
        frame = round(source_time(progress, CLIPS[name][2]) * clip['fps'])
        frame = max(clip.get('firstFrame', 0), min(clip['frames'] - 1, frame))
        atlas = Image.open(DEST / clip['files'][frame // 20]).convert('RGBA')
        x, y = frame % 20 % 5 * 256, frame % 20 // 5 * 256
        pose = atlas.crop((x, y, x + 256, y + 256)).resize((512, 512), Image.Resampling.LANCZOS)
        board.alpha_composite(pose, (index % 3 * 512, index // 3 * 512))
        if name == 'wake':
            target = Image.new('RGBA', (1024, 1024), (0, 255, 0, 255))
            target.alpha_composite(pose.resize((1024, 1024), Image.Resampling.LANCZOS))
            target.convert('RGB').save(OUT / 'single-wake-pose.png')
        frames.append({'cell': index, 'clip': name, 'progress': progress, 'frame': frame})
    board.convert('RGB').save(OUT / 'pose-edit-target.png')
    reference = ROOT / 'payload/opt/dsh/android/ball-web/reference'
    record = {'purpose': 'review-only consistent-character redraw', 'production_assets_changed': False,
              'frames': frames, 'fixedPoseHashes': {name: hashlib.sha256((reference / name).read_bytes()).hexdigest()
                                                   for name in ('stand-front.png', 'sit-front.png', 'sleep-front.png')}}
    (OUT / 'inputs.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'output': str(OUT), 'poses': len(frames), 'personal_photos': False}))


if __name__ == '__main__':
    main()
