"""Record failed redraw trials without promoting any asset into production."""
import hashlib
import json

from PIL import Image, ImageDraw

from prepare_character_identity_redraw import ROOT, OUT


def main():
    results = ROOT / 'output/imagegen/identity-redraw-v1'
    before = json.loads((OUT / 'inputs.json').read_text(encoding='utf-8'))['fixedPoseHashes']
    reference = ROOT / 'payload/opt/dsh/android/ball-web/reference'
    unchanged = all(hashlib.sha256((reference / name).read_bytes()).hexdigest() == digest
                    for name, digest in before.items())
    if not unchanged:
        raise RuntimeError('Fixed reference artwork changed during review')
    report = {'completed': False, 'production_assets_changed': False, 'fixed_pose_hashes_unchanged': unchanged,
              'provider': 'Alibaba Cloud Model Studio', 'approved': [], 'rejected': [], 'request_failures': [],
              'device_test': 'not run; no device in adb devices list',
              'next_step': 'A different editing workflow or manually corrected keyframes are required before animation replacement.'}
    for file in sorted(results.glob('*.review.json')):
        data = json.loads(file.read_text(encoding='utf-8'))
        image = file.name.replace('.review.json', '.png')
        if data['status'] != 'needs_visual_review':
            report['request_failures'].append({'file': file.name, 'code': data.get('code'),
                                                'http_status': data.get('http_status')})
            continue
        review = json.loads((results / image.replace('.png', '.visual-review.json')).read_text(encoding='utf-8'))
        if review['approved']:
            raise RuntimeError('Unexpected approved asset; promotion is not part of this review script')
        report['rejected'].append({'file': image, 'reason': review['reason']})
    sheet = Image.new('RGB', (1152, 650), '#e8edf2')
    draw = ImageDraw.Draw(sheet)
    for col, (file, label) in enumerate([
        (reference / 'stand-front.png', 'APPROVED FIXED ART'),
        (results / 'wake-keypose-v3.png', 'REJECTED: changed headpiece/apron'),
        (results / 'wake-keypose-v4.png', 'REJECTED: added pins/moved X'),
    ]):
        art = Image.open(file).convert('RGBA')
        art.thumbnail((364, 590), Image.Resampling.LANCZOS)
        sheet.paste(art, (col * 384 + (384 - art.width) // 2, 48 + (590 - art.height) // 2), art)
        draw.text((col * 384 + 10, 15), label, fill='#222222')
    sheet.save(results / 'review-comparison.png')
    (results / 'review-summary.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
