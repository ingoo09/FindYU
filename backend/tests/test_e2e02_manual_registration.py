"""
E2E-02 수동 등록 (공통 명세 5절) 백엔드 쪽 점검.

  분석 오류를 모의한다. 사진·입력값을 보존한 채 같은 동작에서 한 번만 저장되고,
  분석 재호출 없이 Dashboard와 후보에 등장한다.

화면 흐름을 API로 따라간다: POST /items/analyze 실패(502/503/422)
→ 같은 사진 2장 + 사람이 채운 체크 폼으로 POST /items (defer_analysis=true)
→ 상세·목록(Dashboard)·장소 선택지·검색 후보 확인.
conftest.py가 임시 DB·mock 모드를 정하므로 실제 DB·API는 쓰지 않는다.
"""

import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import main
import models
from gemini_analyzer import AnalyzerConfigError, AnalyzerError
from gemini_embedding import MockEmbedder

ANSWERS = {"category": "스마트폰", "brand": "애플", "color": "검정", "has_case": "있음"}
LOCATION = "IT관(E21)"
OCCURRED_AT = "2026-11-29T10:50"


class FailingEmbedder(MockEmbedder):
    def embed_images(self, images):
        self.calls += 1
        raise AnalyzerError("임베딩 API 오류 (503)")


def _photo(angle: int) -> bytes:
    """개인정보 없는 합성 사진."""
    buf = io.BytesIO()
    Image.linear_gradient("L").rotate(angle).convert("RGB").save(buf, format="JPEG")
    return buf.getvalue()


PHOTOS = [_photo(0), _photo(90)]


def _files():
    return [("image", ("back.jpg", PHOTOS[0], "image/jpeg")),
            ("extra_images", ("side.jpg", PHOTOS[1], "image/jpeg"))]


@pytest.fixture
def client(monkeypatch):
    db = main.SessionLocal()
    db.query(models.Item).delete()
    db.commit()
    db.close()

    monkeypatch.setattr(main, "SEARCH_ANALYZER_MODE", "mock")
    embedder = MockEmbedder()
    monkeypatch.setattr(main, "_embedder", embedder)
    calls = []
    c = TestClient(main.app)
    c.analysis_calls, c.embedder = calls, embedder

    def set_analyzer(error=None, result=None):
        def fake_extract(images):
            calls.append(len(images))
            if error:
                raise error
            return result

        monkeypatch.setattr(main, "extract_item_info", fake_extract)

    c.set_analyzer = set_analyzer
    set_analyzer(error=AnalyzerError("BAZE API 오류 (503)"))  # 기본: 분석 실패
    return c


def _manual_register(client, answers=ANSWERS, analysis_id=None, **extra):
    data = {
        "item_type": "found", "defer_analysis": "true",
        "form_answers": json.dumps(answers, ensure_ascii=False),
        "location": LOCATION, "occurred_at": OCCURRED_AT, **extra,
    }
    if analysis_id:
        data["analysis_id"] = analysis_id
    resp = client.post("/items", data=data, files=_files())
    assert resp.status_code == 200, resp.text
    return resp.json()


def _count_items():
    db = main.SessionLocal()
    try:
        return db.query(models.Item).count(), db.query(models.ItemImage).count()
    finally:
        db.close()


