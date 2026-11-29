import http.cookiejar
import json
import os
import socket
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

from slack_sdk.errors import SlackApiError

import bot as echo_bot


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


_JWT_TOOL_GO = r'''package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"time"
)

func b64url(b []byte) string {
	return base64.RawURLEncoding.EncodeToString(b)
}

func signES256(priv *ecdsa.PrivateKey, kid, sub, aud string, exp time.Time) (string, error) {
	hdr, _ := json.Marshal(map[string]string{
		"alg": "ES256",
		"typ": "JWT",
		"kid": kid,
	})
	claims, _ := json.Marshal(map[string]interface{}{
		"sub": sub,
		"aud": []string{aud},
		"exp": exp.Unix(),
		"iat": time.Now().Unix(),
	})
	signingInput := b64url(hdr) + "." + b64url(claims)
	sum := sha256.Sum256([]byte(signingInput))
	r, s, err := ecdsa.Sign(rand.Reader, priv, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return signingInput + "." + b64url(sig), nil
}

func main() {
	aud := os.Args[1]
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		panic(err)
	}
	xb := make([]byte, 32)
	yb := make([]byte, 32)
	priv.PublicKey.X.FillBytes(xb)
	priv.PublicKey.Y.FillBytes(yb)
	jwks := map[string]interface{}{
		"keys": []map[string]interface{}{
			{
				"kty": "EC",
				"kid": "e2e-key-1",
				"use": "sig",
				"alg": "ES256",
				"crv": "P-256",
				"x":   b64url(xb),
				"y":   b64url(yb),
			},
		},
	}
	exp := time.Now().Add(10 * time.Minute)
	echoJWT1, err := signES256(priv, "e2e-key-1", "spiffe://nuage/ns/preview-test/sa/echo-bot", aud, exp)
	if err != nil {
		panic(err)
	}
	echoJWT2, err := signES256(priv, "e2e-key-1", "spiffe://nuage/ns/preview-test/sa/echo-bot", aud, exp.Add(time.Minute))
	if err != nil {
		panic(err)
	}
	atelierJWT, err := signES256(priv, "e2e-key-1", "spiffe://nuage/host/atelier/bot", aud, exp)
	if err != nil {
		panic(err)
	}
	_ = big.NewInt(0)
	out, _ := json.Marshal(map[string]interface{}{
		"jwks":        jwks,
		"echo_jwt_1":  echoJWT1,
		"echo_jwt_2":  echoJWT2,
		"atelier_jwt": atelierJWT,
	})
	fmt.Println(string(out))
}
'''


_DB_TOOL_GO = r'''package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"

	_ "github.com/jackc/pgx/v5/stdlib"
)

func main() {
	action := os.Args[1]
	baseDSN := os.Args[2]
	u, err := url.Parse(baseDSN)
	if err != nil {
		panic(err)
	}
	conn, err := sql.Open("pgx", baseDSN)
	if err != nil {
		panic(err)
	}
	defer conn.Close()

	switch action {
	case "create":
		buf := make([]byte, 8)
		if _, err := rand.Read(buf); err != nil {
			panic(err)
		}
		dbName := "e2e_" + hex.EncodeToString(buf)
		if _, err := conn.Exec(fmt.Sprintf(`CREATE DATABASE %s`, dbName)); err != nil {
			panic(err)
		}
		testURL := *u
		testURL.Path = "/" + dbName
		out, _ := json.Marshal(map[string]string{
			"db_name": dbName,
			"dsn":     testURL.String(),
		})
		fmt.Println(string(out))
	case "drop":
		dbName := os.Args[3]
		if _, err := conn.Exec(fmt.Sprintf(`DROP DATABASE IF EXISTS %s WITH (FORCE)`, dbName)); err != nil {
			panic(err)
		}
	default:
		panic("unknown action: " + action)
	}
}
'''


def _create_e2e_postgres_db(tmpdir: str, backend_dir: str, base_dsn: str) -> tuple[str, str, str]:
    src_path = os.path.join(tmpdir, "dbtool.go")
    with open(src_path, "w", encoding="utf-8") as f:
        f.write(_DB_TOOL_GO)
    res = subprocess.run(
        ["go", "run", src_path, "create", base_dsn],
        cwd=backend_dir,
        check=True,
        capture_output=True,
        text=True,
    )
    data = json.loads(res.stdout)
    return src_path, data["db_name"], data["dsn"]


