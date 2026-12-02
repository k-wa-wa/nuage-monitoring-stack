import logging
import os
import re
import threading
from collections import deque
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, HTTPServer

from slack_bolt import App
from slack_bolt.adapter.socket_mode import SocketModeHandler
from slack_bolt.authorization import AuthorizeResult

from llm import ChatModel
from slack_client import ReloadingWebClient, token_loader


logger = logging.getLogger("chat-bot")
# 以前は回答の前に投稿していた待機メッセージ。残っている古い投稿を履歴から除くために持つ。
THINKING = "考え中..."
# 考え中の印として質問に付けるリアクション。通知を鳴らさないよう、回答までは投稿しない。
REACTION = "eyes"
FAILURE = "回答を作成できませんでした。もう一度お試しください。"


class ChatBot:
    def __init__(self, client, identity, model, context_limit):
        if not 1 <= context_limit <= 1000:
            raise ValueError("CHAT_CONTEXT_MESSAGES には 1〜1000 を指定する")
        self.limit = context_limit
        self.client = client
        self.uid = identity["user_id"]
        self.bid = identity["bot_id"]
        self.mention = re.compile(rf"<@{re.escape(self.uid)}(?:\|[^>]*)?>\s*")
        self.model = model

    def thread_messages(self, channel, thread):
        cursor = None
        while True:
            page = self.client.conversations_replies(channel=channel, ts=thread, limit=1000, cursor=cursor)
            yield from page["messages"]
            cursor = page.get("response_metadata", {}).get("next_cursor")
            if not cursor:
                return

    def own(self, row):
        return row.get("bot_id") == self.bid or row.get("user") == self.uid

    def reacted(self, row):
        # 回答を投稿するまでは、質問に付けた考え中のリアクションだけがスレッドに参加した印になる。
        return any(r.get("name") == REACTION and self.uid in r.get("users", ()) for r in row.get("reactions", ()))

    def history(self, event):
        channel = event["channel"]
        before = event["ts"]
        prior = deque(maxlen=self.limit - 1)
        if event.get("thread_ts"):
            rows = self.thread_messages(channel, event["thread_ts"])
        elif event.get("channel_type") == "im":
            page = self.client.conversations_history(channel=channel, latest=before, limit=self.limit)
            rows = reversed(page["messages"])
        else:
            rows = ()

        for row in rows:
            if Decimal(row["ts"]) >= Decimal(before):
                break
            text = row.get("text") or ""
            if self.own(row):
                if text and text not in (THINKING, FAILURE):
                    prior.append({"role": "assistant", "content": text})
            elif row.get("bot_id"):
                # アラート等の他 bot の投稿は、質問の対象として発言者を添えて渡す。
                if text:
                    name = row.get("username") or row["bot_id"]
                    prior.append({"role": "user", "content": f"[{name} の投稿]\n{text}"})
            elif row.get("user") and not row.get("subtype"):
                text = self.mention.sub("", text).strip()
                if text:
                    prior.append({"role": "user", "content": text})

        question = self.mention.sub("", event.get("text", "")).strip()
        return [*prior, {"role": "user", "content": question or "(空のメッセージ)"}]

    def handle(self, event):
        if event.get("bot_id") or event.get("subtype") or event.get("user") == self.uid:
            return
        dm = event.get("channel_type") == "im"
        thread = event.get("thread_ts")
        channel = event["channel"]
        if event["type"] == "message" and not dm:
            # メンション付きは app_mention で受ける。backend はチャンネルの全投稿を全 bot へ配るため、
            # メンションなしの返信には自分が既に発言したスレッドでだけ答える。
            if not thread or self.mention.search(event.get("text", "")):
                return
            try:
                joined = any(self.own(row) or self.reacted(row) for row in self.thread_messages(channel, thread))
            except Exception:
                logger.exception("スレッドを取得できなかった channel=%s thread=%s", channel, thread)
                raise
            if not joined:
                return
        if not dm and not thread:
            thread = event["ts"]

        question = event["ts"]
        self.react("reactions_add", channel, question)
        # 推論待ちの間に前の回答が確定するため、履歴はロックを取ってから作る。
        # 次の質問の履歴に今の回答が入るよう、投稿までロックの中で行う。
        with self.model.lock:
            try:
                answer = self.model.answer(self.history(event))
            except Exception:
                logger.exception("回答を作成できなかった channel=%s ts=%s", channel, question)
                answer = FAILURE
            try:
                self.client.chat_postMessage(channel=channel, thread_ts=thread, text=answer)
            except Exception:
                logger.exception("投稿できなかった channel=%s ts=%s", channel, question)
                if answer == FAILURE:
                    raise
                self.client.chat_postMessage(channel=channel, thread_ts=thread, text=FAILURE)
        self.react("reactions_remove", channel, question)

    def react(self, method, channel, ts):
        # 考え中の印が付け外しできなくても回答は止めない。
        try:
            getattr(self.client, method)(channel=channel, timestamp=ts, name=REACTION)
        except Exception:
            logger.exception("リアクションを変更できなかった method=%s channel=%s ts=%s", method, channel, ts)


def create_handler(client, model, context_limit):
    identity = client.auth_test()
    bot = ChatBot(client, identity, model, context_limit)

    def authorize(enterprise_id, team_id):
        return AuthorizeResult(enterprise_id=enterprise_id, team_id=team_id,
                               bot_user_id=bot.uid, bot_id=bot.bid, bot_token=client.bot_token())

    app = App(client=client, authorize=authorize, token_verification_enabled=False)

    @app.event("app_mention")
    @app.event("message")
    def respond(event):
        bot.handle(event)

    return SocketModeHandler(app, app_token=client.app_token(), web_client=client)


def main():
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
    client = ReloadingWebClient(os.environ["SLACK_API_BASE_URL"],
                                token_loader("SLACK_BOT_TOKEN"), token_loader("SLACK_APP_TOKEN"))
    handler = create_handler(client, ChatModel(), int(os.getenv("CHAT_CONTEXT_MESSAGES", "20")))

    class HealthHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200 if self.path == "/health" else 404)
            self.end_headers()

        def log_message(self, format, *args):
            pass

    with HTTPServer(("0.0.0.0", int(os.getenv("HEALTH_PORT", "8080"))), HealthHandler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        handler.start()


if __name__ == "__main__":
    main()
