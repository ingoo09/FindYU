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
