"""Timeline and packaging invariants, not an anatomy/visual approval test."""
import json
import hashlib
import unittest
from pathlib import Path

from PIL import Image
import numpy as np

from build_character_motion_atlas import ROOT, CLIPS, DEST, source_time, motion_midpoint, match_hair, hair_weight, palette_curves, match_palette, endpoint, lock_endpoint


class MotionTests(unittest.TestCase):
    def test_endpoint_mix_uses_premultiplied_color(self):
        visible = Image.new('RGBA', (1, 1), (180, 100, 230, 255))
        transparent = Image.new('RGBA', (1, 1), (0, 0, 0, 0))
        mixed = lock_endpoint(visible, transparent, .5).getpixel((0, 0))
        self.assertEqual(mixed[:3], (180, 100, 230))
        self.assertEqual(mixed[3], 128)
        self.assertEqual(lock_endpoint(visible, transparent, 0).tobytes(), visible.tobytes())
        self.assertEqual(lock_endpoint(visible, transparent, 1).tobytes(), transparent.tobytes())

    def test_palette_identity_retains_alpha_and_colors(self):
        original = endpoint('stand-front')
        curves = palette_curves([original], original)
        adjusted = np.asarray(match_palette(original, curves))
        before = np.asarray(original)
        self.assertTrue(np.array_equal(adjusted[:, :, 3], before[:, :, 3]))
        self.assertLessEqual(np.abs(adjusted.astype(int)-before.astype(int)).max(), 1)

    def test_hair_adjustment_preserves_skin_eyes_costume_and_alpha(self):
        colors = [(230, 190, 180, 255), (30, 80, 240, 255), (195, 110, 220, 255),
                  (240, 240, 245, 255), (80, 95, 180, 255), (80, 95, 180, 0)]
        frame = Image.new('RGBA', (len(colors), 1))
        frame.putdata(colors)
        adjusted = np.asarray(match_hair(frame, np.array([8, -3, 2], np.float32)))
        source = np.asarray(frame)
        self.assertTrue(np.array_equal(adjusted[:, :, 3], source[:, :, 3]))
        for index in [0, 1, 2, 3, 5]:
            self.assertTrue(np.array_equal(adjusted[0, index], source[0, index]))
        self.assertGreater(hair_weight(frame)[0, 4], 0)
        self.assertFalse(np.array_equal(adjusted[0, 4], source[0, 4]))

    def test_midpoint_keeps_transparency_and_static_pose(self):
        frame = Image.new('RGBA', (64, 64))
        frame.paste((180, 100, 230, 255), (20, 16, 44, 56))
        self.assertEqual(motion_midpoint(frame, frame).tobytes(), frame.tobytes())

    def test_timeline_monotonic_and_bounded(self):
        for _, (_, _, knots) in CLIPS.items():
            values = [source_time(i / 1000, knots) for i in range(1001)]
            self.assertEqual(values, sorted(values))
            self.assertEqual(source_time(-1, knots), knots[0][1])
            self.assertEqual(source_time(2, knots), knots[-1][1])

    def test_knot_velocity_has_no_instantaneous_change(self):
        epsilon = 1e-6
        for _, (_, _, knots) in CLIPS.items():
            for p, _ in knots[1:-1]:
                left = (source_time(p, knots) - source_time(p-epsilon, knots)) / epsilon
                right = (source_time(p+epsilon, knots) - source_time(p, knots)) / epsilon
                self.assertAlmostEqual(left, right, delta=.002)

    def test_atlases_transparent_and_fixed_size(self):
        spec = json.loads((DEST / 'clips.json').read_text(encoding='utf-8'))
        for clip in spec['clips'].values():
            self.assertEqual(clip['fps'], 40)
            self.assertEqual(clip['encoding'], 'lossless-webp')
            self.assertEqual(clip['registration']['policy'],
                             'uniform-whole-body-scale-and-ground-only; no-part-warping')
            self.assertEqual(len(clip['registration']['sourceFrames']), (clip['frames'] + 1) // 2)
            self.assertEqual(clip['colorPalette']['reference'], 'stand-front')
            self.assertEqual(clip['interpolation'], 'bidirectional-dis-premultiplied-rgba')
            self.assertEqual(len(clip['files']), (clip['frames'] + spec['framesPerAtlas'] - 1) // spec['framesPerAtlas'])
            for file in clip['files']:
                self.assertEqual(Path(file).name, file)
                with Image.open(DEST / file) as atlas:
                    self.assertEqual(atlas.size, (1280, 1024))
                    self.assertEqual(atlas.mode, 'RGBA')
                    self.assertEqual(atlas.getpixel((0, 0))[3], 0)

    def test_motion_keeps_source_and_matching_whole_body_endpoints(self):
        spec = json.loads((DEST / 'clips.json').read_text(encoding='utf-8'))
        # Speed and palette edits must not silently replace character/body artwork.
        retained_sources = {
            'wake': '01272448b89870ae3df40cfcec6cfb8989cc151be9f87b83a828d7b8b274276b',
            'stretch': '9e00925196922dc801a4bea0d7e59103f5f658569f234240f11c5804b3de47fc',
            'sit': '01d5df0a5127666ccdfcb8791979cf7bb272b645ea659c28acfd3a77d64df130',
            'lie': '1e57d97d3be82568e7f665be473f67bd26fda1aa7fbdb47d4cb37a7f9d66bb52',
        }
        self.assertEqual(set(spec['clips']), set(retained_sources))
        for name, clip in spec['clips'].items():
            source = ROOT / 'output/imagegen' / CLIPS[name][0] / 'wake.mp4'
            self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), clip['sourceVideoSha256'])
            self.assertEqual(clip['sourceVideoSha256'], retained_sources[name])
            for index, pose in ((clip['firstFrame'], clip['endpoints'][0]),
                                (clip['frames'] - 1, clip['endpoints'][1])):
                with Image.open(DEST / clip['files'][index // 20]) as atlas:
                    x, y = index % 20 % 5 * 256, index % 20 // 5 * 256
                    actual = np.asarray(atlas.crop((x, y, x + 256, y + 256))).astype(float)
                expected = np.asarray(endpoint(pose)).astype(float)
                self.assertLessEqual(np.abs(actual[:, :, 3] - expected[:, :, 3]).max(), 0)
                visible = expected[:, :, 3] > 200
                self.assertEqual(np.abs(actual[:, :, :3] - expected[:, :, :3])[visible].max(), 0,
                                name + ': endpoint must retain whole body and matching palette')


if __name__ == '__main__':
    unittest.main()
