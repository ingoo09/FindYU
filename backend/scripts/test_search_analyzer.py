"""PYTHONPATH=. python -m pytest scripts/test_search_analyzer.py (외부 호출 없음)."""

import io
import json
import logging

import httpx
from PIL import Image
import pytest

import baze_analyzer as ba
import search_analyzer as sa
from gemini_analyzer import AnalyzerConfigError, AnalyzerError


def image(color):
    buf = io.BytesIO()
    Image.new('RGB', (16, 16), color).save(buf, 'JPEG')
    return buf.getvalue()


@pytest.fixture
def gateway(monkeypatch):
    monkeypatch.setenv('BAZE_API_KEY', 'fixture-key')
    monkeypatch.setenv('FINDYU_BAZE_BASE_URL', 'https://example.test/v1/gateway')
    clients = []

    def install(response):
        posts = []

        def handler(request):
            posts.append(request)
            return response

        http = httpx.Client(transport=httpx.MockTransport(handler))
        clients.append(http)
        client = ba.BazeAnalyzer(http_client=http)
        monkeypatch.setattr(sa, '_gateway', client)
        return posts, client

    yield install
    for http in clients:
        http.close()


def completion(content, model='gemini-3.8-flash'):
    return httpx.Response(200, json={'model': model, 'choices': [{'message': {'content': content}}]})


@pytest.mark.parametrize('model', ['gemini-3.8-flash', 'gemini-4-argon'])
def test_flash_and_argon_use_same_contract(gateway, monkeypatch, model, caplog):
    monkeypatch.setenv('FINDYU_BAZE_MODEL', model)
    actual = model + '-001'
    out = {'results': [{'id': 12, 'match_reasons': []}]}
    posts, _ = gateway(completion(json.dumps(out), actual))
    with caplog.at_level(logging.INFO, logger='findyu.baze'):
        assert sa.compare({'kind': 'image', 'image_jpeg': image('red')}, [
            {'id': 12, 'image_jpeg': image('blue'), 'path': 'private-path', 'score': 0.5}
        ]) == out
    assert len(posts) == 1
    req = posts[0]
    assert str(req.url).rstrip('/').endswith('/v1/gateway/chat/completions')
    assert req.headers['authorization'] == 'Bearer fixture-key'
    body = json.loads(req.content)
    assert body['model'] == model
    assert body['response_format']['type'] == 'json_schema'
    parts = body['messages'][1]['content']
    assert [p['type'] for p in parts] == ['text', 'image_url', 'text', 'image_url']
    assert all(p['image_url']['url'].startswith('data:image/jpeg;base64,') for p in parts if p['type'] == 'image_url')
    assert '12' in parts[2]['text'] and 'private-path' not in str(parts) and 'score' not in str(parts)
    assert f'requested_model={model}' in caplog.text and f'response_model={actual}' in caplog.text
    assert 'fixture-key' not in caplog.text and 'base64' not in caplog.text


def test_text_order_unknown_and_user_data(gateway):
    out = {'results': [{'id': 7, 'match_reasons': ['갈색 접이식 외형']}, {'id': 12, 'match_reasons': []}]}
    posts, _ = gateway(completion(json.dumps(out)))
    assert sa.compare({'kind': 'text', 'text': '갈색 반지갑'}, [
        {'id': 12}, {'id': 7, 'description': 'private-probe', 'form_values': {'color': '갈색'}}
    ]) == out
    system, user = json.loads(posts[0].content)['messages']
    assert 'private-probe' not in system['content'] and 'private-probe' in str(user['content'])
    assert all(p['type'] == 'text' for p in user['content'])


@pytest.mark.parametrize('response', [
    httpx.Response(429, text='private-probe'), httpx.Response(503, text='private-probe'),
    httpx.Response(200, text='private-probe'), completion('private-probe'),
    completion([{'text': {'private-probe': 1}}]),
])
@pytest.mark.parametrize('operation', ['search', 'register'])
def test_error_keeps_gateway_body_private(gateway, response, operation, caplog):
    calls, client = gateway(response)
    with pytest.raises(AnalyzerError) as err:
        if operation == 'search':
            sa.compare({'kind': 'text', 'text': '검정'}, [{'id': 12}])
        else:
            client.analyze([Image.new('RGB', (2, 2))])
    assert len(calls) == 1 and 'private-probe' not in str(err.value) + caplog.text


@pytest.mark.parametrize('rows', [
    [{'id': 12, 'match_reasons': []}] * 2,
    [{'id': 13, 'match_reasons': []}], [{'id': True, 'match_reasons': []}],
    [{'id': '12', 'match_reasons': []}], [{'id': 12}],
    [{'id': 12, 'match_reasons': 'private-probe'}], [{'id': 12, 'match_reasons': [], 'score': 1}],
])
def test_reject_whole_invalid_result(gateway, rows):
    gateway(completion(json.dumps({'results': rows})))
    with pytest.raises(AnalyzerError, match='형식'):
        sa.compare({'kind': 'text', 'text': '검정'}, [{'id': 12}])


def test_no_candidates_or_missing_config_do_not_post(gateway, monkeypatch):
    calls, _ = gateway(completion('unused'))
    monkeypatch.delenv('BAZE_API_KEY')
    assert sa.compare({'kind': 'text', 'text': '검정'}, []) == {'results': []}
    with pytest.raises(AnalyzerConfigError):
        sa.compare({'kind': 'text', 'text': '검정'}, [{'id': 1}])
    assert not calls


@pytest.mark.parametrize('category,color', [('스마트폰', '검정'), ('이어폰', '흰색'), ('지갑', '갈색')])
def test_registration_pair(gateway, category, color):
    payload = {'category': category, 'color': color, 'confidence': dict.fromkeys(
        ['category', 'color', 'device_model', 'manufacturer'], '보통')}
    if category == '이어폰':
        payload.update(manufacturer='추정 제조사', brand='추정 브랜드', device_model='추정 세대', device_model_candidates=['후보'])
    calls, client = gateway(completion(json.dumps(payload)))
    result = client.analyze([Image.new('RGB', (8, 12)), Image.new('RGB', (12, 8))])
    assert result['category'] == category and result['color'] == color
    assert result['device_model'] is None and result['identification_level'] == '미확인'
    if category == '이어폰':
        assert result['brand'] is result['manufacturer'] is None and not result['device_model_candidates']
    assert len(calls) == 1
