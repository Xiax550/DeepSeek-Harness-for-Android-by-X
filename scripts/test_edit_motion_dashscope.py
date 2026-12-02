"""Offline safety checks; these tests never make a network request."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import edit_motion_dashscope as edit


class EditMotionTests(unittest.TestCase):
    def setUp(self):
        self.reference = edit.ROOT / 'payload/opt/dsh/android/ball-web/reference/stand-front.png'

    def test_artwork_request_has_one_text_and_no_prompt_rewriting(self):
        body, sources = edit.build_request([self.reference], 'Preserve the costume', 'test-model', '1024*1024')
        contents = body['input']['messages'][0]['content']
        self.assertEqual(len(contents), 2)
        self.assertTrue(contents[0]['image'].startswith('data:image/png;base64,'))
        self.assertEqual(contents[1], {'text': 'Preserve the costume'})
        self.assertFalse(body['parameters']['prompt_extend'])
        self.assertEqual(body['parameters']['n'], 1)
        self.assertEqual(len(sources[0]['sha256']), 64)

    def test_personal_or_unapproved_paths_never_upload(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'personal.png'
            file.write_bytes(b'not-an-image')
            with self.assertRaisesRegex(ValueError, 'personal photos'):
                edit.resolve_reference(file)

    def test_project_review_draft_can_be_used_for_a_second_pass(self):
        draft = edit.OUTPUT / 'identity-redraw-qwen-v2' / 'wake-keypose-qwen21-v2.png'
        if not draft.exists():
            self.skipTest('Second-pass project draft is not present')
        _, source = edit.resolve_reference(draft)
        self.assertTrue(source['path'].replace('\\', '/').startswith('output/imagegen/'))

    def test_reference_count_is_bounded(self):
        for images in ([], [self.reference] * 4):
            with self.assertRaises(ValueError):
                edit.build_request(images, 'test', 'test', '1024*1024')

    def test_api_errors_redact_key_and_ignore_payloads(self):
        result = edit.safe_error({'code': 'InvalidParameter', 'message': 'Failed: secret-value',
                                  'request_id': 'test-id', 'headers': 'secret-value',
                                  'input': 'base64-image'}, 'secret-value')
        self.assertEqual(result['code'], 'InvalidParameter')
        self.assertEqual(result['request_id'], 'test-id')
        self.assertNotIn('secret-value', json.dumps(result))
        self.assertNotIn('input', result)
        self.assertNotIn('headers', result)

    def test_dry_run_neither_reads_key_nor_calls_network(self):
        environment_get = edit.os.environ.get
        def guarded_get(name, *args):
            if name == 'DASHSCOPE_API_KEY':
                raise AssertionError('Key read in dry run')
            return environment_get(name, *args)
        args = ['edit_motion_dashscope.py', '--image', str(self.reference),
                '--prompt', str(edit.ROOT / 'output/imagegen/qwen-motion-sp31/minimal-pose-edit.txt'),
                '--output', str(edit.OUTPUT / 'safety-test-never-created/draft.png'), '--dry-run']
        with patch('sys.argv', args), patch.object(edit, 'urlopen') as network, \
                patch.object(edit.os.environ, 'get', side_effect=guarded_get), \
                patch('builtins.print'):
            self.assertEqual(edit.main(), 0)
        network.assert_not_called()

    def test_production_output_is_rejected_before_network(self):
        args = ['edit_motion_dashscope.py', '--image', str(self.reference), '--prompt', 'unused.txt',
                '--output', str(self.reference)]
        with patch('sys.argv', args), patch.object(edit, 'urlopen') as network, \
                patch('sys.stderr'), self.assertRaises(SystemExit):
            edit.main()
        network.assert_not_called()


if __name__ == '__main__':
    unittest.main()
