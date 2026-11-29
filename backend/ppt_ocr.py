"""Volcengine OCRNormal for the gateway's authenticated PPT endpoint."""

import base64
import hashlib
import hmac
import http.client
import json
import os
import re
import time
import urllib.parse

try:
    from .admin_api import Fault
except ImportError:
    from admin_api import Fault


HOST = 'visual.volcengineapi.com'
QUERY = 'Action=OCRNormal&Version=2020-08-26'
ACCESS_KEY = 'PPT_OCR_VOLC_ACCESS_KEY_ID'
SECRET_KEY = 'PPT_OCR_VOLC_SECRET_ACCESS_KEY'
IMAGE_LIMIT = 2_200_000


def configured():
    return bool(os.environ.get(ACCESS_KEY, '').strip() and os.environ.get(SECRET_KEY, '').strip())


def image_payload(body):
    image = body.get('image')
    if set(body) != {'image'} or not isinstance(image, str) or len(image) > IMAGE_LIMIT:
        raise Fault(400, '在线 OCR 只接受一张符合大小限制的课件图片。', 'ppt_ocr_invalid_image')
    prefix, _, encoded = image.partition(',')
    magic = {'data:image/jpeg;base64': b'\xff\xd8\xff', 'data:image/png;base64': b'\x89PNG\r\n\x1a\n'}.get(prefix)
    try:
        valid = magic and base64.b64decode(encoded, validate=True).startswith(magic)
    except ValueError:
        valid = False
    if not valid:
        raise Fault(400, '课件图片编码无效。', 'ppt_ocr_invalid_image')
    return encoded


def signed_request(image, access_key, secret_key, stamp):
    body = urllib.parse.urlencode({'image_base64': image}).encode('ascii')
    hashed = hashlib.sha256(body).hexdigest()
    headers = {'content-type': 'application/x-www-form-urlencoded', 'host': HOST,
               'x-content-sha256': hashed, 'x-date': stamp}
    signed_headers = ';'.join(headers)
    canonical_headers = ''.join(f'{key}:{value}\n' for key, value in headers.items())
    canonical = '\n'.join(('POST', '/', QUERY, canonical_headers, signed_headers, hashed))
    scope = stamp[:8] + '/cn-north-1/cv/request'
    signing_key = secret_key.encode('utf-8')
    for value in scope.split('/'):
        signing_key = hmac.digest(signing_key, value.encode('ascii'), 'sha256')
    string_to_sign = '\n'.join(('HMAC-SHA256', stamp, scope, hashlib.sha256(canonical.encode('utf-8')).hexdigest()))
    signature = hmac.digest(signing_key, string_to_sign.encode('utf-8'), 'sha256').hex()
    headers['Authorization'] = f'HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={signed_headers}, Signature={signature}'
    return body, headers


def recognize(image):
    access_key = os.environ.get(ACCESS_KEY, '').strip()
    secret_key = os.environ.get(SECRET_KEY, '').strip()
    if not access_key or not secret_key:
        raise Fault(503, '网关尚未配置火山引擎在线 OCR。', 'ppt_ocr_unconfigured')
    if not re.fullmatch(r'[A-Za-z0-9_-]+', access_key):
        raise Fault(503, '网关的火山引擎 Access Key ID 格式无效。', 'ppt_ocr_upstream_auth')
    body, headers = signed_request(image, access_key, secret_key, time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()))
    connection = http.client.HTTPSConnection(HOST, timeout=10)
    try:
        connection.request('POST', '/?' + QUERY, body=body, headers=headers)
        response = connection.getresponse()
        status = response.status
        if status in (401, 403):
            raise Fault(503, '火山引擎在线 OCR 鉴权失败，请确认网关密钥和服务权限。', 'ppt_ocr_upstream_auth')
        if status == 429:
            raise Fault(503, '在线 OCR 请求较多，可以稍后重试当前页。', 'ppt_ocr_upstream_busy', 3)
        raw = response.read(2_000_001)
    except (OSError, http.client.HTTPException, ValueError):
        raise Fault(502, '在线 OCR 连接失败，可以稍后重试当前页。', 'ppt_ocr_upstream_unavailable') from None
    finally:
        connection.close()
    try:
        result = json.loads(raw) if len(raw) <= 2_000_000 else None
    except (ValueError, RecursionError):
        result = None
    if status != 200 or not isinstance(result, dict) or result.get('code') != 10000:
        raise Fault(502, '火山引擎未能识别本页课件，请稍后重试。', 'ppt_ocr_upstream_response')
    data = result.get('data')
    lines = data.get('line_texts') if isinstance(data, dict) else None
    if not isinstance(lines, list) or not all(isinstance(line, str) for line in lines):
        raise Fault(502, '在线 OCR 返回的课件文字格式无效。', 'ppt_ocr_upstream_response')
    return '\n'.join(lines).strip()[:12000]
