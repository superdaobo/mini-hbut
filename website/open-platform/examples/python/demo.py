"""仅用于本机合成演示。所有签发方请求都交给 MockTransport。"""

import json
import time
from datetime import datetime, timezone
from urllib.parse import parse_qsl, urlencode

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Request
from fastapi.responses import RedirectResponse

from app import create_app
from provider import Provider, challenge, random_id

ORIGIN = "http://127.0.0.1:4312"
ISSUER = "https://issuer.example.invalid"


class Synthetic(Provider):
    def __init__(self):
        super().__init__(ISSUER, ORIGIN, "demo", random_id(), transport=httpx.MockTransport(self.reply))
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.codes, self.tokens = {}, {}
        self.checks = 0
        self.info_status = self.logout_status = 200
        self.override = {}
        self.lifetime = 300

    def authorize(self, tx):
        return super().authorize(tx).replace(ISSUER, ORIGIN + "/demo", 1)

    def approve(self, query):
        now = time.time()
        self.codes = {k: v for k, v in self.codes.items() if v[0] > now}
        code = random_id()
        self.codes[code] = (now + 60, dict(query))
        return self.callback + "?" + urlencode({"state": query["state"], "code": code})

    def redeem(self, data):
        deadline, q = self.codes.pop(data["code"], (0, {}))
        if (deadline <= time.time() or data["client_id"] != q["client_id"] or
                data["client_secret"] != self.secret or data["redirect_uri"] != q["redirect_uri"] or
                data["grant_type"] != "authorization_code" or challenge(data["code_verifier"]) != q["code_challenge"]):
            return httpx.Response(400, json={"error": "invalid_grant"})
        now = int(time.time())
        stamp = datetime.fromtimestamp(now, timezone.utc).isoformat().replace("+00:00", "Z")
        approval = {"sub": "oid_" + "a" * 64, "app_approval": True, "hbut_verification_method": "school_verify",
                    "hbut_verified_at": stamp, "hbut_approved_at": stamp}
        claims = dict(approval, iss=ISSUER, aud=self.client_id, nonce=q["nonce"], iat=now, nbf=now, exp=now + 300)
        encoded = jwt.encode(claims, self.key, algorithm="RS256", headers={"kid": "demo"})
        token = random_id()
        scopes = q["scope"].split()
        info = dict(approval, granted_scopes=scopes)
        if "display_profile" in scopes:
            info["profile"] = {"nickname": "合成用户"}
        if "profile_bio" in scopes:
            info.setdefault("profile", {})["bio"] = "测试简介"
        self.tokens = {k: v for k, v in self.tokens.items() if v[0] > now}
        self.tokens[token] = (now + self.lifetime, info)
        return httpx.Response(200, json={"id_token": encoded, "access_token": token, "token_type": "Bearer",
                                         "scope": q["scope"], "expires_in": self.lifetime})

    def reply(self, request):
        path = request.url.path
        if path == "/.well-known/openid-configuration":
            return httpx.Response(200, json={"issuer": ISSUER, "authorization_endpoint": ISSUER + "/authorize",
                "token_endpoint": ISSUER + "/token", "userinfo_endpoint": ISSUER + "/userinfo",
                "jwks_uri": ISSUER + "/keys"})
        if path == "/keys":
            jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key()))
            return httpx.Response(200, json={"keys": [dict(jwk, kid="demo", use="sig")]})
        if path == "/token":
            return self.redeem(dict(parse_qsl(request.content.decode())))
        token = request.headers["Authorization"].removeprefix("Bearer ")
        deadline, info = self.tokens.get(token, (0, {}))
        if deadline <= time.time():
            return httpx.Response(401)
        if path == "/userinfo" and request.method == "GET":
            self.checks += 1
            return httpx.Response(self.info_status, json={**info, **self.override})
        if path == "/oidc/open-sdk/logout" and request.method == "POST" and json.loads(request.content) == {}:
            if self.logout_status == 200:
                self.tokens.pop(token)
            return httpx.Response(self.logout_status)
        return httpx.Response(400)


def build():
    provider = Synthetic()
    app = create_app(provider)

    @app.get("/demo/authorize")
    async def authorize(request: Request):
        return RedirectResponse(provider.approve(request.query_params), 303)

    @app.post("/demo/revoke")
    async def revoke():
        # 仅模拟这个合成账户在主 App 内撤回全部授权。
        provider.tokens.clear()
        provider.codes.clear()
        return {"revoked": True}

    return app
