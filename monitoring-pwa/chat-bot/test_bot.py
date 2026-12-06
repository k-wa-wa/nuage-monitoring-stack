import io
import json
import os
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

from bot import ChatBot, FAILURE, REACTION, THINKING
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

    def test_history_and_post_happen_inside_model_lock(self):
        events = []

        class RecordingLock:
            def __enter__(self):
                events.append("lock")

            def __exit__(self, *exc):
                events.append("unlock")

        self.model.lock = RecordingLock()
        self.client.conversations_history.side_effect = lambda **_: events.append("history") or {"messages": []}
        self.model.answer.side_effect = lambda _: events.append("answer") or "回答"
        self.client.reactions_add.side_effect = lambda **_: events.append("react")
        self.client.chat_postMessage.side_effect = lambda **_: events.append("post") or {"ts": "22.0"}
        self.client.reactions_remove.side_effect = lambda **_: events.append("unreact")
        self.bot.handle({**self.event, "channel_type": "im"})
        self.assertEqual(events, ["react", "lock", "history", "answer", "post", "unlock", "unreact"])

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
        self.client.reactions_add.assert_called_once_with(channel="D1", timestamp="20.000001", name=REACTION)
        self.client.chat_postMessage.assert_called_once_with(channel="D1", thread_ts=None, text="新しい回答")
        self.client.reactions_remove.assert_called_once_with(channel="D1", timestamp="20.000001", name=REACTION)
        self.client.chat_update.assert_not_called()

    def test_channel_mention_answers_in_thread_of_question(self):
        self.model.answer.return_value = "回答"
        self.bot.handle({**self.event, "type": "app_mention"})
        self.client.reactions_add.assert_called_once_with(channel="C1", timestamp="20.000001", name=REACTION)
        self.client.chat_postMessage.assert_called_once_with(channel="C1", thread_ts="20.000001", text="回答")
        self.client.reactions_remove.assert_called_once_with(channel="C1", timestamp="20.000001", name=REACTION)

    def test_ignore_channel_root_duplicate_mentions_bots_and_subtypes(self):
        for changes in [{}, {"thread_ts": "1.0"}, {"type": "app_mention", "bot_id": "BOTHER"},
                        {"channel_type": "im", "user": "UBOT"}, {"type": "app_mention", "subtype": "edited"}]:
            self.bot.handle({**self.event, **changes})
        self.client.chat_postMessage.assert_not_called()
        self.client.reactions_add.assert_not_called()

    def test_unmentioned_thread_message_replies_only_in_joined_thread(self):
        self.client.conversations_replies.return_value = {"messages": [
            {"ts": "1.0", "user": "U1", "text": "人間同士の話"},
            {"ts": "2.0", "bot_id": "BOTHER", "text": "別 bot の通知"},
        ]}
        self.bot.handle({**self.event, "text": "続き", "thread_ts": "1.0"})
        self.client.chat_postMessage.assert_not_called()
        self.client.reactions_add.assert_not_called()
        self.model.answer.assert_not_called()

        self.client.conversations_replies.return_value = {"messages": [
            {"ts": "1.0", "user": "U1", "text": "<@UBOT> 最初"},
            {"ts": "2.0", "bot_id": "BBOT", "user": "UBOT", "text": "回答"},
        ]}
        self.model.answer.return_value = "続きの回答"
        self.bot.handle({**self.event, "text": "続き", "thread_ts": "1.0"})
        self.client.conversations_replies.assert_called_with(channel="C1", ts="1.0", limit=1000, cursor=None)
        self.client.chat_postMessage.assert_called_once_with(channel="C1", thread_ts="1.0", text="続きの回答")
        self.model.answer.assert_called_once_with([
            {"role": "user", "content": "最初"}, {"role": "assistant", "content": "回答"},
            {"role": "user", "content": "続き"},
        ])

    def test_unmentioned_thread_message_replies_while_first_answer_is_pending(self):
        # 最初の回答を投稿する前は、質問に付けた自分のリアクションがスレッドに参加した印になる。
        self.client.conversations_replies.return_value = {"messages": [
            {"ts": "1.0", "user": "U1", "text": "<@UBOT> 最初",
             "reactions": [{"name": "eyes", "users": ["U2", "UBOT"], "count": 2}]},
        ]}
        self.model.answer.return_value = "回答"
        self.bot.handle({**self.event, "text": "続き", "thread_ts": "1.0"})
        self.client.chat_postMessage.assert_called_once_with(channel="C1", thread_ts="1.0", text="回答")

        self.client.reset_mock()
        self.client.conversations_replies.return_value = {"messages": [
            {"ts": "1.0", "user": "U1", "text": "<@UBOT> 最初",
             "reactions": [{"name": "eyes", "users": ["U2"], "count": 1},
                           {"name": "white_check_mark", "users": ["UBOT"], "count": 1}]},
        ]}
        self.bot.handle({**self.event, "text": "続き", "thread_ts": "1.0"})
        self.client.chat_postMessage.assert_not_called()

    def test_failures_post_failure_message_and_remove_reaction(self):
        for method in ("history", "answer", "post"):
            with self.subTest(method=method):
                self.client.reset_mock(side_effect=True)
                self.model.reset_mock(side_effect=True)
                self.client.conversations_history.return_value = {"messages": []}
                self.model.answer.return_value = "回答"
                if method == "history":
                    self.client.conversations_history.side_effect = RuntimeError()
                elif method == "answer":
                    self.model.answer.side_effect = RuntimeError()
                else:
                    self.client.chat_postMessage.side_effect = [RuntimeError(), {"ts": "22.0"}]
                with self.assertLogs("chat-bot", level="ERROR"):
                    self.bot.handle({**self.event, "channel_type": "im"})
                self.client.chat_postMessage.assert_called_with(channel="C1", thread_ts=None, text=FAILURE)
                self.client.reactions_remove.assert_called_once_with(channel="C1", timestamp="20.000001", name=REACTION)
                self.client.chat_update.assert_not_called()

    def test_failure_message_post_failure_is_raised(self):
        self.model.answer.side_effect = RuntimeError()
        self.client.chat_postMessage.side_effect = RuntimeError("down")
        with self.assertLogs("chat-bot", level="ERROR"), self.assertRaisesRegex(RuntimeError, "down"):
            self.bot.handle({**self.event, "channel_type": "im"})
        self.client.chat_postMessage.assert_called_once_with(channel="C1", thread_ts=None, text=FAILURE)

    def test_reaction_failures_are_logged_without_stopping_answer(self):
        self.client.reactions_add.side_effect = RuntimeError()
        self.client.reactions_remove.side_effect = RuntimeError()
        self.client.conversations_history.return_value = {"messages": []}
        self.model.answer.return_value = "回答"
        with self.assertLogs("chat-bot", level="ERROR") as logs:
            self.bot.handle({**self.event, "channel_type": "im"})
        self.client.chat_postMessage.assert_called_once_with(channel="C1", thread_ts=None, text="回答")
        self.assertEqual(sum("リアクション" in line for line in logs.output), 2)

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


