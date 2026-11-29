import hashlib
import json
import os
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest.mock import Mock, patch

from . import ppt_ocr
from .admin_api import Fault
from .server import Gateway


IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='


class PptOcrTest(unittest.TestCase):
    def test_gateway_passes_one_authenticated_image_through_the_signed_ocr_route(self):
        with tempfile.TemporaryDirectory() as folder:
            gateway = Gateway(Path(folder) / 'gateway.db')
            gateway.add_user('ppt-ocr@example.test', 'test-ocr-login', 'zhiyun-subtitles')
            headers = {'X-App-Id': 'zhiyun-subtitles'}
            payload = {'image': 'data:image/png;base64,' + IMAGE}
            with self.assertRaises(Fault) as unauthorized:
                gateway.handle('POST', '/v1/ppt/ocr', headers, payload, 'test')
            self.assertEqual(unauthorized.exception.status, 401)
            _, _, login = gateway.handle('POST', '/v1/auth/login', headers,
                                         {'email': 'ppt-ocr@example.test', 'password': 'test-ocr-login'}, 'test')
            headers['Authorization'] = 'Bearer ' + login['token']
            response = Mock(status=200)
            response.read.return_value = json.dumps({'code': 10000, 'data': {'line_texts': ['签到二维码', 'PPT TEST']}}).encode()
            with patch.dict(os.environ, {ppt_ocr.ACCESS_KEY: 'test-access', ppt_ocr.SECRET_KEY: 'test-secret'}), \
                    patch('backend.ppt_ocr.http.client.HTTPSConnection') as connection:
                connection.return_value.getresponse.return_value = response
                self.assertTrue(gateway.handle('GET', '/v1/me', headers, {}, 'test')[2]['capabilities']['ppt_cloud_ocr'])
                with self.assertRaises(Fault) as invalid:
                    gateway.handle('POST', '/v1/ppt/ocr', headers, {'image': 'https://example.test/image'}, 'test')
                self.assertEqual(invalid.exception.code, 'ppt_ocr_invalid_image')
                self.assertEqual(gateway.handle('POST', '/v1/ppt/ocr', headers, payload, 'test'),
                                 (200, {}, {'text': '签到二维码\nPPT TEST'}))
                connection.assert_called_once_with(ppt_ocr.HOST, timeout=10)
                args, request = connection.return_value.request.call_args
                self.assertEqual(args, ('POST', '/?Action=OCRNormal&Version=2020-08-26'))
                self.assertEqual(urllib.parse.parse_qs(request['body'].decode()), {'image_base64': [IMAGE]})
                self.assertEqual(request['headers']['x-content-sha256'], hashlib.sha256(request['body']).hexdigest())
                self.assertRegex(request['headers']['Authorization'], r'Credential=test-access/\d{8}/cn-north-1/cv/request, .+ Signature=[0-9a-f]{64}$')
                self.assertNotIn('test-secret', str(request))

    def test_provider_auth_failure_does_not_look_like_a_browser_login_failure(self):
        with patch.dict(os.environ, {ppt_ocr.ACCESS_KEY: 'test-access', ppt_ocr.SECRET_KEY: 'test-secret'}), \
                patch('backend.ppt_ocr.http.client.HTTPSConnection') as connection:
            connection.return_value.getresponse.return_value = Mock(status=401)
            with self.assertRaises(Fault) as denied:
                ppt_ocr.recognize(IMAGE)
            self.assertEqual((denied.exception.status, denied.exception.code), (503, 'ppt_ocr_upstream_auth'))
        with patch.dict(os.environ, {ppt_ocr.ACCESS_KEY: '', ppt_ocr.SECRET_KEY: ''}):
            self.assertFalse(ppt_ocr.configured())
            with self.assertRaises(Fault) as missing:
                ppt_ocr.recognize(IMAGE)
            self.assertEqual(missing.exception.code, 'ppt_ocr_unconfigured')
