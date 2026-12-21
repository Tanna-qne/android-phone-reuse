import io
import unittest
import urllib.error

import phone

SECRET = 'b' * 64


class FakePost:
    def __init__(self, take, done=None):
        self.take = take
        self.done = done
        self.calls = []

    def __call__(self, path, data):
        self.calls.append((path, data))
        if path == '/take':
            if isinstance(self.take, Exception):
                raise self.take
            return self.take
        if path == '/done':
            if isinstance(self.done, Exception):
                raise self.done
            return self.done if self.done is not None else {'ok': True}
        raise AssertionError('unexpected path ' + path)


class MainTest(unittest.TestCase):
    def run_main(self, post_factory, argv=()):
        out = []
        rc = phone.main(argv,
                        post_factory=post_factory,
                        prompt=lambda _: 'https://worker.example',
                        read_secret=lambda _: SECRET,
                        sleep=lambda _: None,
                        out=lambda *a, **k: out.append(' '.join(map(str, a))))
        return rc, '\n'.join(out)

    def test_idle_returns_zero_and_reports_nothing(self):
        post = FakePost(take={})
        rc, text = self.run_main(lambda u, k: post)
        self.assertEqual(rc, 0)
        self.assertIn('空闲', text)
        self.assertEqual([c[0] for c in post.calls], ['/take'])

    def test_success_reports_once(self):
        job = {'id': 't1', 'lease': 'l1', 'kind': 'ping'}
        post = FakePost(take=job)
        rc, text = self.run_main(lambda u, k: post)
        self.assertEqual(rc, 0)
        self.assertIn('已回传 ping', text)
        self.assertEqual([c[0] for c in post.calls], ['/take', '/done'])
        _, data = post.calls[1]
        self.assertEqual(data['id'], 't1')
        self.assertEqual(data['lease'], 'l1')
        self.assertEqual(data['result'], {'reply': 'pong'})

    def test_unauthorized_returns_nonzero_without_secret(self):
        err = urllib.error.HTTPError('https://worker.example/take', 401,
                                     'Unauthorized', None, None)
        post = FakePost(take=err)
        rc, text = self.run_main(lambda u, k: post)
        self.assertNotEqual(rc, 0)
        self.assertIn('401', text)
        self.assertNotIn(SECRET, text)

    def test_timeout_returns_nonzero(self):
        post = FakePost(take=TimeoutError('timed out'))
        rc, text = self.run_main(lambda u, k: post)
        self.assertNotEqual(rc, 0)
        self.assertNotIn(SECRET, text)

    def test_report_failure_returns_nonzero(self):
        job = {'id': 't1', 'lease': 'l1', 'kind': 'ping'}
        post = FakePost(take=job, done=OSError('connection reset'))
        rc, text = self.run_main(lambda u, k: post)
        self.assertNotEqual(rc, 0)
        self.assertIn('/done', [c[0] for c in post.calls])
        self.assertNotIn(SECRET, text)

    def test_invalid_task_returns_nonzero_without_report(self):
        post = FakePost(take={'id': 't1', 'lease': 'l1', 'kind': 'shell'})
        rc, text = self.run_main(lambda u, k: post)
        self.assertNotEqual(rc, 0)
        self.assertEqual([c[0] for c in post.calls], ['/take'])
        self.assertNotIn(SECRET, text)

    def test_bad_url_from_factory_returns_nonzero(self):
        def factory(u, k):
            raise ValueError('请输入 HTTPS Worker 根地址')
        rc, text = self.run_main(factory)
        self.assertNotEqual(rc, 0)
        self.assertNotIn(SECRET, text)


if __name__ == '__main__':
    unittest.main()