def _generate_test_spiffe_material(tmpdir: str, audience: str) -> dict:
    src_path = os.path.join(tmpdir, "jwttool.go")
    with open(src_path, "w", encoding="utf-8") as f:
        f.write(_JWT_TOOL_GO)
    res = subprocess.run(
        ["go", "run", src_path, audience],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(res.stdout)


class BoltGoBackendE2ETest(unittest.TestCase):
    def test_bolt_socket_mode_and_web_api_against_go_backend(self):
        here = os.path.dirname(os.path.abspath(__file__))
        backend_dir = os.path.abspath(os.path.join(here, "..", "backend"))
        port = _free_port()
        base_url = f"http://127.0.0.1:{port}"
        audience = "monitoring-pwa.preview-test"

        passphrase = "nuage-preview"
        users_json = json.dumps(
            [
                {
                    "id": "U01PREVIEW",
                    "name": "preview",
                    "display_name": "Preview User",
                    "passphrase_hash": "$2a$10$RepBxy1AUCcxSMy1ji9PxueGMS.2UR5E8L.HtDpEzL9EvVGFl8Omu",
                }
            ]
        )
        slack_apps_yaml = """apps:
  - id: A02ECHOBOT
    name: echo-bot
    auth:
      spiffe_id: spiffe://nuage/ns/preview-test/sa/echo-bot
    bot_user:
      user_id: U02ECHOBOT
      bot_id: B02ECHOBOT
      display_name: echo-bot
  - id: A01NUAGE
    name: nuage-bot
    auth:
      spiffe_id: spiffe://nuage/host/atelier/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: nuage-bot
"""

        with tempfile.TemporaryDirectory() as tmpdir:
            base_postgres_dsn = os.environ.get("TEST_POSTGRES_DSN", "").strip()
            if not base_postgres_dsn:
                self.fail("TEST_POSTGRES_DSN is required for echo-bot E2E test")
            db_tool_path, e2e_db_name, e2e_postgres_dsn = _create_e2e_postgres_db(
                tmpdir, backend_dir, base_postgres_dsn
            )

            material = _generate_test_spiffe_material(tmpdir, audience)
            jwks_bytes = json.dumps(material["jwks"]).encode("utf-8")

            class _JWKSHandler(BaseHTTPRequestHandler):
                def do_GET(self):
                    if self.path == "/keys":
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.end_headers()
                        self.wfile.write(jwks_bytes)
                    else:
                        self.send_response(404)
                        self.end_headers()

                def log_message(self, format, *args):
                    return

            jwks_srv = HTTPServer(("127.0.0.1", 0), _JWKSHandler)
            threading.Thread(target=jwks_srv.serve_forever, daemon=True).start()

            # apps.connections.open や Web API 呼び出しの Authorization ヘッダを記録し、
            # バックエンドへ転送する軽量スパイプロキシ
            recorded_slack_calls = []

            class _SpyProxyHandler(BaseHTTPRequestHandler):
                def do_POST(self):
                    length = int(self.headers.get("Content-Length", "0"))
                    body = self.rfile.read(length) if length > 0 else b""
                    authz = self.headers.get("Authorization", "")
                    recorded_slack_calls.append((self.path, authz))
                    req = urllib.request.Request(
                        f"{base_url}{self.path}",
                        data=body,
                        headers={
                            "Content-Type": self.headers.get("Content-Type", "application/json"),
                            "Authorization": authz,
                        },
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        resp_body = resp.read()
                        self.send_response(resp.status)
                        self.send_header("Content-Type", "application/json")
                        self.end_headers()
                        self.wfile.write(resp_body)

                def log_message(self, format, *args):
                    return

            proxy_srv = HTTPServer(("127.0.0.1", 0), _SpyProxyHandler)
            threading.Thread(target=proxy_srv.serve_forever, daemon=True).start()
            slack_api_base = f"http://127.0.0.1:{proxy_srv.server_port}/slack/api/"

            token_file = os.path.join(tmpdir, "monitoring-pwa.jwt")
            with open(token_file, "w", encoding="utf-8") as f:
                f.write(material["echo_jwt_1"])

            server_bin = os.path.join(tmpdir, "server")
            subprocess.run(
                ["go", "build", "-o", server_bin, "./cmd/server"],
                cwd=backend_dir,
                check=True,
            )

            slack_apps_file = os.path.join(tmpdir, "slack-apps.yaml")
            with open(slack_apps_file, "w", encoding="utf-8") as f:
                f.write(slack_apps_yaml)

            env = os.environ.copy()
            env.update(
                {
                    "PORT": str(port),
                    "POSTGRES_DSN": e2e_postgres_dsn,
                    "VAPID_PUBLIC_KEY": "test-vapid-public-key",
                    "VAPID_PRIVATE_KEY": "test-vapid-private-key",
                    "VAPID_SUBJECT": "mailto:test@example.com",
                    "COOKIE_SIGNING_KEY": "e2e-test-cookie-signing-key-32bytes!",
                    "USERS_JSON": users_json,
                    "SPIFFE_JWKS_URL": f"http://127.0.0.1:{jwks_srv.server_port}/keys",
                    "SPIFFE_JWT_AUDIENCE": audience,
                    "SLACK_APPS_CONFIG_PATH": slack_apps_file,
                }
            )

            subprocess.run(
                [server_bin, "migrate", "up"],
                env={"POSTGRES_DSN": env["POSTGRES_DSN"], "PATH": env.get("PATH", "")},
                check=True,
            )

            srv = subprocess.Popen(
                [server_bin], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE
            )
            sm_handler = None
            try:
                for _ in range(50):
                    try:
                        with urllib.request.urlopen(f"{base_url}/health", timeout=1) as r:
                            if r.status == 200:
                                break
                    except Exception:
                        time.sleep(0.1)
                else:
                    self.fail("Go backend server did not become healthy in time")

                bot_loader = echo_bot.make_token_loader(token_file, "", "bot")
                app_loader = echo_bot.make_token_loader(token_file, "", "app")
                client = echo_bot.TokenFileWebClient(
                    bot_token_loader=bot_loader,
                    base_url=slack_api_base,
                )
                auth = client.auth_test()
                self.assertTrue(auth["ok"])
                self.assertEqual(auth["user_id"], "U02ECHOBOT")
                self.assertEqual(auth["bot_id"], "B02ECHOBOT")

                app = echo_bot.create_app(
                    api_base_url=slack_api_base,
                    client=client,
                    bot_user_id=auth["user_id"],
                    bot_id=auth["bot_id"],
                    bot_token_loader=bot_loader,
                )
                sm_handler = echo_bot.TokenFileSocketModeHandler(app, app_token_loader=app_loader)
                sm_handler.connect()

                cj = http.cookiejar.CookieJar()
                opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

                def api_req(path, data=None):
                    body = json.dumps(data).encode() if data is not None else None
                    headers = {"Content-Type": "application/json"} if data is not None else {}
                    req = urllib.request.Request(f"{base_url}{path}", data=body, headers=headers)
                    with opener.open(req, timeout=5) as resp:
                        return json.loads(resp.read().decode())

                login_res = api_req("/api/auth/login", {"passphrase": passphrase})
                self.assertEqual(login_res["user"]["id"], "U01PREVIEW")

                boot = None
                echo_bot_info = None
                for _ in range(30):
                    boot = api_req("/api/bootstrap")
                    echo_bot_info = next(
                        (b for b in boot["bots"] if b["user_id"] == "U02ECHOBOT"), None
                    )
                    if echo_bot_info and echo_bot_info["online"]:
                        break
                    time.sleep(0.1)
                self.assertIsNotNone(echo_bot_info)
                self.assertTrue(echo_bot_info["online"])
                nuage_bot_info = next(
                    (b for b in boot["bots"] if b["user_id"] == "U01BOT"), None
                )
                self.assertIsNotNone(nuage_bot_info)
                self.assertFalse(nuage_bot_info["online"])

                # トークンファイルを更新し、WebSocket を切断して SDK 自動再接続を起こす
                with open(token_file, "w", encoding="utf-8") as f:
                    f.write(material["echo_jwt_2"])

                open_calls_before = [
                    authz for path, authz in recorded_slack_calls if path == "/slack/api/apps.connections.open"
                ]
                self.assertGreaterEqual(len(open_calls_before), 1)
                self.assertEqual(open_calls_before[0], f"Bearer {material['echo_jwt_1']}")

                sm_handler.client.current_session.close()

                # 再接続で echo_jwt_2 を使った apps.connections.open が成功し、再びイベントを受信できること
                reconnected = False
                deadline = time.time() + 5
                while time.time() < deadline:
                    open_calls = [
                        authz for path, authz in recorded_slack_calls if path == "/slack/api/apps.connections.open"
                    ]
                    if len(open_calls) > len(open_calls_before) and sm_handler.client.is_connected():
                        reconnected = True
                        break
                    time.sleep(0.1)
                self.assertTrue(reconnected, "Socket Mode did not auto-reconnect with updated JWT")

                open_calls_after = [
                    authz for path, authz in recorded_slack_calls if path == "/slack/api/apps.connections.open"
                ]
                self.assertEqual(open_calls_after[-1], f"Bearer {material['echo_jwt_2']}")

                # 1. DM オウム返し (再接続後に新しい JWT で受信・返信できること)
                echo_dm_id = "D01PREVIEW-U02ECHOBOT"
                dm_post = api_req(f"/api/channels/{echo_dm_id}/messages", {"text": "DMテスト"})
                self.assertTrue(dm_post["delivered_to_bot"])

                # 2. チャンネルメンション オウム返し
                ch_post = api_req(
                    "/api/channels/C05GENERAL/messages", {"text": "@echo-bot メンションテスト"}
                )
                self.assertTrue(ch_post["delivered_to_bot"])
                parent_ts = ch_post["message"]["ts"]

                # 3. スレッド返信 オウム返し
                th_post = api_req(
                    "/api/channels/C05GENERAL/messages",
                    {"text": "スレッドテスト", "thread_ts": parent_ts},
                )
                self.assertTrue(th_post["delivered_to_bot"])

                deadline = time.time() + 5
                while time.time() < deadline:
                    dm_msgs = api_req(f"/api/channels/{echo_dm_id}/messages")["messages"]
                    ch_msgs = api_req("/api/channels/C05GENERAL/messages")["messages"]
                    th_res = api_req(f"/api/channels/C05GENERAL/threads/{parent_ts}")
                    if len(dm_msgs) >= 2 and len(ch_msgs) >= 2 and len(th_res["replies"]) >= 2:
                        break
                    time.sleep(0.1)

                dm_msgs = api_req(f"/api/channels/{echo_dm_id}/messages")["messages"]
                self.assertEqual([m["text"] for m in dm_msgs], ["DMテスト", "DMテスト"])
                self.assertEqual(dm_msgs[1]["bot_id"], "B02ECHOBOT")

                ch_msgs = api_req("/api/channels/C05GENERAL/messages")["messages"]
                self.assertEqual(ch_msgs[1]["text"], "メンションテスト")

                th_res = api_req(f"/api/channels/C05GENERAL/threads/{parent_ts}")
                self.assertEqual(
                    [r["text"] for r in th_res["replies"]],
                    ["スレッドテスト", "スレッドテスト"],
                )

                # 再接続後の chat.postMessage も echo_jwt_2 で送られていること
                post_calls = [
                    authz for path, authz in recorded_slack_calls if path == "/slack/api/chat.postMessage"
                ]
                self.assertGreaterEqual(len(post_calls), 3)
                self.assertTrue(all(a == f"Bearer {material['echo_jwt_2']}" for a in post_calls))

                # 4. Slack Web API 各種検証と別 bot による chat.update / DM 投稿拒否
                convs = client.conversations_list(types="public_channel,im")
                conv_ids = {c["id"] for c in convs["channels"]}
                self.assertIn(echo_dm_id, conv_ids)
                self.assertNotIn("D01PREVIEW-U01BOT", conv_ids)

                upd = client.chat_update(
                    channel=echo_dm_id, ts=dm_msgs[1]["ts"], text="更新済みDM"
                )
                self.assertEqual(upd["text"], "更新済みDM")

                atelier_client = echo_bot.TokenFileWebClient(
                    bot_token_loader=lambda: material["atelier_jwt"],
                    base_url=slack_api_base,
                )
                with self.assertRaises(SlackApiError) as cm:
                    atelier_client.chat_update(
                        channel=echo_dm_id, ts=dm_msgs[1]["ts"], text="横取り"
                    )
                self.assertEqual(cm.exception.response["error"], "channel_not_found")

                with self.assertRaises(SlackApiError) as cm_dm:
                    atelier_client.chat_postMessage(channel=echo_dm_id, text="他botのDMへの投稿")
                self.assertEqual(cm_dm.exception.response["error"], "channel_not_found")

                uinfo = client.users_info(user="U01PREVIEW")
                self.assertEqual(uinfo["user"]["profile"]["display_name"], "Preview User")
            finally:
                if sm_handler is not None:
                    sm_handler.close()
                srv.terminate()
                srv.wait(timeout=5)
                if srv.stdout:
                    srv.stdout.close()
                if srv.stderr:
                    srv.stderr.close()
                proxy_srv.shutdown()
                proxy_srv.server_close()
                jwks_srv.shutdown()
                jwks_srv.server_close()
                subprocess.run(
                    ["go", "run", db_tool_path, "drop", base_postgres_dsn, e2e_db_name],
                    cwd=backend_dir,
                    check=False,
                )


if __name__ == "__main__":
    unittest.main()
