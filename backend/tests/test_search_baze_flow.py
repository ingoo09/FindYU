"""
baze 검색 경로 전체 확인: /search → search_adapter.compare → search_analyzer.compare.

AI 담당의 backend/search_analyzer.py가 병합되기 전에, docs/REQUESTS.md(2026-11-25) 계약대로
동작하는 가짜 모듈을 sys.modules에 넣어 백엔드 쪽 연결을 끝까지 돌려 본다.
(test_search_api.py는 search_adapter.compare 자체를 바꿔서 이 경로를 지나지 않는다.)

실제 모듈이 병합되면 맨 아래 계약 테스트가 자동으로 실행된다 (없으면 건너뜀).
conftest.py가 임시 DB·mock 모드를 정하므로 실제 DB·API는 쓰지 않는다.
"""

import importlib
import inspect
import io
import json
import sys
import types

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import main
import models
import search_adapter
from gemini_analyzer import AnalyzerConfigError, AnalyzerError
from gemini_embedding import MockEmbedder

QUERY_KEYS = {"kind", "text", "image_jpeg", "location", "occurred_at"}
CANDIDATE_KEYS = {"id", "category", "description", "form_values", "location", "occurred_at", "image_jpeg"}


class FakeSearchAnalyzer(types.ModuleType):
    """계약대로 동작하는 가짜 search_analyzer. 받은 입력을 기록하고, 정한 순서로 돌려준다."""

    def __init__(self):
        super().__init__("search_analyzer")
        self.calls = []
        self.respond = lambda query, candidates: {
            # 기본: 받은 순서를 뒤집어 돌려준다 (백엔드가 모델 순서를 따르는지 보기 위해)
            "results": [
                {"id": c["id"], "match_reasons": [f"후보 {c['id']} 근거"]}
                for c in reversed(candidates)
            ]
        }

    def compare(self, query, candidates):
        self.calls.append({"query": query, "candidates": candidates})
        return self.respond(query, candidates)


def _photo(kind: str) -> bytes:
    base = Image.linear_gradient("L")
    image = {"h": base, "v": base.rotate(90), "big": base.resize((2000, 1500))}[kind].convert("RGB")
    buf = io.BytesIO()
    image.save(buf, format="JPEG")
    return buf.getvalue()


@pytest.fixture
def client(monkeypatch):
    db = main.SessionLocal()
    db.query(models.Item).delete()
    db.commit()
    db.close()

    monkeypatch.setattr(main, "SEARCH_ANALYZER_MODE", "baze")
    monkeypatch.setattr(main, "_embedder", MockEmbedder())  # 임베딩은 API 없이
    fake = FakeSearchAnalyzer()
    monkeypatch.setitem(sys.modules, "search_analyzer", fake)

    c = TestClient(main.app)
    c.analyzer = fake
    return c


def _register(client, kind="h", **answers) -> int:
    resp = client.post(
        "/items",
        data={
            "item_type": "found", "defer_analysis": "true", "location": "IT관",
            "occurred_at": "2026-11-29T10:50", "description": "흰색 케이스",
            "form_answers": json.dumps({"category": "이어폰", "color": "흰색", **answers}, ensure_ascii=False),
        },
        files=[("image", (f"{kind}.jpg", _photo(kind), "image/jpeg"))],
    )
    assert resp.status_code == 200, resp.text
    item_id = resp.json()["id"]
    main.analyze_registered_item(item_id)  # 사진 임베딩 (mock)
    return item_id


def _search(client, kind=None, **form):
    files = [("image", ("q.jpg", _photo(kind), "image/jpeg"))] if kind else None
    return client.post("/search", data=form, files=files)


