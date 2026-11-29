"""
시연 데이터 등록: CSV 목록의 습득물을 실행 중인 서버에 습득자 흐름 그대로 등록한다.

    # backend/에서. 서버는 시연용 DB·업로드 경로로 먼저 띄워 둔다
    .venv/bin/python tools/seed_demo.py --csv ~/FindYU-demo/demo_items.csv \
        --photos ~/FindYU-demo/photos --server http://localhost:8001 --dry-run
    .venv/bin/python tools/seed_demo.py ... --answer-key ../demo/answer_key.csv   # 확인받은 뒤 실행

물품 하나당 순서 (습득자 화면과 같은 API):
  1) POST /items/analyze  사진 2장 → 등록 분석 1회 (서버의 FINDYU_REGISTRATION_ANALYZER_MODE)
  2) POST /items          같은 사진 + analysis_id + 사람 값(form_answers) → 분석 재호출 없음
     - 사람 값: 품목, cover(휴대폰 케이스·이어폰 보호커버 있음/없음), brand — CSV에 값이 있을 때만
  3) 서버 백그라운드가 사진 임베딩 1회 시도 (서버의 FINDYU_SEARCH_ANALYZER_MODE가 baze일 때 게이트웨이 호출)

CSV 열: key,category,photo1,photo2,location,occurred_at,brand,answer,search_photo[,cover]
- cover 열은 선택. 비어 있거나 열이 없으면 AI 값을 그대로 둔다 (지갑은 해당 항목 없음)
- 분석이 실패(429·5xx 등)하면 재시도하지 않고 멈춘다. 이미 등록된 물품은 출력된 목록으로 확인한다.
- --answer-key: answer=Y인 물품의 key·등록 ID·search_photo를 CSV로 저장 (사진 파일은 복사하지 않음)
"""

import argparse
import csv
import json
import sys
import time
from pathlib import Path

import httpx

CATEGORY_PHONE = "스마트폰"
CATEGORY_EARPHONE = "이어폰"
COVER_CHOICES = ("있음", "없음")
REQUIRED_COLUMNS = ("key", "category", "photo1", "photo2", "location", "occurred_at", "brand", "answer", "search_photo")


def load_rows(csv_path: Path) -> list[dict]:
    with csv_path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        missing = [c for c in REQUIRED_COLUMNS if c not in (reader.fieldnames or [])]
        if missing:
            raise ValueError(f"CSV에 열이 없습니다: {missing}")
        rows = [{k: (v or "").strip() for k, v in row.items()} for row in reader]
    for row in rows:
        row.setdefault("cover", "")
        if row["cover"] and row["cover"] not in COVER_CHOICES:
            raise ValueError(f"{row['key']}: cover는 {COVER_CHOICES} 중 하나여야 합니다 ({row['cover']})")
        if row["cover"] and row["category"] not in (CATEGORY_PHONE, CATEGORY_EARPHONE):
            raise ValueError(f"{row['key']}: cover는 스마트폰·이어폰에만 쓸 수 있습니다")
    keys = [r["key"] for r in rows]
    duplicated = sorted({k for k in keys if keys.count(k) > 1})
    if duplicated:
        raise ValueError(f"key가 중복됩니다: {duplicated}")
    return rows


def missing_photos(rows: list[dict], photo_dir: Path) -> list[str]:
    names = []
    for row in rows:
        for column in ("photo1", "photo2", "search_photo"):
            if row[column] and not (photo_dir / row[column]).is_file():
                names.append(f"{row['key']}.{column}={row[column]}")
    return names


def human_answers(row: dict) -> dict:
    """사람이 정한 값. 사람 값이 AI 값보다 우선한다 (AGENTS.md 7-4)."""
    answers = {"category": row["category"]}
    if row["cover"] and row["category"] == CATEGORY_PHONE:
        answers["has_case"] = row["cover"]
    elif row["cover"] and row["category"] == CATEGORY_EARPHONE:
        answers["has_cover"] = row["cover"]
    if row["brand"]:
        answers["brand"] = row["brand"]
    return answers


def occurred_at_iso(value: str) -> str | None:
    """'2026-11-29 09:10' → '2026-11-29T09:10' (서버는 ISO 형식만 읽는다)."""
    return value.replace(" ", "T", 1) if value else None


def is_answer(row: dict) -> bool:
    return row["answer"].upper() == "Y"


def _files(row: dict, photo_dir: Path, first: str) -> list:
    photo1 = (photo_dir / row["photo1"]).read_bytes()
    photo2 = (photo_dir / row["photo2"]).read_bytes()
    return [(first, (row["photo1"], photo1, "image/jpeg")), ("extra_images", (row["photo2"], photo2, "image/jpeg"))]


