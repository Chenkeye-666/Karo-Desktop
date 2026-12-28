from conftest import TZ_HEADER, auth


def test_envelope_structure_for_422_and_401(client, token):
    resp_422 = client.patch("/api/v1/palace/room", json={"theme": "invalid"}, headers=auth(token))
    resp_401 = client.get("/api/v1/palace/rewards", headers=TZ_HEADER)
    for resp in (resp_422, resp_401):
        body = resp.get_json()
        assert set(body) == {"error", "meta"}
        assert set(body["error"]) == {"code", "message"}
        assert "server_time" in body["meta"]
    assert resp_422.get_json()["error"]["code"] == "VALIDATION_ERROR"
    assert resp_401.get_json()["error"]["code"] == "UNAUTHORIZED"