# ---------------------------------------------------------
# 정상 경로
# ---------------------------------------------------------
def test_image_search_sends_contract_and_follows_model_order(client):
    first, second = _register(client, "h"), _register(client, "v")

    resp = _search(client, "big", location="IT관", occurred_at="2026-11-29T11:30")
    assert resp.status_code == 200, resp.text
    body = resp.json()

    # 모듈을 한 번만 부르고, 계약에 있는 키만 보낸다
    assert len(client.analyzer.calls) == 1
    call = client.analyzer.calls[0]
    query, candidates = call["query"], call["candidates"]
    assert set(query) == QUERY_KEYS
    assert query["kind"] == "image" and query["text"] is None
    assert query["location"] == "IT관" and query["occurred_at"] == "2026-11-29T11:30"
    for c in candidates:
        assert set(c) == CANDIDATE_KEYS
        assert isinstance(c["id"], int)
        assert isinstance(c["form_values"], dict)
        assert isinstance(c["image_jpeg"], bytes)

    # 사진은 JPEG, 긴 변 1024px 이하 (검색 사진 2000px → 축소)
    with Image.open(io.BytesIO(query["image_jpeg"])) as img:
        assert img.format == "JPEG" and max(img.size) <= 1024

    # 결과는 모델이 돌려준 순서·근거 그대로, 점수는 null
    sent = [c["id"] for c in candidates]
    assert sorted(sent) == sorted([first, second])
    assert [r["id"] for r in body["results"]] == list(reversed(sent))
    assert [r["rank"] for r in body["results"]] == [1, 2]
    assert body["results"][0]["match_reasons"] == [f"후보 {sent[-1]} 근거"]
    assert body["results"][0]["similarity_score"] is None
    assert body["evaluated_count"] == 2
    assert body["search_analyzer_mode"] == "baze"
    assert "compare_ms" in body["timings"]


def test_text_search_sends_text_without_query_image(client):
    item_id = _register(client)

    body = _search(client, description="흰색 에어팟 케이스").json()

    query = client.analyzer.calls[0]["query"]
    assert query["kind"] == "text"
    assert query["text"] == "흰색 에어팟 케이스"
    assert query["image_jpeg"] is None
    assert [r["id"] for r in body["results"]] == [item_id]


def test_model_may_drop_candidates(client):
    keep, _drop = _register(client, "h"), _register(client, "v")
    client.analyzer.respond = lambda q, c: {"results": [{"id": keep, "match_reasons": []}]}

    body = _search(client, description="흰색").json()
    assert [r["id"] for r in body["results"]] == [keep]
    assert body["evaluated_count"] == 2


def test_zero_candidates_does_not_call_module(client):
    _register(client)
    body = _search(client, description="지갑", category="지갑").json()
    assert body["results"] == []
    assert client.analyzer.calls == []


# ---------------------------------------------------------
# 오류
# ---------------------------------------------------------
@pytest.mark.parametrize(
    "raw",
    [
        {"results": [{"id": 99999, "match_reasons": []}]},       # 보내지 않은 ID
        "not a dict",                                             # 형식 오류
    ],
)
def test_bad_module_output_is_502(client, raw):
    _register(client)
    client.analyzer.respond = lambda q, c: raw
    assert _search(client, description="흰색").status_code == 502


def test_duplicate_id_is_502(client):
    item_id = _register(client)
    client.analyzer.respond = lambda q, c: {
        "results": [{"id": item_id, "match_reasons": []}, {"id": item_id, "match_reasons": []}]
    }
    assert _search(client, description="흰색").status_code == 502


@pytest.mark.parametrize("error, status", [(AnalyzerError("게이트웨이 504"), 502),
                                           (AnalyzerConfigError("키 없음"), 503)])
def test_module_errors_map_to_status(client, error, status):
    _register(client)

    def boom(q, c):
        raise error

    client.analyzer.respond = boom
    resp = _search(client, description="흰색")
    assert resp.status_code == status
    assert resp.json()["detail"]


def test_missing_module_in_baze_mode_is_503(client, monkeypatch):
    _register(client)
    monkeypatch.delitem(sys.modules, "search_analyzer")
    monkeypatch.setattr(search_adapter, "ANALYZER_MODULE", "search_analyzer_not_merged_yet")
    resp = _search(client, description="흰색")
    assert resp.status_code == 503
    assert "search_analyzer.py" in resp.json()["detail"]


# ---------------------------------------------------------
# 실제 모듈 계약 (병합 후 자동 실행)
# ---------------------------------------------------------
def test_real_search_analyzer_exposes_compare(monkeypatch):
    monkeypatch.delitem(sys.modules, "search_analyzer", raising=False)
    try:
        module = importlib.import_module("search_analyzer")
    except ModuleNotFoundError:
        pytest.skip("backend/search_analyzer.py 병합 전")
    assert callable(getattr(module, "compare", None))
    params = list(inspect.signature(module.compare).parameters)
    assert params[:2] == ["query", "candidates"]
