"""
학교 팩트챗(마인드로직 BAZE API Gateway) 기반 습득물 등록 분석
(FINDYU_REGISTRATION_ANALYZER_MODE=baze).

- OpenAI 호환 /chat/completions 로 Gemini 모델을 호출한다.
- 시스템 프롬프트, 응답 스키마(IdentifyItemResult), 정규화·식별수준 결정은
  gemini 모드(gemini_analyzer.py)와 같은 것을 그대로 쓴다 → DB 저장 형식도 같다.
- 구조화 출력: response_format=json_schema 로 요청하고, 응답은 백엔드에서 pydantic으로 다시 검증한다.
  (2026-11-25 확인: 게이트웨이에서 이미지 입력과 json_schema enum 제약이 모두 동작)

환경변수
- BAZE_API_KEY          (필수) 팩트챗 API 키
- FINDYU_BAZE_BASE_URL  기본 https://factchat-cloud.mindlogic.ai/v1/gateway
- FINDYU_BAZE_MODEL     개발 기본 gemini-3.8-flash, 실사용 gemini-4-argon 명시
- FINDYU_BAZE_TIMEOUT   요청당 제한 시간(초), 기본 120
"""

import base64
import logging
import math
import os
import re
import threading
import time

from PIL import Image
from pydantic import ValidationError

import gemini_analyzer as ga
from gemini_analyzer import AnalyzerConfigError, AnalyzerError

logger = logging.getLogger("findyu.baze")

DEFAULT_BASE_URL = "https://factchat-cloud.mindlogic.ai/v1/gateway"
DEFAULT_MODEL = "gemini-3.8-flash"
DEFAULT_TIMEOUT = 120.0

RETRY_ATTEMPTS = 3
RETRY_INITIAL_DELAY = 2.0
RETRY_MAX_DELAY = 10.0


def baze_model() -> str:
    return os.getenv("FINDYU_BAZE_MODEL", "").strip() or DEFAULT_MODEL


def baze_base_url() -> str:
    root = (os.getenv("FINDYU_BAZE_BASE_URL", "").strip() or DEFAULT_BASE_URL).rstrip("/")
    # Gemini SDK 주소를 받더라도 등록·검색·임베딩은 같은 호스트의 호환 API를 쓴다.
    return root.removesuffix("/gemini") if root.endswith("/v1/gateway/gemini") else root


def config_status() -> dict:
    """서버 상태 표시용. API 키 값은 노출하지 않는다."""
    api_key = os.getenv("BAZE_API_KEY", "").strip()
    missing = [] if api_key else ["BAZE_API_KEY"]
    return {
        "ready": not missing,
        "base_url": baze_base_url(),
        "model": baze_model(),
        "prompt_version": ga.PROMPT_VERSION,
        "error": config_error_message(missing) if missing else None,
    }


def config_error_message(missing: list[str]) -> str:
    return (
        f"BAZE(팩트챗) 등록 분석에 필요한 환경변수가 없습니다: {', '.join(missing)}. "
        "backend/.env 파일에 설정한 뒤 서버를 다시 시작하세요 (backend/.env.example 참고)."
    )


def response_format() -> dict:
    return {
        "type": "json_schema",
        "json_schema": {
            "name": "identify_item",
            # pydantic 스키마(Optional → anyOf null, 기본값 등)는 OpenAI strict 규칙과 맞지 않으므로
            # strict는 끄고, 결과는 parse_response에서 pydantic으로 검증한다
            "strict": False,
            "schema": ga.IdentifyItemResult.model_json_schema(),
        },
    }


def build_messages(system_prompt: str, images: list[Image.Image]) -> list[dict]:
    content = []
    for index, image in enumerate(images, start=1):
        content.append({"type": "text", "text": f"사진 {index}"})
        content.append(jpeg_part(ga.encode_image(image)))
    content.append({"type": "text", "text": f"위 사진 {len(images)}장의 물품을 식별하세요."})
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": content},
    ]


def jpeg_part(jpeg: bytes) -> dict:
    data = base64.b64encode(jpeg).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{data}"}}


def _log_model_id(value) -> str:
    # 임의의 응답 본문이나 개행 등을 모델 ID로 기록하지 않는다.
    if isinstance(value, str) and re.fullmatch(r"(?:(?:google|models)/)?gemini-[A-Za-z0-9._-]{1,80}", value):
        return value
    return "미확인"


