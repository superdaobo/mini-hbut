import asyncio
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qsl, urlsplit

import httpx
import jwt
import yaml
from fastapi.testclient import TestClient
from openapi_schema_validator import OAS31Validator
from openapi_spec_validator import validate

from app import create_app
from demo import ISSUER, ORIGIN, Synthetic
from provider import Provider


class Flow(unittest.TestCase):
    def setUp(self):
        self.provider = Synthetic()
        self.client = TestClient(create_app(self.provider), base_url=ORIGIN, headers={"Origin": ORIGIN},
                                 follow_redirects=False)
        self.addCleanup(self.client.close)

    def begin(self, *scopes):
        response = self.client.post("/auth/login", json={"scopes": scopes})
        self.assertEqual(response.status_code, 200)
        self.assertIn("HttpOnly", response.headers["set-cookie"])
        query = dict(parse_qsl(urlsplit(response.json()["authorization_url"]).query))
        self.assertEqual(query["scope"], " ".join(["openid", *scopes]))
        self.assertEqual(query["code_challenge_method"], "S256")
        return query

    def finish(self, *scopes):
        callback = self.provider.approve(self.begin(*scopes))
        response = self.client.get(callback)
        self.assertEqual(response.status_code, 303)
        return response.headers["location"]

    def test_callback_and_replay(self):
        q = self.begin()
        callback = self.provider.approve(q)
        for bad in [callback + "&state=other", callback.replace(q["state"], "other")]:
            self.assertEqual(self.client.get(bad).headers["location"], "/?auth=failed")
        self.assertEqual(self.client.get(callback).headers["location"], "/")
        self.assertEqual(self.client.get(callback).headers["location"], "/?auth=failed")
        me = self.client.get("/api/me")
        self.assertEqual(me.json()["granted_scopes"], ["openid"])
        self.assertNotIn("profile", me.json())
        self.assertEqual(me.headers["cache-control"], "no-store")
        self.assertNotIn(next(iter(self.provider.tokens)), me.text)

    def test_denied_or_changed(self):
        q = self.begin()
        denied = self.client.get("/auth/callback", params={"error": "access_denied", "state": q["state"]})
        self.assertEqual(denied.headers["location"], "/?auth=denied")
        self.assertEqual(self.client.get(self.provider.approve(q)).headers["location"], "/?auth=failed")
        for field in ("nonce", "code_challenge"):
            q = self.begin()
            q[field] = "different"
            self.assertEqual(self.client.get(self.provider.approve(q)).headers["location"], "/?auth=failed")
        self.assertEqual(self.client.get("/api/me").status_code, 401)

    def test_scopes_and_field_removal(self):
        self.assertEqual(self.finish("display_profile", "profile_bio"), "/")
        me = self.client.get("/api/me").json()
        self.assertEqual(me["profile"], {"nickname": "合成用户", "bio": "测试简介"})
        self.provider.override = {"granted_scopes": ["openid", "profile_bio"]}
        self.assertEqual(self.client.get("/api/me").json()["profile"], {"bio": "测试简介"})
        for bad in ("https://example.invalid", "data:image/jpeg;base64,", "data:image/jpeg;base64,??"):
            self.provider.override = {"profile": {"extra": "hidden", "avatar_url": bad}}
            self.assertNotIn("profile", self.client.get("/api/me").json())
        valid = "data:image/jpeg;base64,/9j/2Q=="
        self.provider.override = {"profile": {"avatar_url": valid}}
        self.assertEqual(self.client.get("/api/me").json()["profile"], {"avatar_url": valid})
        self.provider.override = {"granted_scopes": ["openid", "profile_bio"], "profile": {"bio": "hidden"}}
        self.assertEqual(self.finish(), "/")
        self.assertNotIn("profile", self.client.get("/api/me").json())

    def test_live_checks_outage_and_revocation(self):
        self.assertEqual(self.finish(), "/")
        self.client.get("/auth/session")
        self.client.post("/auth/heartbeat")
        self.client.get("/api/me")
        self.assertEqual(self.provider.checks, 4)
        self.provider.info_status = 503
        self.assertEqual(self.client.get("/api/me").status_code, 503)
        self.provider.info_status = 200
        self.assertEqual(self.client.get("/api/me").status_code, 200)
        self.provider.info_status = 401
        self.assertEqual(self.client.post("/auth/heartbeat").status_code, 401)
        self.provider.info_status = 200
        self.assertEqual(self.client.get("/auth/session").json(), {"authenticated": False})
        self.assertEqual(self.client.get("/api/me").status_code, 401)

    def test_identity_mismatch(self):
        for bad in [{"sub": "other"}, {"app_approval": False}, {"granted_scopes": "openid"},
                    {"hbut_verified_at": None}, {"granted_scopes": []}]:
            self.provider.override = {}
            self.assertEqual(self.finish(), "/")
            self.provider.override = bad
            self.assertEqual(self.client.get("/api/me").status_code, 401)

    def test_expiry(self):
        for ttl in (301, 0):
            self.provider.lifetime = ttl
            self.assertEqual(self.finish(), "/?auth=failed")
        self.provider.lifetime = 20
        self.assertEqual(self.finish(), "/")
        with patch("time.time", return_value=time.time() + 21):
            self.assertEqual(self.client.get("/api/me").status_code, 401)

    def test_logout_during_verification(self):
        async def scenario():
            transport = httpx.ASGITransport(app=create_app(self.provider))
            async with httpx.AsyncClient(transport=transport, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
                start = await client.post("/auth/login", json={})
                q = dict(parse_qsl(urlsplit(start.json()["authorization_url"]).query))
                callback = await client.get(self.provider.approve(q))
                self.assertEqual(callback.headers["location"], "/")
                ready, resume = asyncio.Event(), asyncio.Event()
                real = self.provider.identity

                async def delayed(row):
                    value = await real(row)
                    ready.set()
                    await resume.wait()
                    return value

                with patch.object(self.provider, "identity", delayed):
                    reading = asyncio.create_task(client.get("/api/me"))
                    await asyncio.wait_for(ready.wait(), 2)
                    self.assertEqual((await client.post("/auth/logout")).status_code, 200)
                    resume.set()
                    self.assertEqual((await reading).status_code, 401)

        asyncio.run(scenario())

    def test_logout_and_retry(self):
        self.assertEqual(self.finish(), "/")
        self.provider.logout_status = 503
        self.assertEqual(self.client.post("/auth/logout").status_code, 503)
        self.assertEqual(self.client.get("/api/me").status_code, 401)
        self.assertEqual(self.client.post("/auth/login", json={}).status_code, 409)
        self.provider.logout_status = 200
        self.assertEqual(self.client.post("/auth/logout").status_code, 200)
        self.assertFalse(self.provider.tokens)
        self.assertEqual(self.client.post("/auth/login?reuse=1", json={}).status_code, 401)
        self.assertEqual(self.finish(), "/")

    def test_guards(self):
        for path in ("login", "logout", "heartbeat"):
            r = self.client.post("/auth/" + path, headers={"Origin": ISSUER}, json={})
            self.assertEqual(r.status_code, 403)
        for data in [{"return_to": "//example.invalid"}, {"scopes": ["other"]}]:
            self.assertEqual(self.client.post("/auth/login", json=data).status_code, 400)
        self.assertEqual(self.client.post("/demo/revoke").status_code, 404)
        with self.assertRaises(ValueError):
            Provider(ISSUER, ORIGIN, "demo", "demo")

    def test_openapi(self):
        path = Path(__file__).resolve().parents[2] / "docs/2.0/openapi.yaml"
        spec = yaml.safe_load(path.read_text(encoding="utf-8"))
        validate(spec)
        self.assertEqual(spec["info"]["version"], "2.0.0-rc.1")
        self.assertEqual(set(spec["paths"]), {"/authorize", "/token", "/userinfo",
                         "/oidc/open-sdk/logout", "/.well-known/openid-configuration"})
        schema = OAS31Validator(spec)
        example = spec["paths"]["/userinfo"]["get"]["responses"]["200"]["content"]["application/json"]["example"]
        user = schema.evolve(schema={"$ref": "#/components/schemas/UserInfo"})
        user.validate(example)
        # 对照实际签发的合成响应，避免文档与示例各自通过却不兼容。
        issue = self.provider.redeem

        def validate_tokens(data):
            response = issue(data)
            tokens = response.json()
            schema.evolve(schema={"$ref": "#/components/schemas/Tokens"}).validate(tokens)
            claims = jwt.decode(tokens["id_token"], self.provider.key.public_key(), algorithms=["RS256"],
                                issuer=ISSUER, audience=self.provider.client_id)
            schema.evolve(schema={"$ref": "#/components/schemas/IdentityClaims"}).validate(claims)
            return response

        with patch.object(self.provider, "redeem", side_effect=validate_tokens) as redeem:
            self.assertEqual(self.finish("display_profile"), "/")
            form = redeem.call_args.args[0]
        form_schema = spec["paths"]["/token"]["post"]["requestBody"]["content"]
        schema.evolve(schema=form_schema["application/x-www-form-urlencoded"]["schema"]).validate(form)
        user.validate(next(iter(self.provider.tokens.values()))[1])
        self.assertFalse(user.is_valid(dict(example, granted_scopes=["display_profile"])))
        self.assertFalse(user.is_valid(dict(example, profile={"avatar_url": "https://example.invalid"})))