class LlmAuthTest(unittest.TestCase):
    @staticmethod
    def _mock_completion_response(content="ok"):
        body = json.dumps({"choices": [{"message": {"role": "assistant", "content": content}}]}).encode()
        resp = MagicMock()
        resp.__enter__.return_value = io.BytesIO(body)
        resp.__exit__.return_value = False
        return resp

    def test_reloads_jwt_from_file_on_each_complete_call(self):
        with tempfile.TemporaryDirectory() as tmp:
            jwt_path = Path(tmp) / "litellm.jwt"
            jwt_path.write_text("header1.payload1.sig1\n")
            with patch.dict(os.environ, {"LLM_API_KEY_FILE": str(jwt_path), "LLM_API_KEY": "unused"}, clear=True):
                model = ChatModel()
                with patch("llm.urlopen", side_effect=[
                    self._mock_completion_response("1"),
                    self._mock_completion_response("2"),
                ]) as mock_urlopen:
                    self.assertEqual(model.complete([{"role": "user", "content": "hi"}])["content"], "1")
                    self.assertEqual(
                        mock_urlopen.call_args.args[0].get_header("Authorization"),
                        "Bearer header1.payload1.sig1",
                    )

                    jwt_path.write_text("header2.payload2.sig2\n")
                    self.assertEqual(model.complete([{"role": "user", "content": "hi2"}])["content"], "2")
                    self.assertEqual(
                        mock_urlopen.call_args.args[0].get_header("Authorization"),
                        "Bearer header2.payload2.sig2",
                    )

    def test_retries_and_recovers_when_jwt_file_is_temporarily_empty_missing_or_invalid(self):
        for initial in (None, "", "   \n", "not-a-jwt", "header.payload", "a..c", "a.b.c.d"):
            with self.subTest(initial=initial), tempfile.TemporaryDirectory() as tmp:
                jwt_path = Path(tmp) / "litellm.jwt"
                if initial is not None:
                    jwt_path.write_text(initial)
                attempts = []

                def on_sleep(delay):
                    attempts.append(delay)
                    if len(attempts) == 2:
                        jwt_path.write_text("header.payload.sig")

                with patch.dict(os.environ, {"LLM_API_KEY_FILE": str(jwt_path)}, clear=True):
                    model = ChatModel()
                    with patch("llm.time.sleep", side_effect=on_sleep), \
                         patch("llm.urlopen", return_value=self._mock_completion_response("ok")) as mock_urlopen:
                        result = model.complete([{"role": "user", "content": "hi"}])
                        self.assertEqual(result["content"], "ok")
                        self.assertEqual(len(attempts), 2)
                        self.assertEqual(
                            mock_urlopen.call_args.args[0].get_header("Authorization"),
                            "Bearer header.payload.sig",
                        )

    def test_raises_when_jwt_file_remains_invalid_or_missing(self):
        for initial, exc_type in (
            (None, FileNotFoundError),
            ("", ValueError),
            ("not-a-jwt", ValueError),
            ("header.payload", ValueError),
            ("a..c", ValueError),
            ("a.b.c.d", ValueError),
            ("a.b c", ValueError),
        ):
            with self.subTest(initial=initial), tempfile.TemporaryDirectory() as tmp:
                jwt_path = Path(tmp) / "litellm.jwt"
                if initial is not None:
                    jwt_path.write_text(initial)
                with patch.dict(os.environ, {"LLM_API_KEY_FILE": str(jwt_path), "LLM_API_KEY": "fallback-unused"}, clear=True):
                    model = ChatModel()
                    with patch("llm.time.sleep") as mock_sleep, \
                         patch("llm.urlopen") as mock_urlopen:
                        with self.assertRaises(exc_type):
                            model.complete([{"role": "user", "content": "hi"}])
                        self.assertEqual(mock_sleep.call_count, 4)
                        mock_urlopen.assert_not_called()

    def test_uses_env_api_key_or_dummy_when_file_unset(self):
        for env, expected in (
            ({"LLM_API_KEY": "static-key"}, "Bearer static-key"),
            ({}, "Bearer dummy"),
        ):
            with self.subTest(env=env), patch.dict(os.environ, env, clear=True):
                model = ChatModel()
                with patch("llm.urlopen", return_value=self._mock_completion_response("ok")) as mock_urlopen:
                    model.complete([{"role": "user", "content": "hi"}])
                    self.assertEqual(
                        mock_urlopen.call_args.args[0].get_header("Authorization"),
                        expected,
                    )
