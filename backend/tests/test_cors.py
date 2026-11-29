"""배포 화면(https://ingoo09-findyu.baze.cloud)에서 백엔드를 부를 수 있는지 (CORS).

TestClient를 with 없이 쓴다: startup(백그라운드 작업자)을 띄우지 않아 다른 테스트에 영향이 없다.
"""

from fastapi.testclient import TestClient

import main

DEPLOY = "https://ingoo09-findyu.baze.cloud"
client = TestClient(main.app)


def _preflight(origin):
    return client.options("/items", headers={"Origin": origin, "Access-Control-Request-Method": "POST"})


def test_deploy_origin_allowed():
    response = _preflight(DEPLOY)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == DEPLOY
    assert client.get("/", headers={"Origin": DEPLOY}).headers["access-control-allow-origin"] == DEPLOY


def test_local_dev_origin_still_allowed():
    assert _preflight("http://localhost:5173").headers["access-control-allow-origin"] == "http://localhost:5173"


def test_unknown_origin_rejected():
    assert "access-control-allow-origin" not in _preflight("https://evil.example.com").headers


def test_extra_origins_from_env(monkeypatch):
    monkeypatch.setenv("FINDYU_CORS_ORIGINS", "https://a.example.com/, https://b.example.com")
    origins = main.cors_origins()
    assert origins[:3] == list(main.DEFAULT_CORS_ORIGINS)
    assert origins[3:] == ["https://a.example.com", "https://b.example.com"]
