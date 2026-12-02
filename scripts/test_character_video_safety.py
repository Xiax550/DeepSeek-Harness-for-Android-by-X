"""Offline-only generation retry safety tests; no API calls or billing."""
import unittest
from generate_character_wake_video import retryable


class VideoSafety(unittest.TestCase):
    def test_only_uncreated_arrearage_task_is_retryable(self):
        self.assertTrue(retryable({'status': 'submit_failed', 'code': 'Arrearage'}))
        for record in [
            {'status': 'RUNNING', 'code': 'Arrearage'},
            {'status': 'submit_failed', 'code': 'Arrearage', 'task_id': 'charged-task'},
            {'status': 'submit_failed', 'code': 'Timeout'},
            {'status': 'needs_visual_review'}, {},
        ]:
            self.assertFalse(retryable(record))


if __name__ == '__main__':
    unittest.main()
