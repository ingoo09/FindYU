"""backend에서 PYTHONPATH=. python scripts/smoke_factchat.py [--live].

기본 mock. 임시 DB에 직접 그린 물품만 등록한다. 실호출 최대: 목록 GET 2회,
Flash 등록 3 + 비교 2, Argon 등록 1 + 비교 1, 사진 임베딩 3. 실패 시 재시도 없음.
"""

import argparse
from io import BytesIO
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import perf_counter

from dotenv import load_dotenv
from fastapi.testclient import TestClient
import httpx
from PIL import Image, ImageDraw

FLASH = 'gemini-3.8-flash'
ARGON = 'gemini-4-argon'
EMBEDDING = 'gemini-embedding-2'
CASES = [('스마트폰', '파랑'), ('이어폰', '흰색'), ('지갑', '갈색')]


def report(test, **fields):
    print(json.dumps({'시험': test, **fields}, ensure_ascii=False), flush=True)


def catalog():
    import baze_analyzer as ba

    allowed = set()
    with httpx.Client(timeout=20, headers={'Authorization': 'Bearer ' + os.environ['BAZE_API_KEY']}) as http:
        for kind in ('llm', 'embedding'):
            try:
                res = http.get(ba.baze_base_url() + '/models/', params={'type': kind})
                report('모델 목록', 종류=kind, HTTP=res.status_code)
                if res.status_code != 200:
                    raise SystemExit('모델 목록 확인 실패. 생성 호출을 중단합니다.')
                payload = res.json()
                rows = payload if isinstance(payload, list) else payload['data']
                allowed.update(row['id'] for row in rows)
            except (ValueError, KeyError, TypeError, httpx.HTTPError):
                raise SystemExit('모델 목록 전송 또는 형식 오류.') from None
    report('계정 목록', **{model: model in allowed for model in (FLASH, ARGON, EMBEDDING)})
    return allowed


def drawing(category, second=False):
    """식별정보·글자가 없는 합성 JPEG. 첨부·저장소·이용자 사진은 읽지 않는다."""
    im = Image.new('RGB', (320, 260), '#ece9e1')
    d = ImageDraw.Draw(im)
    if category == '스마트폰':
        if second:
            d.rounded_rectangle((143, 16, 163, 244), radius=8, fill='#265692', outline='#162435', width=3)
            d.line((163, 88, 163, 118), fill='silver', width=4)
        else:
            d.rounded_rectangle((104, 18, 216, 242), radius=16, fill='#2863a3', outline='#102335', width=4)
            for y in (42, 69, 96):
                d.ellipse((116, y-9, 134, y+9), fill='#1f2025', outline='silver', width=2)
    elif category == '이어폰':
        d.rounded_rectangle((77, 81, 243, 178), radius=40, fill='white', outline='#808589', width=3)
        d.line((82, 119, 238, 119), fill='#b4b8bc', width=2)
        if second:
            for x in (110, 184):
                d.rounded_rectangle((x, 189, x+11, 230), radius=5, fill='white', outline='#909599')
                d.ellipse((x-10, 184, x+15, 201), fill='white', outline='#909599')
    else:
        rect = (32, 64, 288, 196) if second else (76, 64, 244, 196)
        d.rounded_rectangle(rect, radius=12, fill='#875333', outline='#482b1f', width=5)
        if second:
            d.line((160, 68, 160, 192), fill='#4e3020', width=3)
            for y in (101, 123, 145):
                d.line((46, y, 148, y), fill='#4e3020', width=3)
        else:
            d.rounded_rectangle((84,72,236,188),radius=9,outline='#d2aa7c',width=2)
    buf = BytesIO()
    im.save(buf, 'JPEG')
    return buf.getvalue()


def pair(category):
    return [(key, ('view.jpg', drawing(category, second), 'image/jpeg'))
            for key, second in [('image', False), ('extra_images', True)]]


def check(condition, msg):
    if not condition:
        raise SystemExit(msg)


def post(client, name, path, **kwargs):
    start = perf_counter()
    res = client.post(path, **kwargs)
    elapsed = round((perf_counter() - start) * 1000)
    if res.status_code != 200:
        # 기존 임베딩 예외는 외부 본문을 포함할 수 있다. 어떤 경우에도 출력하지 않는다.
        match = re.search(r'BAZE API 오류 \((\d{3})\)|임베딩 API 오류 \((\d{3})\)', res.text)
        report(name, HTTP=res.status_code, 상류상태=next((s for s in match.groups() if s), None) if match else None, ms=elapsed)
        raise SystemExit('실패한 요청은 재시도하지 않습니다.')
    return res.json(), elapsed


