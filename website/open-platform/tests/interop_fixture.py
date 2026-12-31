"""Test-only #64 + #74 ASGI routes. No production account, DB, listener or key.
Start ONLY via npm run test:interop with the two sibling test checkouts.
"""
import sys, os, json, socket, tempfile, threading, time, secrets, warnings, logging, ipaddress
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit, parse_qs
from types import SimpleNamespace
from dataclasses import replace
auth_dir, game_dir, callback = sys.argv[1:]
assert urlsplit(callback).hostname == "127.0.0.1" and urlsplit(callback).path == "/auth/callback"
for d in (auth_dir, game_dir):
    sys.path[:0] = [str(Path(d).resolve()), str(Path(d).resolve() / "tests")]
import uvicorn, jwt
from fastapi import Request
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import serialization, hashes
from cryptography.hazmat.primitives.asymmetric import rsa
import test_oidc_school_bridge as auth
import test_game_platform_routes as game
import test_game_platform_wallet_routes as wallet
from identity_auth.config import IdentityAuthSettings
from identity_auth.dependencies import build_authenticator
from identity_auth_helpers import make_access_token, make_key_pair, public_jwk_b64
from modules.game_platform.routes import register_game_platform_routes

def output(msg):
    print(json.dumps(msg), flush=True)

def main():
    logging.disable(logging.CRITICAL)  # Never emit callback/poll tokens or synthetic identity.
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    origin = "https://127.0.0.1:" + str(sock.getsockname()[1])
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    dn=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,"local-only integration test")])
    now=datetime.now(timezone.utc)
    cert=(x509.CertificateBuilder().subject_name(dn).issuer_name(dn).public_key(ca_key.public_key())
          .serial_number(x509.random_serial_number()).not_valid_before(now-timedelta(minutes=1))
          .not_valid_after(now+timedelta(hours=1)).add_extension(x509.BasicConstraints(ca=True,path_length=0),critical=True)
          .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]),False)
          .sign(ca_key,hashes.SHA256()))
    with tempfile.TemporaryDirectory(prefix="campus-sdk-interop-") as tmp:
        certfile=Path(tmp)/"local.pem"; keyfile=Path(tmp)/"local.key"
        certfile.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        keyfile.write_bytes(ca_key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
        auth.ISSUER = origin
        auth.CASDOOR_CLIENT_ID = "playground-only-test"
        auth.CASDOOR_CLIENT_SECRET = "synthetic-secret-not-a-real-registration"
        auth.CASDOOR_REDIRECT_URI = callback
        old_issuer=origin+"/fixture-casdoor"
        old_aud="fixture-native"
        private=make_key_pair()
        canonical="fixture-existing-player"
        os.environ.update(SSL_CERT_FILE=str(certfile),NO_PROXY="127.0.0.1,localhost",
            OPEN_SDK_SUBJECT_SECRET=secrets.token_urlsafe(48), OPEN_SDK_PLAYGROUND_CLIENT_ID=auth.CASDOOR_CLIENT_ID,
            OPEN_SDK_CASDOOR_JWKS_URL=old_issuer+"/jwks", MINI_HBUT_PLAYGROUND_ISSUER=origin,
            MINI_HBUT_PLAYGROUND_JWKS_URL=origin+"/jwks.json", MINI_HBUT_PLAYGROUND_CLIENT_ID=auth.CASDOOR_CLIENT_ID,
            MINI_HBUT_PLAYGROUND_MAIN_AUDIENCE=old_aud,
            GAME_PLATFORM_PLAYER_REF_PEPPER="synthetic-player-ref-pepper")
        h=auth.BridgeHarness(bridge_enabled=True, approval_mode="playground")
        device=auth.FakeDevice()
        h.verify_via_school(device)
        def old_token():
            return make_access_token(private,student_id=auth.SID,scopes={"game.play"},issuer=old_issuer,audience=old_aud,
                verification_method="school_verify",extra_claims={"sub":canonical,"client_id":old_aud})
        h.app.state.school_session=SimpleNamespace(signer=h.signer,config=SimpleNamespace(
            casdoor_base_url=old_issuer,casdoor_issuer=old_issuer,casdoor_client_id=old_aud,
            casdoor_host_header=None,scope="game.play",assertion_issuer=origin,timeout_seconds=5))
        @h.app.get("/fixture-casdoor/jwks")
        def jwks(): return {"keys":[public_jwk_b64(private)]}
        @h.app.post("/fixture-casdoor/api/login/oauth/access_token")
        async def token(request: Request):
            fields=parse_qs((await request.body()).decode())
            assert fields["client_id"] == [old_aud]
            assert fields["grant_type"] == ["urn:ietf:params:oauth:grant-type:jwt-bearer"]
            assertion=fields["assertion"][0]
            k=jwt.PyJWK.from_dict(h.signer.jwks()["keys"][0]).key
            claims=jwt.decode(assertion,k,algorithms=["RS256"],issuer=origin,audience=old_aud)
            assert claims["hbut_student_id"]==auth.SID and claims["token_use"]=="mini-hbut-casdoor-session-assertion"
            return {"access_token":old_token(),"token_type":"Bearer"}
        # Only Casdoor/school external services, hardware and DB are fixtures.
        # Canonical resolution, both JWKS validators, B1 support, OIDC, game HTTP routes, ticket/session logic are real.
        native=build_authenticator(settings=IdentityAuthSettings(issuer=old_issuer,audience=old_aud,
            jwks_url=old_issuer+"/jwks",enabled=True,strict_scopes=True,scopes={"game.play"}),
            legacy_verifier=None,metric_prefix="forum")
        repo=game.FakeGamePlatformRepository()
        rows=[dict(row,player_id=canonical) for row in wallet._ledger_rows()]
        repo.storage=wallet._FakeStorage(wallet._LedgerDB(rows=rows))
        class Wallet:
            async def get_account(self,player_id,*,config=None):
                assert player_id==canonical
                return {"xp_balance":100,"coin_balance":3}
        repo.wallet=Wallet()
        state=game.GamePlatformRoutesState(config=replace(game._config(),run_v2_enabled=True),
            repository=repo,authenticator=native,limiter=game.SlidingWindowLimiter(enabled=False))
        register_game_platform_routes(h.app,state=state)
        server=uvicorn.Server(uvicorn.Config(h.app,log_level="critical",access_log=False,
            ssl_certfile=str(certfile),ssl_keyfile=str(keyfile)))
        thread=threading.Thread(target=lambda:server.run(sockets=[sock]),daemon=True)
        thread.start()
        try:
            for _ in range(200):
                if server.started: break
                time.sleep(.025)
            assert server.started
            headers={"Authorization":"Bearer "+old_token()}
            old=h.client.get(game.BASE+"/me/wallet",headers=headers); assert old.status_code==200, old.status_code
            history=h.client.get(game.BASE+"/me/wallet/ledger",headers=headers);assert history.status_code==200
            output({"origin":origin,"cert":certfile.read_text(),"wallet":old.json()["xp_total"],
                "history":[e["entry_id"] for e in history.json()["items"]]})
            for line in sys.stdin:
                cmd=json.loads(line)
                if cmd=="stop": break
                p=urlsplit(cmd["approve"])
                assert (p.scheme,p.netloc)==("minihbut","school-login")
                q=parse_qs(p.query);rid=q["request_id"][0];code=q["code"][0]
                detail=h.client.post(auth.lc.DETAIL_PATH_TEMPLATE.format(request_id=rid),json={"code":code})
                assert detail.status_code==200 and detail.json()["shared_fields"]==["app_open_id","verified_at","approved_at","first_party_game_account"]
                approved=h.client.post(auth.lc.APPROVE_PATH_TEMPLATE.format(request_id=rid),
                    json=device.approve_body(rid,code,int(time.time())))
                assert approved.status_code==200
                output({"approved":True})
        finally:
            server.should_exit=True
            thread.join(3)
if __name__=="__main__":
    main()
