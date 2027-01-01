"""普通应用的服务端 OIDC 客户端。仅信任部署时指定的签发方。"""

import base64
import hashlib
import re
import secrets
import time
from dataclasses import dataclass, field
from datetime import datetime
from urllib.parse import urlencode, urlsplit

import httpx
import jwt

SCOPES = ("openid", "display_profile", "profile_bio")
APPROVAL = ("sub", "app_approval", "hbut_verification_method", "hbut_verified_at", "hbut_approved_at")


class Invalid(Exception):
    """本次登录不可用。"""


class Unavailable(Exception):
    """平台暂时不可用。"""


def require(condition):
    if not condition:
        raise Invalid()


def challenge(verifier):
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")


def random_id():
    return secrets.token_urlsafe(32)


@dataclass
class Login:
    scopes: list[str]
    nonce: str = field(default_factory=random_id)
    verifier: str = field(default_factory=random_id)
    state: str = field(default_factory=random_id)
    until: float = field(default_factory=lambda: time.time() + 300)
    busy: bool = False


@dataclass
class Session:
    token: str
    approval: dict
    scopes: list[str]
    until: float
    closing: bool = False


def timestamp(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z", value))
    return datetime.fromisoformat(value).timestamp()


def object_body(response):
    value = response.json()
    require(isinstance(value, dict))
    return value


class Provider:
    def __init__(self, issuer, origin, client_id, secret, *, transport=None):
        for url in (issuer, origin):
            if transport and url == "http://127.0.0.1:4312":
                continue
            if not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?", url):
                raise ValueError("请配置 HTTPS 源，不带路径")
        if not client_id or not secret or issuer == origin:
            raise ValueError("请检查独立客户端配置")
        self.issuer, self.origin = issuer, origin
        self.client_id, self.secret = client_id, secret
        self.callback = origin + "/auth/callback"
        self.transport = transport

    def authorize(self, tx):
        return self.issuer + "/authorize?" + urlencode({
            "client_id": self.client_id, "redirect_uri": self.callback, "response_type": "code",
            "scope": " ".join(tx.scopes), "state": tx.state, "nonce": tx.nonce,
            "code_challenge": challenge(tx.verifier), "code_challenge_method": "S256",
        })

    async def request(self, method, path, **kwargs):
        async with httpx.AsyncClient(transport=self.transport, trust_env=False,
                                     follow_redirects=False, timeout=4) as client:
            response = await client.request(method, self.issuer + path, **kwargs)
        if response.status_code == 401:
            raise Invalid()
        if path == "/token" and response.status_code == 400:
            raise Invalid()
        if not response.is_success:
            raise Unavailable()
        return response

    async def exchange(self, tx, code):
        meta = object_body(await self.request("GET", "/.well-known/openid-configuration"))
        require(meta.get("issuer") == self.issuer)
        for name, path in (("authorization", "/authorize"), ("token", "/token"), ("userinfo", "/userinfo")):
            require(meta.get(name + "_endpoint") == self.issuer + path)
        uri = meta["jwks_uri"]
        require(isinstance(uri, str) and uri.startswith(self.issuer + "/"))
        require(not urlsplit(uri).fragment)
        start = time.time()
        tokens = object_body(await self.request("POST", "/token", data={
            "client_id": self.client_id, "client_secret": self.secret,
            "grant_type": "authorization_code", "code": code, "code_verifier": tx.verifier,
            "redirect_uri": self.callback,
        }))
        ttl, token = tokens["expires_in"], tokens["access_token"]
        require(type(ttl) is int and 0 < ttl <= 300)
        require(isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", token))
        require(isinstance(tokens["token_type"], str) and tokens["token_type"].lower() == "bearer")
        require(isinstance(tokens["scope"], str))
        scopes = [s for s in tx.scopes if s in tokens["scope"].split(" ")]
        require("openid" in scopes)

        # 不根据令牌给出的 URL 取钥。只用固定签发方的同源公钥。
        keys = object_body(await self.request("GET", uri[len(self.issuer):]))["keys"]
        raw = tokens["id_token"]
        kid = jwt.get_unverified_header(raw)["kid"]
        require(isinstance(kid, str) and kid and isinstance(keys, list))
        matches = [k for k in keys if isinstance(k, dict) and k.get("kid") == kid
                   and k.get("kty") == "RSA" and k.get("use", "sig") == "sig"
                   and k.get("alg", "RS256") == "RS256"]
        require(len(matches) == 1)
        claims = jwt.decode(raw, jwt.PyJWK.from_dict(matches[0]).key, algorithms=["RS256"],
                            issuer=self.issuer, audience=self.client_id,
                            options={"require": ["exp", "nbf", "iat", "sub"], "strict_aud": True})
        require(claims["nonce"] == tx.nonce and claims.get("azp", self.client_id) == self.client_id)
        require(all(type(claims[k]) is int for k in ("iat", "nbf", "exp")))
        require(0 < claims["exp"] - claims["iat"] <= 300)
        require(re.fullmatch(r"oid_[a-f0-9]{64}", claims["sub"]))
        require(claims["app_approval"] is True and claims["hbut_verification_method"] == "school_verify")
        verified, approved = (timestamp(claims[k]) for k in APPROVAL[-2:])
        now = time.time()
        require(verified <= approved and now - 300 < approved <= now + 5)
        return Session(token, {k: claims[k] for k in APPROVAL}, scopes, min(start + ttl, claims["exp"]))

    async def identity(self, session):
        info = object_body(await self.request("GET", "/userinfo",
                                             headers={"Authorization": "Bearer " + session.token}))
        require(info.get("app_approval") is True)
        require(all(info.get(k) == v for k, v in session.approval.items()))
        granted = info.get("granted_scopes")
        require(isinstance(granted, list) and all(isinstance(s, str) for s in granted))
        scopes = [s for s in session.scopes if s in granted]
        require("openid" in scopes)
        # 只投影本次实际获准的字段。原始响应不进会话。
        profile = {}
        source = info.get("profile", {})
        require(isinstance(source, dict))
        for key in ("nickname", "avatar_url", "bio"):
            scope = "profile_bio" if key == "bio" else "display_profile"
            value = source.get(key)
            if scope in scopes and isinstance(value, str) and value:
                if key != "avatar_url" or re.fullmatch(r"data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}", value):
                    profile[key] = value
        result = {"authenticated": True, "open_id": info["sub"], "granted_scopes": scopes,
                  "verification": {"status": "verified", "verified_at": info["hbut_verified_at"],
                                   "approved_at": info["hbut_approved_at"]}}
        if profile:
            result["profile"] = profile
        return result

    async def logout(self, session):
        try:
            await self.request("POST", "/oidc/open-sdk/logout", json={},
                               headers={"Authorization": "Bearer " + session.token})
        except Invalid:  # 401 表示该会话已经失效
            pass
