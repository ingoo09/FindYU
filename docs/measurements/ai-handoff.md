# AI → 백엔드: 등록·검색 비교 인계

기준 `origin/main e0e81e3`. 처음 열린 `AI d7548b5`는 변경하지 않았다. 외부 요청·응답 계약은 이 기준의 `docs/API.md`를 따른다.

| 내부 연결 | 계약 |
|---|---|
| 등록 | 기존 `baze_analyzer.BazeAnalyzer.analyze(images)`와 `IdentifyItemResult` 재사용. `image` + 반복 `extra_images`로 받은 사진을 기존 호출자가 전달. |
| 비교 | `search_analyzer.compare(query: dict, candidates: list[dict]) -> dict`. 호출자는 기존 `search_adapter.compare`. `query`: `kind`, `text`, `image_jpeg`, `location`, `occurred_at`. 후보: `id`, `category`, `description`, `form_values`, `location`, `occurred_at`, `image_jpeg`. JPEG는 전처리된 바이트 또는 `None`. |
| 선별 | `main`의 선별·임베딩 경로 그대로. 사진은 `gemini-embedding-2@256` 우선 후 명세 순서 보충, 자연어는 명세 순서만 사용. 후보 0건이면 호출 0회, 그 외 최대 10건을 비교 1회. 비교에는 벡터·점수·파일 경로·정답 ID를 보내지 않는다. |

테스트에 바로 쓸 내부 출력 예시 (물품 객체·`rank`·`selection_source`·`timings`·Top-5 결합은 백엔드 책임):

```json
{"results":[{"id":12,"match_reasons":["흰색 케이스 형태가 비슷해요."]},{"id":7,"match_reasons":[]}]}
```

빈 출력: `{"results":[]}`. 정상 200과 오류를 구분한다. 잘못된 응답은 일부 복구하지 않는다.

| 실패 예시 | 내부 예외 → 공개 HTTP 예시 |
|---|---|
| 응답에 중복 ID, 후보 밖 ID, 잘못된 JSON | `AnalyzerError` → 502 `{"detail":"검색 비교 응답 형식이 올바르지 않습니다."}` |
| 상류 429/503 | `AnalyzerError` → 502 `{"detail":"BAZE API 오류 (429)"}` (예시: 상류 429) |
| 키 없음 | `AnalyzerConfigError` → 503 `{"detail":"BAZE_API_KEY 설정이 필요합니다."}` |

개발·CI는 두 모드 `mock`. 실호출 시에만 두 모드 `baze`, 공통 `FINDYU_BAZE_MODEL=gemini-3.8-flash`(개발 리허설) 또는 `gemini-4-argon`(실사용). 자동 폴백 없음. 검색 코드 기본값은 병합·실호출 확인 전까지 `mock`. 제공된 `/v1/gateway/gemini`는 Gemini SDK 주소이고 이 어댑터와 임베딩은 같은 호스트의 OpenAI 호환 `/v1/gateway` 루트를 사용한다.

## 2026-11-29 확인 결과

