import os
import time
from pathlib import Path

from slack_sdk import WebClient


def token_loader(variable):
    path = os.getenv(f"{variable}_FILE", "").strip()
    if not path:
        token = os.environ[variable].strip()
        if not token:
            raise ValueError(f"{variable} が空である")
        return lambda: token

    def read():
        # spiffe-helper の書き換えに重なった場合もファイルを優先する。
        for delay in (0.05, 0.1, 0.2, 0.4, None):
            try:
                token = Path(path).read_text().strip()
                if not token:
                    raise ValueError(f"{variable}_FILE が空である")
                return token
            except (OSError, ValueError):
                if delay is None:
                    raise
                time.sleep(delay)

    return read


class ReloadingWebClient(WebClient):
    def __init__(self, base_url, bot_token, app_token):
        super().__init__(base_url=base_url.rstrip("/") + "/")
        self.bot_token = bot_token
        self.app_token = app_token

    def api_call(self, api_method, **kwargs):
        # apps.connections.open は Socket Mode SDK が再接続するたびに呼ぶ。
        load = self.app_token if api_method == "apps.connections.open" else self.bot_token
        kwargs["params"] = {**(kwargs.get("params") or {}), "token": load()}
        return super().api_call(api_method, **kwargs)
