import os
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

from bot import ChatBot, FAILURE, THINKING
from llm import ChatModel, MAX_TOOL_ROUNDS
from slack_client import ReloadingWebClient, token_loader
from tools import ToolRegistry


class BotTest(unittest.TestCase):
    def setUp(self):
        self.client = Mock()
        self.client.chat_postMessage.return_value = {"ts": "22.000001"}
        self.model = MagicMock()
        self.model.lock = threading.RLock()
        self.bot = ChatBot(self.client, {"user_id": "UBOT", "bot_id": "BBOT"}, self.model, 3)
        self.event = {"type": "message", "ts": "20.000001", "user": "U1", "channel": "C1",
                      "channel_type": "channel", "text": "<@UBOT|助手> 質問 <@U2>"}

    def test_channel_thread_uses_recent_eligible_messages_across_pages(self):
        self.client.conversations_replies.side_effect = [
            {"messages": [
                {"ts": "1.0", "user": "U1", "text": "古い発言"},
                {"ts": "2.0", "user": "U1", "text": "<@UBOT> 親"},
            ], "response_metadata": {"next_cursor": "next"}},
            {"messages": [
                {"ts": "3.0", "bot_id": "BBOT", "subtype": "bot_message", "text": "回答"},
                {"ts": "4.0", "user": "U2", "text": "通知", "subtype": "channel_join"},
                {"ts": "5.0", "user": "UBOT", "text": THINKING},
                self.event,
                {"ts": "21.0", "user": "U2", "text": "後の質問"},
            ]},
        ]
        self.assertEqual(self.bot.history({**self.event, "thread_ts": "1.0"}), [
            {"role": "user", "content": "親"}, {"role": "assistant", "content": "回答"},
            {"role": "user", "content": "質問 <@U2>"},
        ])
        self.assertEqual(self.client.conversations_replies.call_args.kwargs["cursor"], "next")

    def test_other_bot_posts_are_context_with_speaker(self):
        self.client.conversations_replies.return_value = {"messages": [
            {"ts": "1.0", "bot_id": "B01BOT", "subtype": "bot_message", "username": "nuage-bot",
             "text": "CPU 使用率が高い"},
            {"ts": "2.0", "bot_id": "BNONAME", "subtype": "bot_message", "text": "名前なし"},
            {"ts": "3.0", "bot_id": "BEMPTY", "subtype": "bot_message", "text": ""},
        ]}
        self.assertEqual(self.bot.history({**self.event, "text": "<@UBOT> これは何？", "thread_ts": "1.0"}), [
            {"role": "user", "content": "[nuage-bot の投稿]\nCPU 使用率が高い"},
            {"role": "user", "content": "[BNONAME の投稿]\n名前なし"},
            {"role": "user", "content": "これは何？"},
        ])

    def test_history_is_built_after_waiting_for_model_lock(self):
        events = []

        class RecordingLock:
            def __enter__(self):
                events.append("lock")

            def __exit__(self, *exc):
                events.append("unlock")

        self.model.lock = RecordingLock()
        self.client.conversations_history.side_effect = lambda **_: events.append("history") or {"messages": []}
        self.model.answer.side_effect = lambda _: events.append("answer") or "回答"
        self.client.chat_postMessage.side_effect = lambda **_: events.append("placeholder") or {"ts": "22.0"}
        self.bot.handle({**self.event, "channel_type": "im"})
        self.assertEqual(events, ["placeholder", "lock", "history", "answer", "unlock"])

    def test_dm_chronological_context_and_reply_location(self):
        self.client.conversations_history.return_value = {"messages": [
            {"ts": "19.0", "user": "UBOT", "text": "直前の回答"},
            {"ts": "18.0", "user": "U1", "text": "直前の質問"},
        ]}
        self.model.answer.return_value = "新しい回答"
        self.bot.handle({**self.event, "channel_type": "im", "channel": "D1"})
        self.client.conversations_history.assert_called_once_with(channel="D1", latest="20.000001", limit=3)
        self.model.answer.assert_called_once_with([
            {"role": "user", "content": "直前の質問"}, {"role": "assistant", "content": "直前の回答"},
            {"role": "user", "content": "質問 <@U2>"},
        ])
        self.client.chat_postMessage.assert_called_once_with(channel="D1", thread_ts=None, text=THINKING)
        self.client.chat_update.assert_called_once_with(channel="D1", ts="22.000001", text="新しい回答")

    def test_ignore_channel_root_duplicate_mentions_bots_and_subtypes(self):
        for changes in [{}, {"thread_ts": "1.0"}, {"type": "app_mention", "bot_id": "BOTHER"},
                        {"channel_type": "im", "user": "UBOT"}, {"type": "app_mention", "subtype": "edited"}]:
            self.bot.handle({**self.event, **changes})
        self.client.chat_postMessage.assert_not_called()

    def test_unmentioned_thread_message_replies_only_in_joined_thread(self):
        self.client.conversations_replies.return_value = {"messages": [
            {"ts": "1.0", "user": "U1", "text": "人間同士の話"},
            {"ts": "2.0", "bot_id": "BOTHER", "text": "別 bot の通知"},
        ]}
        self.bot.handle({**self.event, "text": "続き", "thread_ts": "1.0"})
        self.client.chat_postMessage.assert_not_called()
        self.model.answer.assert_not_called()

        self.client.conversations_replies.return_value = {"messages": [
            {"ts": "1.0", "user": "U1", "text": "<@UBOT> 最初"},
            {"ts": "2.0", "bot_id": "BBOT", "user": "UBOT", "text": "回答"},
        ]}
        self.bot.handle({**self.event, "text": "続き", "thread_ts": "1.0"})
        self.client.conversations_replies.assert_called_with(channel="C1", ts="1.0", limit=1000, cursor=None)
        self.client.chat_postMessage.assert_called_once_with(channel="C1", thread_ts="1.0", text=THINKING)
        self.model.answer.assert_called_once_with([
            {"role": "user", "content": "最初"}, {"role": "assistant", "content": "回答"},
            {"role": "user", "content": "続き"},
        ])

    def test_failures_update_placeholder_and_log(self):
        for method in ("history", "answer", "update"):
            with self.subTest(method=method):
                self.client.reset_mock(side_effect=True)
                self.model.reset_mock(side_effect=True)
                self.client.conversations_history.return_value = {"messages": []}
                if method == "history":
                    self.client.conversations_history.side_effect = RuntimeError()
                elif method == "answer":
                    self.model.answer.side_effect = RuntimeError()
                else:
                    self.client.chat_update.side_effect = [RuntimeError(), None]
                with self.assertLogs("chat-bot", level="ERROR"):
                    self.bot.handle({**self.event, "channel_type": "im"})
                self.client.chat_update.assert_called_with(channel="C1", ts="22.000001", text=FAILURE)