def extract_content(payload: dict) -> str | None:
    try:
        content = payload["choices"][0]["message"].get("content")
    except (KeyError, IndexError, TypeError, AttributeError):
        return None
    if isinstance(content, list):  # 일부 게이트웨이는 content part 배열로 준다
        parts = [part['text'] for part in content if isinstance(part, dict) and 'text' in part]
        content = "".join(parts) if all(isinstance(part, str) for part in parts) else None
    if not isinstance(content, str):
        return None
    text = content.strip()
    # 프롬프트 방식 응답처럼 ```json 코드 블록으로 감싼 경우도 허용
    if text.startswith("```"):
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:]
        text = text.strip()
    return text or None


class BazeAnalyzer:
    def __init__(self, http_client=None, sleep=time.sleep):
        # 테스트에서는 가짜 http client를 주입한다
        self._http = http_client
        self._sleep = sleep
        self._lock = threading.Lock()
        self._system_prompt = None

    def _get_http(self):
        if self._http is None:
            with self._lock:
                if self._http is None:
                    import httpx

                    try:
                        timeout = float(os.getenv("FINDYU_BAZE_TIMEOUT", "") or DEFAULT_TIMEOUT)
                        if not math.isfinite(timeout) or timeout <= 0:
                            raise ValueError
                    except ValueError:
                        raise AnalyzerConfigError("FINDYU_BAZE_TIMEOUT은 양수여야 합니다.") from None
                    self._http = httpx.Client(timeout=timeout)
        return self._http

    def _get_system_prompt(self):
        if self._system_prompt is None:
            self._system_prompt = ga.load_system_prompt()
        return self._system_prompt

    def _post(self, url: str, headers: dict, body: dict, attempts: int):
        """검색은 한 번만 호출한다. 등록도 429·503은 즉시 반환한다."""
        http = self._get_http()
        delay = RETRY_INITIAL_DELAY
        for attempt in range(1, attempts + 1):
            last = attempt == attempts
            try:
                response = http.post(url, headers=headers, json=body)
            except Exception:  # 타임아웃·전송 오류 원문에 주소 등이 있을 수 있다.
                if last:
                    raise AnalyzerError("BAZE 호출에 실패했습니다.") from None
            else:
                if 200 <= response.status_code < 300:
                    return response
                if response.status_code == 401:
                    raise AnalyzerError("BAZE API 키가 유효하지 않습니다 (401).")
                if response.status_code in (429, 503) or response.status_code not in ga.RETRY_STATUS_CODES or last:
                    raise AnalyzerError(f"BAZE API 오류 ({response.status_code})")
            logger.warning("BAZE 일시적 오류, %.0f초 후 재시도 (%d/%d)", delay, attempt, attempts)
            self._sleep(delay)
            delay = min(delay * 2, RETRY_MAX_DELAY)
        raise AssertionError("unreachable")

    def completion(self, messages, schema, *, operation, attempts=1) -> tuple[str, str]:
        key = os.getenv("BAZE_API_KEY", "").strip()
        if not key:
            raise AnalyzerConfigError("BAZE_API_KEY 설정이 필요합니다.")
        model = baze_model()
        body = {"model": model, "messages": messages, "response_format": schema, "temperature": 0}
        response = self._post(f"{baze_base_url()}/chat/completions", {"Authorization": f"Bearer {key}"}, body, attempts)
        try:
            payload = response.json()
        except ValueError:
            raise AnalyzerError("BAZE 응답이 JSON이 아닙니다.") from None
        text = extract_content(payload)
        if not text:
            raise AnalyzerError("BAZE 응답 내용이 없거나 형식이 올바르지 않습니다.")
        logger.info("%s requested_model=%s response_model=%s", operation, _log_model_id(model), _log_model_id(payload.get('model')))
        return text, model

    def analyze(self, images: list[Image.Image]) -> dict:
        """사진 1장 이상 → 정규화된 등록 정보 dict (gemini_analyzer.normalize_result와 같은 형식)."""
        if not images:
            raise ValueError("분석할 사진이 없습니다.")
        if len(images) > ga.MAX_IMAGES:
            raise ValueError(f"사진은 최대 {ga.MAX_IMAGES}장까지 분석할 수 있습니다.")

        text, model = self.completion(build_messages(self._get_system_prompt(), images), response_format(),
                                      operation="등록", attempts=RETRY_ATTEMPTS)
        try:
            result = ga.IdentifyItemResult.model_validate_json(text)
        except ValidationError:
            raise AnalyzerError("BAZE 등록 응답이 스키마와 맞지 않습니다.") from None
        normalized = ga.normalize_result(result, image_count=len(images))
        normalized["model"] = model
        return normalized
