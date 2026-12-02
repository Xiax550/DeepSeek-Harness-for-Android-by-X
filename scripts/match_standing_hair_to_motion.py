"""Match every resting pose's hair to animation without changing body artwork."""
import json
from pathlib import Path
import numpy as np
from PIL import Image
from build_character_motion_atlas import ROOT, CLIPS, hair_palette, match_hair, registered_frame

reference = ROOT / 'payload/opt/dsh/android/ball-web/reference'
backup = ROOT / 'assets/character/palette-originals'
backup.mkdir(parents=True, exist_ok=True)
model = json.loads((reference / 'model.json').read_text(encoding='utf-8'))
pose_files = {pose: [model['views'][pose]['file']] +
              [item['file'] for item in model['expressions'].get(pose, {}).values()]
              for pose in ('stand-front', 'sit-front', 'sleep-front')}
files = list(dict.fromkeys(file for group in pose_files.values() for file in group))
original_path = backup / Path(files[0]).name
if not original_path.exists():
    Image.open(reference / files[0]).save(original_path)
original = Image.open(original_path).convert('RGBA')
motion = []
for folder, _, _ in CLIPS.values():
    motion += [registered_frame(Image.open(path).convert('RGBA'))
               for path in sorted((ROOT / 'output/imagegen' / folder / 'frames').glob('*.png'))[::10]]
target = hair_palette(motion)
delta = np.clip((target - hair_palette([original])) * 1.7, [-22, -12, -12], [22, 12, 12])
pose_deltas = {}
for pose, group in pose_files.items():
    for filename in group:
        saved = backup / Path(filename).name
        if not saved.exists():
            Image.open(reference / filename).save(saved)
    base = Image.open(backup / Path(group[0]).name).convert('RGBA')
    adjustment = delta.copy() if pose == 'stand-front' else np.zeros(3)
    if pose != 'stand-front':
        # Keep one fixed correction across each pose and its expression patches.
        # Solve against the immutable image, never accumulate edits on an export.
        for _ in range(8):
            error = target - hair_palette([match_hair(base, adjustment)])
            if np.linalg.norm(error) < 1:
                break
            adjustment = np.clip(adjustment + error * 1.5, [-30, -15, -15], [30, 15, 15])
    pose_deltas[pose] = adjustment.tolist()
    for filename in group:
        frame = Image.open(backup / Path(filename).name).convert('RGBA')
        match_hair(frame, adjustment).save(reference / filename)
report = {'basis': 'unmodified-animation-source-hair', 'targetLab': target.tolist(),
          'standingDeltaLab': delta.tolist(), 'poseDeltaLab': pose_deltas, 'files': files,
          'policy': 'all-rest-pose-hair-and-expression-patches-only; alpha-and-excluded-colors-unchanged'}
(reference / 'standing-hair-palette.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report))