class ModelTest(unittest.TestCase):
    def test_strip_multiple_think_blocks_and_reject_empty_answers(self):
        model = ChatModel()
        model.complete = Mock()
        for content, answer in [
            ("<think>思考\n過程</think>本文<think>考え</think>。", "本文。"),
            (" 本文のみ ", "本文のみ"),
        ]:
            model.complete.return_value = {"content": content}
            self.assertEqual(model.answer([]), answer)
        for content in ("<think>思考だけ</think>", "<think>未完了", None):
            model.complete.return_value = {"content": content}
            with self.assertRaises(ValueError):
                model.answer([])

    def test_serializes_concurrent_model_requests(self):
        model = ChatModel()
        first_entered = threading.Event()
        release_first = threading.Event()
        second_started = threading.Event()
        second_entered = threading.Event()

        def complete(messages):
            name = messages[-1]["content"]
            if name == "first":
                first_entered.set()
                self.assertTrue(release_first.wait(3))
            else:
                second_entered.set()
            return {"content": name}

        def answer(name):
            if name == "second":
                second_started.set()
            return model.answer([{"role": "user", "content": name}])

        model.complete = complete
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(answer, "first")
            self.assertTrue(first_entered.wait(3))
            second = pool.submit(answer, "second")
            try:
                self.assertTrue(second_started.wait(3))
                self.assertFalse(second_entered.wait(0.1))
            finally:
                release_first.set()
            self.assertEqual((first.result(), second.result()), ("first", "second"))

    def test_tool_dispatch_round_trip_and_limit(self):
        tools = ToolRegistry()
        schema = {"type": "object", "properties": {"n": {"type": "integer"}}, "required": ["n"]}
        tools.register("double", "数を倍にする", schema, lambda n: 2 * n)
        self.assertEqual(tools.schemas()[0]["function"]["parameters"], schema)
        call = {"id": "call1", "type": "function", "function": {"name": "double", "arguments": '{"n": 3}'}}
        model = ChatModel(tools)
        model.complete = Mock(side_effect=[{"tool_calls": [call]}, {"content": "6"}])
        self.assertEqual(model.answer([]), "6")
        messages = model.complete.call_args.args[0]
        self.assertEqual(messages[-2]["tool_calls"], [call])
        self.assertEqual(messages[-1], {"role": "tool", "tool_call_id": "call1", "content": "6"})
        with self.assertRaises(KeyError):
            ToolRegistry().dispatch(call)
        model.complete = Mock(return_value={"tool_calls": [call]})
        with self.assertRaisesRegex(ValueError, "上限"):
            model.answer([])
        self.assertEqual(model.complete.call_count, MAX_TOOL_ROUNDS + 1)


class TokenTest(unittest.TestCase):
    def test_distinct_tokens_reload_before_each_web_api_and_socket_connection(self):
        with tempfile.TemporaryDirectory() as tmp:
            bot_path, app_path = Path(tmp) / "bot", Path(tmp) / "app"
            with patch.dict(os.environ, {"SLACK_BOT_TOKEN_FILE": str(bot_path), "SLACK_APP_TOKEN_FILE": str(app_path),
                                         "SLACK_BOT_TOKEN": "unused"}):
                web = ReloadingWebClient("http://localhost/slack/api/", token_loader("SLACK_BOT_TOKEN"),
                                         token_loader("SLACK_APP_TOKEN"))
                with patch.object(web, "_sync_send") as send:
                    for version in ("1", "2"):
                        bot_path.write_text("bot" + version)
                        app_path.write_text("app" + version)
                        web.chat_update(channel="C1", ts="1.0", text="回答")
                        self.assertEqual(send.call_args.kwargs["req_args"]["headers"]["Authorization"], "Bearer bot" + version)
                        web.apps_connections_open(app_token="cached")
                        self.assertEqual(send.call_args.kwargs["req_args"]["headers"]["Authorization"], "Bearer app" + version)
                with patch("slack_client.time.sleep"):
                    bot_path.write_text("")
                    with self.assertRaises(ValueError):
                        web.bot_token()

    def test_accepts_token_from_environment(self):
        with patch.dict(os.environ, {"SLACK_BOT_TOKEN": "test-value"}, clear=True):
            self.assertEqual(token_loader("SLACK_BOT_TOKEN")(), "test-value")
