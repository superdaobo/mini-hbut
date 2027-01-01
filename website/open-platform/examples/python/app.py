"""单进程 FastAPI 示例。部署配置只在 configured 工厂中读取。"""

import asyncio
import os
import time

import httpx
import jwt
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse

from provider import SCOPES, Invalid, Login, Provider, Session, Unavailable, random_id

DOWN = (httpx.HTTPError, TimeoutError, Unavailable)
BAD = (Invalid, jwt.PyJWTError, KeyError, ValueError, TypeError, OverflowError)


def error(status, code):
    return JSONResponse({"error": code}, status_code=status)


def create_app(provider):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    secure = provider.origin.startswith("https:")
    name = "__Host-campus" if secure else "demo-campus"
    # 单事件循环，无 await 的读改写之间不会切换任务。多实例须替换成共享原子存储。
    rows: dict[str, Login | Session] = {}

    def current(request):
        return request.cookies.get(name, "")

    def drop(key, expected):
        if rows.get(key) is expected:
            rows.pop(key, None)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if request.headers.get("host") != provider.origin.split("//")[1]:
            response = error(400, "INVALID_HOST")
        elif request.method == "POST" and request.headers.getlist("origin") != [provider.origin]:
            response = error(403, "ORIGIN_REJECTED")
        else:
            now = time.time()
            for key in [k for k, v in rows.items() if v.until <= now]:
                rows.pop(key)
            response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.post("/auth/login")
    async def login(request: Request):
        if "reuse" in request.query_params:
            return error(401, "MANUAL_LOGIN_REQUIRED")
        try:
            body = await request.json()
        except ValueError:
            return error(400, "BAD_REQUEST")
        if not isinstance(body, dict) or body.get("return_to", "/") != "/":
            return error(400, "INVALID_RETURN_TO")
        wanted = body.get("scopes", [])
        if not isinstance(wanted, list) or any(s not in SCOPES for s in wanted):
            return error(400, "INVALID_SCOPES")
        key = current(request)
        old = rows.get(key)
        if isinstance(old, Session) and old.closing:
            return error(409, "LOGOUT_PENDING")
        if len(rows) >= 1024 and not old:
            return error(503, "SERVICE_UNAVAILABLE")
        rows.pop(key, None)
        tx = Login([s for s in SCOPES if s == "openid" or s in wanted])
        key = random_id()
        rows[key] = tx
        response = JSONResponse({"authorization_url": provider.authorize(tx)})
        response.set_cookie(name, key, max_age=600, secure=secure, httponly=True, samesite="lax")
        return response

    @app.get("/auth/callback")
    async def callback(request: Request):
        key, q = current(request), request.query_params
        tx = rows.get(key)
        if not isinstance(tx, Login) or tx.busy or q.getlist("state") != [tx.state]:
            return RedirectResponse("/?auth=failed", 303)
        if "error" in q or len(q.getlist("code")) != 1 or not q["code"] or q.get("iss", provider.issuer) != provider.issuer:
            drop(key, tx)
            return RedirectResponse("/?auth=denied" if "error" in q else "/?auth=failed", 303)
        tx.busy = True
        try:
            async with asyncio.timeout(12):
                session = await provider.exchange(tx, q["code"])
                await provider.identity(session)
            # 等待换票时可能已退出或切号，不能写回旧事务。
            if rows.get(key) is not tx or min(tx.until, session.until) <= time.time():
                raise Invalid()
            rows[key] = session
            return RedirectResponse("/", 303)
        except DOWN:
            return error(503, "RESTART_LOGIN")
        except BAD:
            return RedirectResponse("/?auth=failed", 303)
        finally:
            drop(key, tx)

    @app.get("/")
    @app.get("/auth/session")
    @app.post("/auth/heartbeat")
    @app.get("/api/me")
    async def check(request: Request):
        key = current(request)
        row = rows.get(key)
        if isinstance(row, Session) and not row.closing:
            try:
                async with asyncio.timeout(5):
                    info = await provider.identity(row)
                if rows.get(key) is row and not row.closing and row.until > time.time():
                    if request.method == "POST":
                        info["ok"] = True
                    return info
            except DOWN:
                return error(503, "SERVICE_UNAVAILABLE")
            except BAD:
                if not row.closing:
                    drop(key, row)
        if request.url.path in ("/", "/auth/session"):
            return {"authenticated": False}
        return error(401, "APP_APPROVAL_REQUIRED")

    @app.post("/auth/logout")
    async def logout(request: Request):
        key = current(request)
        row = rows.get(key)
        if isinstance(row, Session):
            row.closing = True
            try:
                async with asyncio.timeout(5):
                    await provider.logout(row)
            except DOWN:
                return error(503, "RETRY_LOGOUT")
        drop(key, row)
        response = JSONResponse({"authenticated": False})
        response.delete_cookie(name, secure=secure, httponly=True, samesite="lax")
        return response

    return app


def configured():
    return create_app(Provider(os.environ["MINI_HBUT_OIDC_ISSUER"], os.environ["PUBLIC_URL"],
                               os.environ["MINI_HBUT_CLIENT_ID"], os.environ["MINI_HBUT_CLIENT_SECRET"]))
