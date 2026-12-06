import json
import math
import os
import re
import threading
import time
from pathlib import Path
from urllib.request import Request, urlopen

from tools import ToolRegistry


DEFAULT_BASE_URL = "http://litellm.litellm.svc.cluster.local:4000/v1"
DEFAULT_PROMPT = "あなたはチャットのアシスタントである。日本語を基本とし、質問に正確かつ簡潔に答える。"
THINK_BLOCK = re.compile(r"<think>.*?(?:</think>|$)", re.DOTALL | re.IGNORECASE)
MAX_TOOL_ROUNDS = 4
DEFAULT_TOKEN_RETRY_DELAYS = (0.05, 0.1, 0.2, 0.4)


def _is_valid_jwt(token):
    parts = token.split(".")
    return len(parts) == 3 and all(parts) and not any(ch.isspace() for ch in token)


def _read_jwt_file(path, retry_delays=DEFAULT_TOKEN_RETRY_DELAYS):
    """JWT-SVID ファイルを読み込み、更新競合等による一時的な不正・欠損時は短時間待って再試行する。"""
    for delay in (*retry_delays, None):
        try:
            token = Path(path).read_text(encoding="utf-8").strip()
            if not _is_valid_jwt(token):
                raise ValueError(f"LLM_API_KEY_FILE ({path}) が有効な JWT 形式ではない")
            return token
        except (OSError, ValueError):
            if delay is None:
                raise
            time.sleep(delay)


def _api_key_loader():
    path = os.getenv("LLM_API_KEY_FILE", "").strip()
    if path:
        return lambda: _read_jwt_file(path)
    api_key = os.getenv("LLM_API_KEY") or "dummy"
    return lambda: api_key


class ChatModel:
    def __init__(self, registry=None):
        self.url = os.getenv("LLM_BASE_URL", DEFAULT_BASE_URL).rstrip("/") + "/chat/completions"
        self.model = os.getenv("LLM_MODEL", "auto")
        self._load_api_key = _api_key_loader()
        self.prompt = os.getenv("LLM_SYSTEM_PROMPT", DEFAULT_PROMPT)
        # LiteLLM の lm-server 向け request_timeout (600 秒) より先に諦めると、生成中の要求に次の要求が積み重なる。
        self.timeout = float(os.getenv("LLM_TIMEOUT_SECONDS", "600"))
        if not math.isfinite(self.timeout) or self.timeout <= 0:
            raise ValueError("LLM_TIMEOUT_SECONDS には正の有限値が必要である")
        self.registry = registry if registry is not None else ToolRegistry()
        # lm-server は --parallel 1 で動くため推論を直列化する。呼び出し側が履歴作成も含めて取れるよう再入可能にする。
        self.lock = threading.RLock()

    def complete(self, messages):
        payload = {"model": self.model, "messages": messages}
        schemas = self.registry.schemas()
        if schemas:
            payload["tools"] = schemas
        req = Request(self.url, data=json.dumps(payload).encode(), headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self._load_api_key()}",
        })
        with urlopen(req, timeout=self.timeout) as response:
            return json.load(response)["choices"][0]["message"]

    def answer(self, history):
        messages = [{"role": "system", "content": self.prompt}, *history]
        with self.lock:
            for round_number in range(MAX_TOOL_ROUNDS + 1):
                message = self.complete(messages)
                calls = message.get("tool_calls")
                if not calls:
                    text = THINK_BLOCK.sub("", message.get("content") or "").strip()
                    if not text:
                        raise ValueError("モデルの回答本文が空である")
                    return text
                if round_number == MAX_TOOL_ROUNDS:
                    raise ValueError("ツール呼び出し回数が上限に達した")
                messages.append({"role": "assistant", "content": message.get("content"), "tool_calls": calls})
                messages.extend(self.registry.dispatch(call) for call in calls)