def register_row(client: httpx.Client, row: dict, photo_dir: Path) -> dict:
    started = time.monotonic()
    analyzed = client.post("/items/analyze", files=_files(row, photo_dir, "image"))
    if analyzed.status_code != 200:
        raise RuntimeError(f"{row['key']} 분석 실패 HTTP {analyzed.status_code}: {analyzed.json().get('detail')}")
    analysis = analyzed.json()
    data = {
        "item_type": "found",
        "category": row["category"],
        "location": row["location"],
        "occurred_at": occurred_at_iso(row["occurred_at"]),
        "analysis_id": analysis["analysis_id"],
        "form_answers": json.dumps(human_answers(row), ensure_ascii=False),
    }
    if analysis.get("description"):
        data["description"] = analysis["description"]
    registered = client.post("/items", data=data, files=_files(row, photo_dir, "image"))
    if registered.status_code != 200:
        raise RuntimeError(f"{row['key']} 등록 실패 HTTP {registered.status_code}: {registered.json().get('detail')}")
    item = registered.json()
    return {"key": row["key"], "id": item["id"], "seconds": round(time.monotonic() - started, 1),
            "ai_category": analysis.get("category")}


def wait_registered(client: httpx.Client, ids: list[int], timeout: float = 120) -> dict[int, str]:
    """백그라운드 작업(상태 전환·임베딩)이 끝날 때까지 기다린다."""
    deadline = time.monotonic() + timeout
    statuses: dict[int, str] = {}
    while time.monotonic() < deadline:
        statuses = {i: client.get(f"/items/{i}").json().get("status") for i in ids}
        if all(s != "analyzing" for s in statuses.values()):
            break
        time.sleep(2)
    return statuses


def write_answer_key(path: Path, rows: list[dict], ids: dict[str, int]) -> int:
    answers = [r for r in rows if is_answer(r)]
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["key", "item_id", "category", "search_photo"])
        for row in answers:
            writer.writerow([row["key"], ids[row["key"]], row["category"], row["search_photo"]])
    return len(answers)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--csv", type=Path, required=True)
    parser.add_argument("--photos", type=Path, required=True)
    parser.add_argument("--server", default="http://localhost:8001")
    parser.add_argument("--answer-key", type=Path, help="정답(answer=Y) 목록을 저장할 CSV 경로")
    parser.add_argument("--dry-run", action="store_true", help="등록 건수와 예상 호출 수만 보여준다")
    parser.add_argument("--yes", action="store_true", help="확인 질문 없이 실행")
    args = parser.parse_args()

    rows = load_rows(args.csv.expanduser())
    photo_dir = args.photos.expanduser()
    missing = missing_photos(rows, photo_dir)
    if missing:
        print("사진 파일이 없습니다:", ", ".join(missing))
        return 1

    with httpx.Client(base_url=args.server, timeout=180) as client:
        status = client.get("/").json()
        registration_mode = status.get("registration_analyzer_mode")
        model = (status.get("registration_baze") or {}).get("model") if registration_mode == "baze" else registration_mode
        search_mode = status.get("search_analyzer_mode")
        existing = client.get("/items", params={"item_type": "found"}).json().get("total")
        analysis_calls = len(rows) if registration_mode in {"baze", "gemini"} else 0
        embedding_calls = len(rows) if search_mode == "baze" else 0

        print(f"서버: {args.server}  등록 분석: {registration_mode} ({model})  검색: {search_mode} ({status.get('search_embedding_model')})")
        print(f"서버 DB의 기존 습득물: {existing}건")
        print(f"등록 예정: {len(rows)}건 (정답 {sum(is_answer(r) for r in rows)}건), 사진 {len(rows) * 2}장")
        print(f"예상 API 호출: 등록 분석 {analysis_calls}회 + 사진 임베딩 {embedding_calls}회 = {analysis_calls + embedding_calls}회")
        for row in rows:
            print(f"  {row['key']:<10} {row['category']:<4} {row['location']:<10} {row['occurred_at']}  사람 값 {human_answers(row)}")
        if args.dry_run:
            print("--dry-run: 실행하지 않았습니다.")
            return 0
        if not args.yes and input("진행할까요? [y/N] ").strip().lower() != "y":
            print("취소했습니다.")
            return 0

        done: list[dict] = []
        try:
            for row in rows:
                result = register_row(client, row, photo_dir)
                done.append(result)
                print(f"  등록 {result['key']} → #{result['id']} ({result['seconds']}초, AI 품목 {result['ai_category']})")
        except (RuntimeError, httpx.HTTPError) as exc:
            print(f"중단: {exc}")
            print("이미 등록된 물품:", {r["key"]: r["id"] for r in done})
            return 1

        ids = {r["key"]: r["id"] for r in done}
        statuses = wait_registered(client, list(ids.values()))
        print("상태:", {key: statuses.get(i) for key, i in ids.items()})
        if args.answer_key:
            count = write_answer_key(args.answer_key.expanduser(), rows, ids)
            print(f"정답 {count}건 저장: {args.answer_key}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