def stage(model):
    import main
    import baze_analyzer as ba

    mode = main.SEARCH_ANALYZER_MODE
    # 같은 db·업로드 경로를 새 프로세스에서 연다. 워커 큐 전체를 실행하지 않고 아래 한 건만 임베딩한다.
    client = TestClient(main.app, raise_server_exceptions=False)
    ba.RETRY_ATTEMPTS = 1
    model_log = logging.getLogger('findyu.baze')
    model_log.setLevel(logging.INFO)
    model_log.addHandler(logging.StreamHandler(sys.stdout))
    logging.getLogger('findyu').setLevel(logging.CRITICAL)  # 임베딩 실패 원문 출력 방지
    logging.getLogger('findyu').addHandler(logging.NullHandler())
    logging.getLogger('findyu').propagate = False
    report('환경', 등록=main.REGISTRATION_ANALYZER_MODE, 검색=mode, 요청모델=model if mode == 'baze' else None)

    for category, _ in CASES if model == FLASH else CASES[-1:]:
        out, ms = post(client, '등록 '+category, '/items/analyze', files=pair(category))
        report('등록 '+category, HTTP=200, ms=ms, 품목=out['category'], 품목일치=out['category'] == category,
               색상=out.get('color'), 확인폼='check_form' in out and bool(out['analysis_id']))

    if model == FLASH:
        for category, color in CASES:
            item, _ = post(client, '후보 생성', '/items', files=pair(category), data={
                'item_type': 'found', 'defer_analysis': 'true',
                'form_answers': json.dumps({'category': category, 'color': color})})
            if category == '지갑':
                main.analyze_registered_item(item['id'])  # 한 건의 벡터만 저장, 두 건은 순서 보충
    listing = client.get('/items', params={'item_type': 'found'}).json()['items']
    expected = next(item['id'] for item in listing if item['category'] == '지갑')  # 채점용; 전송 금지

    for kind in ('image', 'text') if model == FLASH else ('image',):
        kwargs = {'files': pair('지갑')[:1]} if kind == 'image' else {'data': {'description': '갈색 접이식 반지갑'}}
        out, ms = post(client, '검색 '+kind, '/search', **kwargs)
        ids = [row['id'] for row in out['results']]
        ranks = [row['rank'] for row in out['results']]
        report('검색 '+kind, HTTP=200, ms=ms, 정답=expected, 상위ID=ids, 정답포함=expected in ids,
               순위=ranks, 근거수=[len(row['match_reasons']) for row in out['results']],
               평가=out['evaluated_count'], 임베딩=out['embedding_model'], 선별=out['selection'], 단계ms=out['timings'])
        check(out['search_kind'] == kind and 0 < out['evaluated_count'] <= 10 and len(ids) <= 5
              and ranks == list(range(1, len(ids)+1)), '검색 응답 계약 불일치')
        check(expected in ids, '정답 물품 ID가 검색 결과에 없습니다.')
        if kind == 'image':
            check(out['selection']['by_embedding'] == 1 and 'embedding_ms' in out['timings'], '저장 벡터 선별 미확인')
        else:
            check(out['selection']['by_embedding'] == 0 and 'embedding_ms' not in out['timings'], '자연어 임베딩 생략 미확인')
    client.close()


def run(live):
    load_dotenv(Path(__file__).resolve().parents[1] / '.env')
    allowed = {FLASH, ARGON, EMBEDDING}
    if live:
        # 테스트하려는 개인 계정을 명시한다. 다른 계정의 기본 프로젝트 키로 대신 호출하지 않는다.
        key = os.getenv('FINDYU_FACTCHAT_KEY', '').strip()
        check(key, '실호출할 계정의 FINDYU_FACTCHAT_KEY를 서버 환경에 설정하세요.')
        os.environ['BAZE_API_KEY'] = key
        allowed = catalog()
        check(FLASH in allowed and EMBEDDING in allowed, 'Flash 또는 사진 임베딩 모델 권한 미확인')
    with TemporaryDirectory(prefix='findyu-smoke-') as tmp:
        mode = 'baze' if live else 'mock'
        env = {**os.environ, 'FINDYU_DB_PATH': tmp+'/findyu.db', 'FINDYU_UPLOAD_DIR': tmp+'/images',
               'FINDYU_EMBEDDING_MODEL': EMBEDDING, 'FINDYU_EMBEDDING_DIMENSIONS': '256',
               'FINDYU_REGISTRATION_ANALYZER_MODE': mode, 'FINDYU_SEARCH_ANALYZER_MODE': mode,
               'FINDYU_QUERY_PARSER_MODE': 'mock'}
        for model in (FLASH, ARGON):
            check(model in allowed, model + ' 계정 권한 미확인')
            subprocess.run([sys.executable, '-c', 'from scripts.smoke_factchat import stage; stage('+repr(model)+')'],
                           cwd=Path(__file__).resolve().parents[1], env={**env, 'FINDYU_BAZE_MODEL': model}, check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true', help='실제 모델 호출 (기본값은 mock)')
    run(parser.parse_args().live)
