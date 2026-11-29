"""선별이 끝난 후보 묶음을 FactChat에 한 번만 비교 요청한다."""

import json
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, ValidationError

import baze_analyzer as ba
from gemini_analyzer import AnalyzerError
from search_adapter import MAX_CANDIDATES, MAX_REASONS, MAX_REASON_LENGTH

_gateway = ba.BazeAnalyzer()
_prompt = (Path(__file__).parent / 'prompts' / 'search_compare_v1.md').read_text(encoding='utf-8').strip()


class _RankedItem(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid')
    id: int
    match_reasons: list[Annotated[str, Field(min_length=1, max_length=MAX_REASON_LENGTH)]] = Field(max_length=MAX_REASONS)


class _Comparison(BaseModel):
    model_config = ConfigDict(strict=True, extra='forbid')
    results: list[_RankedItem] = Field(max_length=MAX_CANDIDATES)


_format = {'type': 'json_schema', 'json_schema': {
    'name': 'compare_found_items', 'strict': True, 'schema': _Comparison.model_json_schema(),
}}


def _parts(label: str, record: dict, keys: tuple) -> list[dict]:
    data = {key: record.get(key) for key in keys}
    parts = [{'type': 'text', 'text': label + ': ' + json.dumps(data, ensure_ascii=False)}]
    if record.get('image_jpeg'):
        parts.append(ba.jpeg_part(record['image_jpeg']))
    return parts


def compare(query: dict, candidates: list[dict]) -> dict:
    if not candidates:
        return {'results': []}
    ids = [c.get('id') for c in candidates]
    if (len(ids) > MAX_CANDIDATES or any(type(i) is not int for i in ids) or len(set(ids)) != len(ids)):
        raise AnalyzerError('검색 비교 후보 형식이 올바르지 않습니다.')

    content = _parts('검색 자료', query, ('kind', 'text', 'location', 'occurred_at'))
    for candidate in candidates:
        content.extend(_parts('후보 자료', candidate, ('id', 'category', 'description', 'form_values', 'location', 'occurred_at')))
    messages = [{'role': 'system', 'content': _prompt}, {'role': 'user', 'content': content}]
    text, _ = _gateway.completion(messages, _format, operation='검색')
    error = '검색 비교 응답 형식이 올바르지 않습니다.'
    try:
        result = _Comparison.model_validate_json(text)
    except ValidationError:
        raise AnalyzerError(error) from None
    ranked = [r.id for r in result.results]
    if len(set(ranked)) != len(ranked) or not set(ranked).issubset(ids):
        raise AnalyzerError(error)
    return result.model_dump()