# ---------------------------------------------------------
# 분석 실패 → 수동 등록
# ---------------------------------------------------------
@pytest.mark.parametrize(
    "error, status",
    [
        (AnalyzerError("BAZE API 오류 (503)"), 502),       # 게이트웨이 장애
        (AnalyzerConfigError("BAZE_API_KEY 설정이 필요합니다."), 503),  # 키 없음
    ],
)
def test_analyze_failure_then_manual_registration_saves_everything_once(client, error, status):
    client.set_analyzer(error=error)
    assert client.post("/items/analyze", files=_files()).status_code == status
    assert client.analysis_calls == [2]

    item = _manual_register(client, description="투명 케이스")

    # 바로 registered, 실제 id
    assert item["status"] == "registered"
    assert isinstance(item["id"], int)

    # 백그라운드 작업이 돌아도(서버 재시작 포함 여러 번) 등록 분석은 다시 부르지 않음
    main.analyze_registered_item(item["id"])
    main.analyze_registered_item(item["id"])
    assert client.analysis_calls == [2]  # 실패한 /items/analyze 1회뿐

    # 한 번의 요청 = 물품 1건, 사진 2장 (대표 + 추가)
    assert _count_items() == (1, 2)

    saved = client.get(f"/items/{item['id']}").json()
    assert saved["status"] == "registered"
    assert [img["position"] for img in saved["images"]] == [0, 1]
    assert saved["form_values"] == {
        "category": "스마트폰", "brand": "애플", "device_model": "모르겠음",
        "color": "검정", "has_case": "있음", "has_card_wallet": "모르겠음",
    }
    assert set(saved["field_sources"].values()) == {"human"}
    assert saved["location"] == LOCATION
    assert saved["occurred_at"].startswith(OCCURRED_AT)
    assert saved["description"] == "투명 케이스"
    assert saved["analysis_model"] is None  # AI 값 없음


def test_unextractable_analysis_422_then_manual_registration(client):
    client.set_analyzer(result={**main.EMPTY_ANALYSIS})  # 응답은 왔지만 아무것도 못 뽑음
    assert client.post("/items/analyze", files=_files()).status_code == 422

    item = _manual_register(client)
    main.analyze_registered_item(item["id"])
    assert item["status"] == "registered"
    assert client.analysis_calls == [2]


def test_manual_registration_reuses_valid_analysis_id(client):
    """분석은 됐지만 사람이 직접 등록을 고른 경우: analysis_id가 같은 사진 묶음이면 재사용 (명세 B1)."""
    client.set_analyzer(result={**main.EMPTY_ANALYSIS, "category": "스마트폰", "color": "검정",
                                "manufacturer": "애플", "device_model": "iPhone 14", "model": "fake"})
    analysis_id = client.post("/items/analyze", files=_files()).json()["analysis_id"]

    item = _manual_register(client, answers={"category": "스마트폰"}, analysis_id=analysis_id)
    main.analyze_registered_item(item["id"])
    saved = client.get(f"/items/{item['id']}").json()

    assert saved["status"] == "registered"
    assert saved["device_model"] == "iPhone 14"
    assert client.analysis_calls == [2]  # 재사용, 추가 호출 없음


# ---------------------------------------------------------
# Dashboard·검색 후보에 등장
# ---------------------------------------------------------
def test_manual_item_appears_in_dashboard_list_filters_and_locations(client):
    item = _manual_register(client)
    main.analyze_registered_item(item["id"])

    listed = client.get("/items", params={
        "item_type": "found", "sort": "newest", "page": 1, "page_size": 20,
        "category": "스마트폰", "location": "IT관",
    }).json()
    assert [i["id"] for i in listed["items"]] == [item["id"]]
    assert listed["total"] == 1

    locations = client.get("/items/locations", params={"item_type": "found"}).json()["locations"]
    assert LOCATION in [row["location"] for row in locations]


@pytest.mark.parametrize("embedding_ok", [True, False])
def test_manual_item_is_search_candidate(client, monkeypatch, embedding_ok):
    """사진 임베딩이 실패해도 사진 검색 후보(명세 순서 채우기)와 자연어 검색 후보에 들어간다."""
    if not embedding_ok:
        monkeypatch.setattr(main, "_embedder", FailingEmbedder())
    item = _manual_register(client)
    main.analyze_registered_item(item["id"])

    text = client.post("/search", data={"description": "검정 아이폰", "category": "스마트폰"}).json()
    assert [r["id"] for r in text["results"]] == [item["id"]]
    assert text["evaluated_count"] == 1

    photo = client.post("/search", data={"category": "스마트폰"},
                        files=[("image", ("q.jpg", _photo(45), "image/jpeg"))]).json()
    assert [r["id"] for r in photo["results"]] == [item["id"]]
    expected = "by_embedding" if embedding_ok else "by_order"
    assert photo["selection"][expected] == 1

    # 검색은 등록 분석을 부르지 않는다
    assert client.analysis_calls == []
