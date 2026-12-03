import http.cookiejar
import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from bot import REACTION

PWA = Path(__file__).resolve().parents[1]
sys.path.append(str(PWA / "e2e"))
from bolt_fixture import PASSPHRASE, create_e2e_postgres_db, free_port, generate_test_spiffe_material, start_backend


class ChatBotE2E(unittest.TestCase):
    def wait_for(self, fetch, predicate):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                value = fetch()
            except (ConnectionError, urllib.error.URLError):
                pass
            else:
                if predicate(value):
                    return value
            time.sleep(0.05)
        self.fail("期待した状態になる前にタイムアウトした")

    def stop_process(self, proc):
        proc.terminate()
        proc.wait(timeout=5)
        for stream in (proc.stdout, proc.stderr):
            if stream:
                stream.close()

    def test_mention_reaction_answer_and_thread_context(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        base_dsn = os.environ["TEST_POSTGRES_DSN"]
        db_tool, name, dsn = create_e2e_postgres_db(tmp, PWA / "backend", base_dsn)
        self.addCleanup(subprocess.run, ["go", "run", db_tool, "drop", base_dsn, name],
                        cwd=PWA / "backend", check=True)
        audience = "monitoring-pwa"
        keys = generate_test_spiffe_material(tmp, audience, "spiffe://nuage/ns/nuage-monitoring-stack/sa/chat-bot")
        requests = queue.Queue()
        answers = queue.Queue()

        class MockApi(BaseHTTPRequestHandler):
            def send_json(self, data):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(data).encode())

            def do_GET(self):
                if self.path != "/keys":
                    self.send_error(404)
                    return
                self.send_json(keys["jwks"])

            def do_POST(self):
                if self.path != "/v1/chat/completions":
                    self.send_error(404)
                    return
                body = self.rfile.read(int(self.headers["Content-Length"]))
                requests.put(json.loads(body))
                self.send_json({"choices": [{"message": {"role": "assistant", "content": answers.get(timeout=10)}}]})

        mock = ThreadingHTTPServer(("127.0.0.1", 0), MockApi)
        self.addCleanup(mock.server_close)
        self.addCleanup(mock.shutdown)
        threading.Thread(target=mock.serve_forever, daemon=True).start()
        mock_url = f"http://127.0.0.1:{mock.server_port}"
        port = free_port()
        backend = start_backend(tmp, PWA / "backend", port, dsn, mock_url + "/keys", audience,
                                str(PWA.parent / "k8s/overlays/prod/slack-apps.yaml"))
        self.addCleanup(self.stop_process, backend)
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

        def api(path, data=None):
            req = urllib.request.Request(f"http://127.0.0.1:{port}" + path,
                                         data=json.dumps(data).encode() if data is not None else None,
                                         headers={"Content-Type": "application/json"})
            with opener.open(req, timeout=3) as response:
                return json.load(response)

        self.wait_for(lambda: api("/api/auth/login", {"passphrase": PASSPHRASE}), lambda r: r.get("user"))
        token_file = tmp / "bot.jwt"
        token_file.write_text(keys["bot_jwt_1"])
        health_port = free_port()
        env = {**os.environ, "SLACK_API_BASE_URL": f"http://127.0.0.1:{port}/slack/api/",
               "LLM_BASE_URL": mock_url + "/v1", "LLM_MODEL": "auto", "HEALTH_PORT": str(health_port),
               "SLACK_BOT_TOKEN_FILE": str(token_file), "SLACK_APP_TOKEN_FILE": str(token_file)}
        bot = subprocess.Popen([sys.executable, str(Path(__file__).with_name("bot.py"))], env=env)
        self.addCleanup(self.stop_process, bot)
        self.wait_for(lambda: api("/api/bootstrap"), lambda r: any(
            b["user_id"] == "U03CHATBOT" and b["online"] for b in r["bots"]))
        with urllib.request.urlopen(f"http://127.0.0.1:{health_port}/health", timeout=2) as response:
            self.assertEqual(response.status, 200)

        channel = "/api/channels/C05GENERAL"
        first = api(channel + "/messages", {"text": "@chat-bot 最初の質問"})
        parent = first["message"]["ts"]
        thread = channel + "/threads/" + parent

        def replies():
            return api(thread)["replies"]

        def reactions(ts):
            rows = api(channel + "/messages")["messages"] + replies()
            return next(row for row in rows if row["ts"] == ts).get("reactions")

        request = requests.get(timeout=10)
        self.assertEqual(request["model"], "auto")
        self.assertNotIn("tools", request)
        self.assertEqual(request["messages"][0]["role"], "system")
        self.assertEqual(request["messages"][1:], [{"role": "user", "content": "最初の質問"}])
        # 推論中は質問に 👀 を付けるだけで、何も投稿しない。
        self.assertEqual(reactions(parent), [{"name": REACTION, "users": ["U03CHATBOT"], "count": 1}])
        self.assertEqual(replies(), [])
        token_file.write_text(keys["bot_jwt_2"])
        answers.put("<think>内部の推論</think>最初の回答")
        answered, = self.wait_for(replies, lambda rows: rows and rows[-1]["text"] == "最初の回答")
        self.assertEqual(answered["bot_id"], "B03CHATBOT")
        self.wait_for(lambda: reactions(parent), lambda r: r is None)

        second = api(channel + "/messages", {"text": "@chat-bot 次の質問", "thread_ts": parent})["message"]["ts"]
        request = requests.get(timeout=10)
        self.assertEqual(reactions(second), [{"name": REACTION, "users": ["U03CHATBOT"], "count": 1}])
        self.assertEqual(request["messages"][1:], [
            {"role": "user", "content": "最初の質問"},
            {"role": "assistant", "content": "最初の回答"},
            {"role": "user", "content": "次の質問"},
        ])
        answers.put("次の回答")
        self.wait_for(replies, lambda rows: rows[-1]["text"] == "次の回答")
        self.wait_for(lambda: reactions(second), lambda r: r is None)

        # 参加済みのスレッドではメンションなしの返信にも答える。
        api(channel + "/messages", {"text": "メンションなしの続き", "thread_ts": parent})
        request = requests.get(timeout=10)
        self.assertEqual(request["messages"][-3:], [
            {"role": "user", "content": "次の質問"},
            {"role": "assistant", "content": "次の回答"},
            {"role": "user", "content": "メンションなしの続き"},
        ])
        answers.put("続きの回答")
        result = self.wait_for(replies, lambda rows: rows[-1]["text"] == "続きの回答")
        self.assertEqual(len(result), 5)

        # 参加していないスレッドでは、メンションなしの返信に答えない。
        other = api(channel + "/messages", {"text": "人間同士の話"})["message"]["ts"]
        api(channel + "/messages", {"text": "人間同士の返信", "thread_ts": other})
        with self.assertRaises(queue.Empty):
            requests.get(timeout=1)
        self.assertEqual([r["text"] for r in api(channel + "/threads/" + other)["replies"]], ["人間同士の返信"])
