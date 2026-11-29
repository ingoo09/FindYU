"""
tools/seed_demo.py: 시연 데이터 등록 도구.

mock 모드 서버(TestClient)로 CSV → 분석 → 등록 흐름을 실행해
사람 값(품목·케이스/보호커버 "없음"·brand) 우선, 분석 재호출 없음, 정답표 저장을 확인한다.
"""

import csv
import importlib.util
import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import main
import models
from database import SessionLocal

TOOL = Path(__file__).resolve().parents[1] / "tools" / "seed_demo.py"
HEADER = "key,category,photo1,photo2,location,occurred_at,brand,answer,search_photo,cover\n"
ROWS = (
    "phone_1,스마트폰,p1.jpg,p2.jpg,중앙도서관,2026-11-29 09:10,,Y,p_search.jpg,없음\n"
    "earbuds_1,이어폰,e1.jpg,e2.jpg,IT관(E21),2026-11-29 09:20,애플,N,,있음\n"
    "wallet_1,지갑,w1.jpg,w2.jpg,IT관(E21),2026-11-29 09:30,,N,,\n"
)


@pytest.fixture
def tool():
    spec = importlib.util.spec_from_file_location("seed_demo_tool", TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def demo(tmp_path):
    photos = tmp_path / "photos"
    photos.mkdir()
    for angle, name in enumerate(("p1.jpg", "p2.jpg", "p_search.jpg", "e1.jpg", "e2.jpg", "w1.jpg", "w2.jpg")):
        buf = io.BytesIO()
        Image.linear_gradient("L").rotate(angle * 40).convert("RGB").save(buf, format="JPEG")
        (photos / name).write_bytes(buf.getvalue())
    csv_path = tmp_path / "demo_items.csv"
    csv_path.write_text(HEADER + ROWS, encoding="utf-8")
    return csv_path, photos


def test_human_answers_by_category(tool):
    row = {"category": "스마트폰", "brand": "", "cover": "없음"}
    assert tool.human_answers(row) == {"category": "스마트폰", "has_case": "없음"}
    row = {"category": "이어폰", "brand": "애플", "cover": "있음"}
    assert tool.human_answers(row) == {"category": "이어폰", "has_cover": "있음", "brand": "애플"}
    row = {"category": "이어폰", "brand": "", "cover": ""}  # 비어 있으면 AI 값 유지
    assert tool.human_answers(row) == {"category": "이어폰"}
    row = {"category": "지갑", "brand": "", "cover": ""}
    assert tool.human_answers(row) == {"category": "지갑"}


def test_load_rows_validates_cover(tool, tmp_path):
    path = tmp_path / "bad.csv"
    path.write_text(HEADER + "wallet_1,지갑,w1.jpg,w2.jpg,IT관(E21),,,N,,있음\n", encoding="utf-8")
    with pytest.raises(ValueError, match="스마트폰·이어폰"):
        tool.load_rows(path)
    path.write_text(HEADER + "phone_1,스마트폰,p1.jpg,p2.jpg,IT관(E21),,,N,,몰라\n", encoding="utf-8")
    with pytest.raises(ValueError, match="cover"):
        tool.load_rows(path)


def test_cover_column_is_optional(tool, tmp_path):
    path = tmp_path / "old.csv"
    path.write_text(HEADER.replace(",cover", "") + "phone_1,스마트폰,p1.jpg,p2.jpg,IT관(E21),,,N,\n", encoding="utf-8")
    assert tool.human_answers(tool.load_rows(path)[0]) == {"category": "스마트폰"}


def test_occurred_at_iso(tool):
    assert tool.occurred_at_iso("2026-11-29 09:10") == "2026-11-29T09:10"
    assert tool.occurred_at_iso("") is None


def test_load_rows_rejects_duplicate_key(tool, tmp_path):
    path = tmp_path / "dup.csv"
    path.write_text(HEADER + ROWS + ROWS.splitlines()[0] + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="중복"):
        tool.load_rows(path)


def test_missing_photos(tool, demo):
    csv_path, photos = demo
    rows = tool.load_rows(csv_path)
    assert tool.missing_photos(rows, photos) == []
    (photos / "p_search.jpg").unlink()
    assert tool.missing_photos(rows, photos) == ["phone_1.search_photo=p_search.jpg"]


def test_register_rows_end_to_end_with_mock_server(tool, demo, tmp_path, monkeypatch):
    csv_path, photos = demo
    rows = tool.load_rows(csv_path)
    calls = []
    original = main.extract_item_info
    monkeypatch.setattr(main, "extract_item_info", lambda images: calls.append(len(images)) or original(images))

    with TestClient(main.app) as client:
        results = [tool.register_row(client, row, photos) for row in rows]
        ids = {r["key"]: r["id"] for r in results}
        statuses = tool.wait_registered(client, list(ids.values()), timeout=30)
        details = {key: client.get(f"/items/{i}").json() for key, i in ids.items()}

    assert calls == [2, 2, 2]  # 물품마다 /items/analyze 1회, 등록 뒤 재호출 없음
    assert set(statuses.values()) == {"registered"}

    db = SessionLocal()
    try:
        phone = db.get(models.Item, ids["phone_1"])
        earbuds = db.get(models.Item, ids["earbuds_1"])
        assert phone.has_case is False and phone.location == "중앙도서관"
        assert phone.occurred_at.isoformat(timespec="minutes") == "2026-11-29T09:10"
        assert len(phone.images) == 2
        assert earbuds.has_case is True
        assert (earbuds.manufacturer or earbuds.brand) == "애플"
    finally:
        db.close()
    assert details["wallet_1"]["category"] == "지갑"

    key_path = tmp_path / "answer_key.csv"
    assert tool.write_answer_key(key_path, rows, ids) == 1
    with key_path.open(encoding="utf-8") as f:
        assert list(csv.reader(f)) == [
            ["key", "item_id", "category", "search_photo"],
            ["phone_1", str(ids["phone_1"]), "스마트폰", "p_search.jpg"],
        ]
