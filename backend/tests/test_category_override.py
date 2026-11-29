"""
습득자가 품목을 AI와 다르게 고른 경우 AI 값 버리기 (명세 03_백엔드_DB B1).

AI는 휴대폰으로 봤는데 사람이 지갑·이어폰을 고르면, AI의 제조사·브랜드·기종·기종 후보·
식별수준·확인 필요 항목·품목 전용 항목·특징 설명은 저장하지 않고 색상만 쓴다.
미리 분석한 결과(analysis_id)를 쓰는 경로와 등록 후 백그라운드 분석 경로를 모두 확인한다.

conftest.py가 임시 DB·업로드 폴더와 mock 모드를 정하므로 실제 DB·API는 쓰지 않는다.
"""

import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import main
import models
from gemini_embedding import MockEmbedder

# AI가 휴대폰으로 본 결과 (모든 휴대폰 항목을 채움)
PHONE_ANALYSIS = {
    **main.EMPTY_ANALYSIS,
    "category": "스마트폰",
    "color": "검정",
    "manufacturer": "애플",
    "brand": "애플",
    "device_model": "iPhone 14",
    "device_model_candidates": ["iPhone 14", "iPhone 13"],
    "identification_level": "추정",
    "has_case": True,
    "has_card_wallet": True,
    "verification_needed": ["기종"],
    "features": "검정 스마트폰, 투명 케이스",
    "confidence_scores": {"category": 0.9, "manufacturer": 0.9, "device_model": 0.6, "color": 0.8},
    "model": "fake",
}

# 품목이 다를 때 비어 있어야 하는 응답 필드
DROPPED_FIELDS = ("manufacturer", "brand", "device_model", "identification_level",
                  "has_case", "has_card_wallet", "description")


def _photo(angle: int) -> bytes:
    """개인정보 없는 합성 사진."""
    buf = io.BytesIO()
    Image.linear_gradient("L").rotate(angle).convert("RGB").save(buf, format="JPEG")
    return buf.getvalue()


PHOTOS = [_photo(0), _photo(90)]


@pytest.fixture
def client(monkeypatch):
    db = main.SessionLocal()
    db.query(models.Item).delete()
    db.commit()
    db.close()

    monkeypatch.setattr(main, "SEARCH_ANALYZER_MODE", "mock")
    monkeypatch.setattr(main, "_embedder", MockEmbedder())
    calls = []

    def fake_extract(images):
        calls.append(len(images))
        return json.loads(json.dumps(PHONE_ANALYSIS))  # 호출마다 새 사본

    monkeypatch.setattr(main, "extract_item_info", fake_extract)
    c = TestClient(main.app)
    c.analysis_calls = calls
    return c


def _files(field_first="image"):
    return [
        (field_first, ("back.jpg", PHOTOS[0], "image/jpeg")),
        ("extra_images", ("side.jpg", PHOTOS[1], "image/jpeg")),
    ]


def _analyze(client) -> str:
    resp = client.post("/items/analyze", files=_files())
    assert resp.status_code == 200, resp.text
    assert resp.json()["category"] == "스마트폰"
    return resp.json()["analysis_id"]


def _register(client, answers: dict, analysis_id: str | None = None) -> dict:
    data = {"item_type": "found", "form_answers": json.dumps(answers, ensure_ascii=False)}
    if analysis_id:
        data["analysis_id"] = analysis_id
    resp = client.post("/items", data=data, files=_files())
    assert resp.status_code == 200, resp.text
    item_id = resp.json()["id"]
    main.analyze_registered_item(item_id)  # 백그라운드 작업 흉내
    saved = client.get(f"/items/{item_id}").json()
    assert saved["status"] == "registered"
    return saved


def _assert_phone_values_dropped(saved: dict):
    for field in DROPPED_FIELDS:
        assert saved[field] is None, field
    assert saved["device_model_candidates"] == []
    assert saved["verification_needed"] == []
    # AI가 채운 출처는 색상만 남는다 (품목은 사람)
    assert saved["field_sources"]["category"] == "human"
    assert {k for k, v in saved["field_sources"].items() if v == "ai"} == {"color"}


# 1. 미리 분석(analysis_id) → 사람이 지갑으로 등록
def test_cached_analysis_other_category_keeps_only_color(client):
    analysis_id = _analyze(client)
    saved = _register(client, {"category": "지갑"}, analysis_id)

    assert client.analysis_calls == [2]  # 등록 후 다시 분석하지 않음
    assert saved["category"] == "지갑"
    assert saved["color"] == "검정"
    _assert_phone_values_dropped(saved)
    assert saved["form_values"] == {
        "category": "지갑", "wallet_type": "모르겠음", "material": "모르겠음",
        "color": "검정", "wallet_closure": "모르겠음",
    }


# 2. AI 휴대폰 → 사람 이어폰: 브랜드 "애플"과 휴대폰 케이스가 이어폰 값으로 바뀌지 않음
def test_phone_to_earphone_does_not_carry_brand_or_case(client):
    analysis_id = _analyze(client)
    saved = _register(client, {"category": "이어폰"}, analysis_id)

    _assert_phone_values_dropped(saved)
    assert saved["form_values"] == {
        "category": "이어폰", "brand": "모르겠음", "color": "검정",
        "earphone_components": "모르겠음", "has_cover": "모르겠음",
    }


# 3. 미리 분석하지 않음 → 등록 후 백그라운드 분석이 휴대폰, 사람은 지갑
def test_background_analysis_other_category_keeps_only_color(client):
    saved = _register(client, {"category": "지갑"})

    assert client.analysis_calls == [2]
    assert saved["category"] == "지갑"
    assert saved["color"] == "검정"
    _assert_phone_values_dropped(saved)


# 4. 사람이 AI와 같은 품목을 고르면 AI 값을 그대로 쓴다 (기존 동작)
@pytest.mark.parametrize("use_cache", [True, False])
def test_same_category_keeps_ai_values(client, use_cache):
    analysis_id = _analyze(client) if use_cache else None
    saved = _register(client, {"category": "스마트폰"}, analysis_id)

    assert saved["manufacturer"] == "애플"
    assert saved["device_model"] == "iPhone 14"
    assert saved["device_model_candidates"] == ["iPhone 14", "iPhone 13"]
    assert saved["identification_level"] == "추정"
    assert saved["has_case"] is True
    assert saved["description"] == "검정 스마트폰, 투명 케이스"


# 5. 사람이 품목을 "모르겠음"으로 두면 AI 품목과 AI 값을 쓴다
def test_unknown_category_uses_ai_category_and_values(client):
    analysis_id = _analyze(client)
    saved = _register(client, {"category": "모르겠음"}, analysis_id)

    assert saved["category"] == "스마트폰"
    assert saved["field_sources"]["category"] == "ai"
    assert saved["manufacturer"] == "애플"
    assert saved["device_model"] == "iPhone 14"


# 6. 품목이 다르고 사람이 색상도 고르면 사람 색상이 우선
@pytest.mark.parametrize("use_cache", [True, False])
def test_other_category_human_color_wins(client, use_cache):
    analysis_id = _analyze(client) if use_cache else None
    saved = _register(client, {"category": "지갑", "color": "갈색", "wallet_type": "반지갑"}, analysis_id)

    assert saved["color"] == "갈색"
    assert saved["wallet_type"] == "반지갑"
    assert saved["field_sources"]["color"] == "human"
    for field in DROPPED_FIELDS:
        assert saved[field] is None, field
