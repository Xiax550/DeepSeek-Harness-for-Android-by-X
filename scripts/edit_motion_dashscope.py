"""Generate review-only motion artwork with the user-authorized Alibaba API."""
import argparse
import base64
import hashlib
import json
import mimetypes
import os
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'output/imagegen'
API = 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
SOURCE_ROOTS = (ROOT / 'assets/character',
                ROOT / 'payload/opt/dsh/android/ball-web/reference',
                # Review drafts are generated from the approved project artwork
                # and stay under the project-only output root. This permits a
                # constrained second-pass identity repair without allowing an
                # arbitrary local file or a personal photo to be uploaded.
                OUTPUT)


def resolve_reference(file):
    file = file.resolve(strict=True)
    if not any(file.is_relative_to(root.resolve()) for root in SOURCE_ROOTS):
        raise ValueError('Only project character artwork can be uploaded; personal photos are excluded')
    mime = mimetypes.guess_type(file.name)[0]
    if mime not in ('image/png', 'image/jpeg', 'image/webp'):
        raise ValueError('Expected PNG, JPEG or WebP character artwork')
    data = file.read_bytes()
    return ({'image': 'data:' + mime + ';base64,' + base64.b64encode(data).decode('ascii')},
            {'path': str(file.relative_to(ROOT)), 'sha256': hashlib.sha256(data).hexdigest()})


def build_request(images, prompt, model, size):
    if not 1 <= len(images) <= 3:
        raise ValueError('Alibaba image editing accepts one to three reference images')
    content, sources = [], []
    for file in images:
        image, source = resolve_reference(file)
        content.append(image)
        sources.append(source)
    content.append({'text': prompt})
    return {'model': model, 'input': {'messages': [{'role': 'user', 'content': content}]},
            'parameters': {'n': 1, 'size': size, 'prompt_extend': False, 'watermark': False}}, sources


def safe_error(data, key):
    # Store useful API diagnostics without echoing request headers or image data.
    result = {}
    for field in ('code', 'message', 'request_id', 'requestId'):
        value = data.get(field)
        if isinstance(value, (str, int)):
            result[field] = str(value).replace(key, '[redacted]')[:2000] if key else str(value)[:2000]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', type=Path, action='append', required=True)
    parser.add_argument('--prompt', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--model', default='qwen-image-2.0-pro')
    parser.add_argument('--size', default='1024*1024')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    output = args.output.resolve()
    if not output.is_relative_to(OUTPUT.resolve()) or output.suffix.lower() != '.png':
        parser.error('Output must be a PNG draft under output/imagegen; production assets cannot be overwritten')
    metadata = output.with_suffix('.review.json')
    if output.exists() or metadata.exists():
        parser.error('Draft or review metadata already exists; use a new output name')
    prompt = args.prompt.read_text(encoding='utf-8').strip()
    if not prompt:
        parser.error('Prompt is empty')
    body, sources = build_request(args.image, prompt, args.model, args.size)
    review = {'status': 'not_generated', 'provider': 'Alibaba Cloud Model Studio',
              'model': args.model, 'sources': sources, 'prompt': prompt,
              'parameters': body['parameters'], 'production_assets_changed': False}
    if args.dry_run:
        print(json.dumps({**review, 'prompt': '[validated]'}, ensure_ascii=True, indent=2))
        return 0
    key = os.environ.get('DASHSCOPE_API_KEY', '')
    if not key:
        parser.error('Set DASHSCOPE_API_KEY locally; never paste it into chat')
    output.parent.mkdir(parents=True, exist_ok=True)
    request = Request(API, data=json.dumps(body).encode('utf-8'),
                      headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'})
    try:
        with urlopen(request, timeout=240) as response:
            data = json.load(response)
        review.update(safe_error(data, key))
        urls = [item['image'] for choice in data.get('output', {}).get('choices', [])
                for item in choice.get('message', {}).get('content', []) if item.get('image')]
        if len(urls) != 1 or urlsplit(urls[0]).scheme != 'https':
            raise ValueError('Expected exactly one HTTPS image result')
        # Do not send API credentials to the image storage service.
        with urlopen(urls[0], timeout=120) as response:
            image = response.read(32 * 1024 * 1024 + 1)
        if len(image) > 32 * 1024 * 1024 or not image.startswith(b'\x89PNG\r\n\x1a\n'):
            raise ValueError('Result is not a PNG within the download size limit')
        with output.open('xb') as handle:
            handle.write(image)
        review.update(status='needs_visual_review', sha256=hashlib.sha256(image).hexdigest())
    except HTTPError as error:
        try:
            details = json.loads(error.read(16384))
        except (ValueError, UnicodeError):
            details = {'message': 'Non-JSON API error; raw body omitted'}
        review.update(status='request_failed', http_status=error.code, **safe_error(details, key))
    except (URLError, TimeoutError, ValueError) as error:
        review.update(status='request_failed', message=type(error).__name__)
    with metadata.open('x', encoding='utf-8') as handle:
        json.dump(review, handle, ensure_ascii=True, indent=2)
        handle.write('\n')
    print(json.dumps({k: v for k, v in review.items() if k not in ('prompt', 'sources')}, indent=2))
    return 0 if review['status'] == 'needs_visual_review' else 1


if __name__ == '__main__':
    raise SystemExit(main())
