"""连接已在固定回环地址运行的 demo:build，绝不自动跟随其他源的跳转。"""

import httpx

from demo import ORIGIN


def run():
    with httpx.Client(base_url=ORIGIN, headers={"Origin": ORIGIN}, trust_env=False, timeout=4) as client:
        def login(scopes):
            url = client.post("/auth/login", json={"scopes": scopes}).raise_for_status().json()["authorization_url"]
            if not url.startswith(ORIGIN + "/demo/authorize?"):
                raise RuntimeError("请仅连接本地 demo")
            callback = client.get(url).headers["location"]
            if not callback.startswith(ORIGIN + "/auth/callback?"):
                raise RuntimeError("意外的回调")
            result = client.get(callback)
            assert result.status_code == 303 and result.headers["location"] == "/"
            return client.get("/api/me").raise_for_status().json()

        assert "profile" not in login([])
        assert client.post("/auth/logout").status_code == 200
        assert client.get("/api/me").status_code == 401
        assert login(["display_profile"])["profile"] == {"nickname": "合成用户"}
        assert client.post("/auth/heartbeat").status_code == 200
        assert client.post("/demo/revoke").status_code == 200
        assert client.post("/auth/heartbeat").status_code == 401
        assert client.get("/auth/session").json() == {"authenticated": False}
        print("OK login / callback / logout / manual login / profile / heartbeat / revoke")


if __name__ == "__main__":
    run()