구현 SHA `3a67d04`, 계약 선행 공유 SHA `a3f3b6c`, 실호출 시험 SHA `f268977`. [PR #19](https://github.com/ingoo09/FindYU/pull/19)는 미병합·닫힘 상태다. 합성 그림 3품목과 임시 DB만 사용했다. 원본 DB·사진을 보내거나 백필하지 않았다.

### 지정 계정 실호출: E2E-03 검색 API · E2E-05 모델 전환 통과

사용자가 지정한 `https://api.baze.co/v1/gateway`에서 등록한 키로 실행했다. 언어·임베딩 목록 조회는 각각 HTTP 200이었으며 `gemini-3.8-flash`, `gemini-4-argon`, `gemini-embedding-2`가 확인됐다. 등록·검색 모드는 모두 `baze`. **아래 응답 모델은 설정값 추정이 아니라 각 Chat Completions 응답의 `model`이다.**

| 시험 ID | 요청 모델 → 실제 응답 모델 | 입력 | 등록 분석 결과 | 요청~응답(ms) |
|---|---|---|---|---:|
| F-REG-1 | `gemini-3.8-flash` → `gemini-3.8-flash` | 스마트폰 2장 | 스마트폰·파랑 | 9,992 |
| F-REG-2 | `gemini-3.8-flash` → `gemini-3.8-flash` | 이어폰 2장 | 이어폰·흰색 | 7,221 |
| F-REG-3 | `gemini-3.8-flash` → `gemini-3.8-flash` | 지갑 2장 | 지갑·갈색 | 6,359 |
| A-REG-1 | `gemini-4-argon` → `gemini-4-argon` | 지갑 2장 | 지갑·갈색 | 8,549 |

등록 분석 네 건 모두 HTTP 200, `analysis_id`와 확인 폼이 있었다. 아래 검색의 정답은 별도로 보관한 시험 지갑 ID `3`이다. 후보 3건 중 실제로 비교에 보낸 수는 매번 3건이었다.

| 시험 ID | 실제 응답 모델(요청과 동일) | 입력 | 벡터+순서 | 반환 ID / 순위 / 근거 수 | 임베딩 / 비교 / 검색 전체(ms) | 요청~응답(ms) |
|---|---|---|---|---|---|---:|
| E2E-03-F-IMG | `gemini-3.8-flash` | 지갑 대표 이미지 | 1+2 | `[3]` / 1위 / 2개 | 868 / 4,661 / 5,535 | 5,540 |
| E2E-03-F-TXT | `gemini-3.8-flash` | 갈색 접이식 반지갑 | 0+3 | `[3]` / 1위 / 2개 | 미호출 / 4,371 / 4,375 | 4,380 |
| E2E-05-A-IMG | `gemini-4-argon` | 같은 지갑 대표 이미지 | 1+2 | `[3]` / 1위 / 2개 | 1,070 / 4,184 / 5,260 | 5,265 |

세 검색 모두 HTTP 200. 사진은 `gemini-embedding-2@256` 저장 벡터가 있는 1건과 명세 순서로 보충한 2건을 비교했다. Argon은 새 프로세스에서 같은 DB의 저장 벡터를 재사용했다. 자연어는 임베딩 없이 비교만 한 번 했다. 실호출은 모델 목록 조회 2회, 등록 분석 4회, 검색 비교 3회, 사진 임베딩 3회(저장 1·질의 2)로 마쳤다. 사진 질의에는 등록 대표 그림을 다시 사용했으므로 다른 각도·실물 사진의 정확도 측정은 아니다.

**통합 인계:** 실호출 이후 확인한 `main`은 `4144271`(PR #20)이며 AI 검색 모듈은 아직 없다. 이 `main`의 임시 복사본에 AI 변경을 겹친 뒤 품목 수정·검색 연결·AI 계약 테스트 **43건 통과**(외부 호출 없음). PM은 AI 변경의 통합 방식을 결정하고, 백엔드는 병합 후 검색 기본값·구 기대값 3건을 갱신한다. 브라우저 카드의 순위·근거 표시와 승인된 실물 사진 시연은 별도 인수 대상이다.

### PM 검토용 통합 브랜치

`feature/ai-main-review`의 `e4a61cd`는 `main`(`4144271`, #20)과 AI 결과(`ddf8d41`)를 충돌 없이 합친 검토 커밋이다. #18은 문서 PR로 `AI`에 병합됐고, 구현 PR #19는 미병합 종료 상태다. 이 검토 커밋은 `main` 병합을 뜻하지 않는다.

이 커밋에서 `backend/` 기준 `PYTHONPATH=. python -m pytest tests scripts/test_search_analyzer.py -q`로 **315 통과 / 3 실패**. 실호출은 반복하지 않았다. 기존 3개 외에 새 실패는 없었다. 백엔드 담당자가 `tests/test_baze_analyzer.py`에서 확인할 기대값은 다음과 같다.

| 실패한 테스트 | 새 계약에 맞출 내용 |
|---|---|
| `test_defaults_and_status_never_exposes_key` | 빈 모델 설정의 기대값을 `gemini-3.8-flash`로 변경. 키 미노출 검사는 유지. |
| `test_retries_transient_errors_then_succeeds` | 등록의 일시적 오류 재시도 검사는 재시도 대상인 500으로 수행. 503은 즉시 실패하는 별도 사례. |
| `test_quota_error_keeps_status_code_after_retries` | 등록 429·503은 1회만 요청하고 해당 상태를 보존한 `AnalyzerError`인지 확인. |

PM이 통합 경로를 확정하면 백엔드는 위 테스트와 모드 설명을 맞추고, 프론트는 `rank`·`match_reasons` 표시를 브라우저에서 확인한다.

### 선행 모의 검증 (실제 Gemini 호출 없음)

| 시험 (각 1건) | 모드 / 실제 모델 | 정답 → 반환 ID | 선별: 벡터 + 순서 | 임베딩 / 비교 / 검색 전체(ms) | 결과 |
|---|---|---|---|---|---|
| E2E-03 사진 API | mock / 없음 | 3 → 3, 2, 1 | 1 + 2 | 1 / 0 / 6 | HTTP 200, 3건 평가, 정답 포함 |
| E2E-03 자연어 API | mock / 없음 | 3 → 3, 2, 1 | 0 + 3 | 미호출 / 0 / 4 | HTTP 200, 3건 평가, 정답 포함 |
| 새 프로세스·같은 DB 사진 API | mock / 없음 | 3 → 3, 2, 1 | 1 + 2 | 1 / 0 / 8 | `mock-pixels@256` 재사용. 실제 Argon 검증 아님 |

- 등록 3품목 각각 2장: 주입한 응답으로 품목·색상·미확인 기종·이어폰 브랜드 미입력을 확인. 기존 `mock` HTTP 등록은 품목에 관계없이 고정된 스마트폰 값을 준다. 모의 검색은 후보 순서를 유지한다. 위 결과는 분류·검색 정확도나 Gemini 소요 시간이 아니다.
- `scripts/test_search_analyzer.py`: 신규 파일 추가 전 모듈 없음 재현 → 구현 후 **24 통과**. 두 모델 ID별 1회 요청, 순서·빈 근거·원문 미노출·범위 밖/중복 ID 거절 등을 검증. 기존 검색·임베딩 테스트 포함 **79 통과**(24건 포함). 빈 후보 무호출 200, 장애 502, 설정 503 확인.
- 기존 `pytest tests`: **272 통과 / 3 실패**. `tests/test_baze_analyzer.py`의 구 기본 모델 기대값, 503 후 재시도 성공 기대값, 429 요청 3회 기대값. 파일 소유자인 백엔드에 요청했다.
- 최신 `main` 화면은 비교 근거 표시 전이다. E2E-03 화면 인수는 프론트 연결 후, 실물 사진 품질은 PM 승인 사진으로 별도 확인한다.

**재현** (`backend/` 기준): `PYTHONPATH=. python scripts/smoke_factchat.py`는 무료 mock이다. 같은 명령에 `--live`를 추가하면 지정 계정용 서버 비밀 변수 `FINDYU_FACTCHAT_KEY`를 그 프로세스의 `BAZE_API_KEY`로 사용한다. 게이트웨이 주소는 `FINDYU_BAZE_BASE_URL=https://api.baze.co/v1/gateway`. `backend/.env`는 이미 `.gitignore`의 `.env` 규칙으로 제외된다. 토큰 원문 대신 보호된 변수 참조를 사용한다.

실호출 도구는 허용 모델 목록 확인 후 Flash 등록 3건·비교 2건, Argon 등록 1건·사진 비교 1건을 시도한다. 임베딩은 저장 1회·질의 최대 2회다. 모델별 프로세스는 같은 임시 DB를 공유한다. 요청 ID와 응답에 실제로 있는 모델 ID를 구분해 출력하며, 없는 응답 ID를 요청값으로 채우지 않는다. 오류 본문·사진·키는 출력하지 않는다.
