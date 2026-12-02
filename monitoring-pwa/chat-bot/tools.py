import json
from collections.abc import Callable


class ToolRegistry:
    def __init__(self):
        self._functions = {}

    def register(self, name: str, description: str, parameters: dict, handler: Callable):
        if name in self._functions:
            raise ValueError(f"ツール {name} は登録済みである")
        definition = {"name": name, "description": description, "parameters": parameters}
        self._functions[name] = (definition, handler)

    def schemas(self):
        return [
            {"type": "function", "function": definition}
            for definition, _ in self._functions.values()
        ]

    def dispatch(self, call):
        if call["type"] != "function":
            raise ValueError("未対応のツール形式である")
        function = call["function"]
        _, handler = self._functions[function["name"]]
        arguments = json.loads(function["arguments"])
        result = handler(**arguments)
        return {
            "role": "tool",
            "tool_call_id": call["id"],
            "content": json.dumps(result, ensure_ascii=False),
        }
