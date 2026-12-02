"""Review-only, resumable Alibaba first/last-frame motion trial. No personal inputs."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from PIL import Image

from edit_motion_dashscope import ROOT, safe_error

API = 'https://dashscope.aliyuncs.com/api/v1'
MODEL = 'wan2.7-i2v-2026-04-25'
OUT = ROOT / 'output/imagegen/wake-video-v1'
INPUTS = ROOT / 'assets/character/motion-inputs/wake-video-v1'
PROMPT = (
    '固定摄像机，一个连续镜头，保持纯绿色背景不变，没有地面投影。'
    '同一个精致日系Q版蓝发女仆从趴着缓慢站起。'
    '先睁眼左右看看，头颈自然连接；双手放在肩膀下方撑地，'
    '缓缓抬起胸部，双膝收在身下，脚掌依次踏稳地面；'
    '重量从双手逐渐转移到双脚，再慢慢伸直膝盖和髋关节站起来。'
    '臀部不坐在地上，不要跪坐停顿。脊柱和四肢是完整连贯的身体，'
    '肩、肘、胯、膝保持自然承重，身体不拉长，不漂浮，不拼贴。'
    '保持首尾帧的人物脸、头身比例、蓝紫色卷发、花朵头饰、'
    '粉色交叉发夹、紫白女仆裙、围裙粉色X、白长袜、鞋子和蓝色尾巴完全一致。'
    '裙摆和头发自然随动作垂落，身体有稳定体积，脸部不变形。'
    '这是自然流畅的完整人物原画动画，不是骨骼拆件移动或两个图片交叉淡入。'
    '所有身体部分和头发始终完整可见，不放大镜头、不切镜、不旋转镜头。'
    '最后站在尾帧的位置，双脚落在同一地面高度，双手自然放松。'
    '无台词、无音乐、无音效。'
)
NEGATIVE = '断肢，肢体分离，身体拼贴，扭腰，坐下，跪坐，漂浮，脸变形，双重轮廓，溶解，换装，镜头移动，绿背景变化，地面阴影，多余手脚，文字'


def save(record):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'review.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def prepare(motion='wake'):
    INPUTS.mkdir(parents=True, exist_ok=True)
    paths = []
    poses = {
        'wake': [('sleep-front', .565), ('stand-front', .433)],
        'stretch': [('stand-front', .433)] * 2,
        'sit': [('stand-front', .433), ('sit-front', .6)],
        'lie': [('sit-front', .6), ('sleep-front', .565)],
    }[motion]
    for name, scale in poses:
        source = ROOT / 'payload/opt/dsh/android/ball-web/reference' / (name + '.png')
        im = Image.open(source).convert('RGBA')
        im = im.resize((round(im.width * scale * 3), round(im.height * scale * 3)), Image.Resampling.LANCZOS)
        frame = Image.new('RGBA', (768, 768), (0, 255, 0, 255))
        frame.alpha_composite(im, ((768 - im.width) // 2, 748 - im.height))
        path = INPUTS / (name + '.png')
        frame.convert('RGB').save(path)
        paths.append(path)
    return paths


def request_json(path, key, data=None):
    headers = {'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}
    if data is not None:
        headers['X-DashScope-Async'] = 'enable'
    request = Request(API + path, headers=headers,
                      data=json.dumps(data).encode('utf-8') if data is not None else None)
    with urlopen(request, timeout=90) as response:
        return json.load(response)


def retryable(record):
    # A task id means the provider may already have charged/started work.
    return record.get('status') == 'submit_failed' and record.get('code') == 'Arrearage' and not record.get('task_id')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--submit', action='store_true', help='Explicitly create one paid generation; never resubmit an existing job')
    parser.add_argument('--resume', action='store_true')
    parser.add_argument('--retry-failed', action='store_true', help='Retry only a rejected, uncreated Arrearage task')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--name', default='wake-video-v1')
    parser.add_argument('--prompt-file', type=Path)
    parser.add_argument('--duration', type=int, default=8)
    parser.add_argument('--motion', choices=('wake', 'stretch', 'sit', 'lie'), default='wake')
    args = parser.parse_args()
    global OUT, INPUTS
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', args.name):
        parser.error('Name must be a simple lowercase review folder name')
    if not 2 <= args.duration <= 15:
        parser.error('Duration must be within 2..15 seconds')
    OUT = ROOT / 'output/imagegen' / args.name
    INPUTS = ROOT / 'assets/character/motion-inputs' / args.name
    prompt = PROMPT
    if args.prompt_file:
        path = args.prompt_file.resolve(strict=True)
        if not path.is_relative_to((ROOT / 'output/imagegen').resolve()):
            parser.error('Prompt must be under project output/imagegen')
        prompt = path.read_text(encoding='utf-8').strip()
        if not prompt or len(prompt) > 5000:
            parser.error('Prompt must contain 1..5000 characters')
    record_path = OUT / 'review.json'
    if args.dry_run:
        print(json.dumps({'model': MODEL, 'resolution': '720P', 'duration': args.duration,
                          'prompt': prompt, 'inputs': [str(p) for p in prepare(args.motion)],
                          'production_assets_changed': False}, ensure_ascii=False))
        return 0
    key = os.environ.get('DASHSCOPE_API_KEY', '')
    if not key:
        parser.error('Configure DASHSCOPE_API_KEY locally; do not paste it in chat')
    if args.resume:
        record = json.loads(record_path.read_text(encoding='utf-8'))
        if not record.get('task_id'):
            parser.error('No saved task to resume')
    elif args.submit:
        previous = None
        if record_path.exists():
            previous = json.loads(record_path.read_text(encoding='utf-8'))
            if not args.retry_failed or not retryable(previous):
                parser.error('Existing review/job: use --resume; only taskless Arrearage can be explicitly retried')
        inputs = prepare(args.motion)
        negative = NEGATIVE if args.motion == 'wake' else NEGATIVE.replace('坐下，跪坐，', '')
        record = {'status': 'submitting', 'production_assets_changed': False,
                  'provider': 'Alibaba Cloud Model Studio', 'model': MODEL,
                  'prompt': prompt, 'negative_prompt': negative,
                  'parameters': {'duration': args.duration, 'resolution': '720P', 'prompt_extend': False,
                                 'watermark': False, 'seed': 2601103},
                  'sources': [{'path': str(p.relative_to(ROOT)), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}
                              for p in inputs]}
        if previous:
            record['previous_rejections'] = previous.get('previous_rejections', []) + [
                {k: previous.get(k) for k in ('status', 'code', 'http_status', 'request_id')}]
        save(record)
        media = [{'type': kind, 'url': 'data:image/png;base64,' + base64.b64encode(p.read_bytes()).decode('ascii')}
                 for kind, p in zip(('first_frame', 'last_frame'), inputs)]
        try:
            result = request_json('/services/aigc/video-generation/video-synthesis', key,
                                  {'model': record['model'], 'input': {'prompt': prompt, 'negative_prompt': negative,
                                                                    'media': media}, 'parameters': record['parameters']})
        except HTTPError as error:
            try:
                detail = json.loads(error.read(16384))
            except (ValueError, UnicodeError):
                detail = {'message': 'Non-JSON response omitted'}
            record.update(status='submit_failed', http_status=error.code, **safe_error(detail, key))
            save(record)
            print(json.dumps({k: record.get(k) for k in ('status', 'code', 'message', 'request_id')}, ensure_ascii=True))
            return 1
        record.update(safe_error(result, key))
        record['task_id'] = result.get('output', {}).get('task_id')
        record['status'] = result.get('output', {}).get('task_status', 'submit_failed')
        save(record)
        if not record['task_id']:
            print(json.dumps(record, ensure_ascii=False))
            return 1
    else:
        parser.error('Choose --submit, --resume or --dry-run')
    print(json.dumps({'task_id': record['task_id'], 'status': record['status']}), flush=True)
    deadline = time.monotonic() + 900
    while time.monotonic() < deadline:
        response = request_json('/tasks/' + record['task_id'], key)
        output = response.get('output', {})
        previous = record['status']
        record['status'] = output.get('task_status', 'UNKNOWN')
        record.update(safe_error(output, key))
        if 'usage' in response:
            record['usage'] = response['usage']
        save(record)
        if record['status'] != previous:
            print(json.dumps({'status': record['status']}), flush=True)
        if record['status'] == 'SUCCEEDED':
            url = output.get('video_url', '')
            if urlsplit(url).scheme != 'https':
                raise ValueError('Result must be HTTPS')
            destination = OUT / 'wake.mp4'
            if not destination.exists():
                # Storage fetch has no Authorization header. Save a partial
                # separately so an interrupted download can be safely retried.
                partial = OUT / 'wake.part'
                total = 0
                with urlopen(url, timeout=120) as stream, partial.open('wb') as target:
                    while True:
                        chunk = stream.read(1 << 20)
                        if not chunk:
                            break
                        total += len(chunk)
                        if total > 100 << 20:
                            raise ValueError('Video exceeds 100 MiB review limit')
                        target.write(chunk)
                with partial.open('rb') as header:
                    if header.read(12)[4:8] != b'ftyp':
                        raise ValueError('Not an MP4 result')
                partial.replace(destination)
            record['status'] = 'needs_visual_review'
            record['sha256'] = hashlib.sha256(destination.read_bytes()).hexdigest()
            save(record)
            print(json.dumps({'status': record['status'], 'file': str(destination)}))
            return 0
        if record['status'] in ('FAILED', 'CANCELED', 'UNKNOWN'):
            print(json.dumps(record, ensure_ascii=False))
            return 1
        time.sleep(15)
    print('Polling deadline reached. Resume the saved task; do not submit again.')
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
