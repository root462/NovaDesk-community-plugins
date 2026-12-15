#!/usr/bin/env python3
"""工具暴露面三方一致性静态校验（桥 dispatch / lib/index.js 声明 / MCP 注册）。

为什么用静态文本解析，而不是运行时反射/实际加载三方：
  - CI 的 Python 3.9 矩阵 job 不装 mcp SDK（见 AGENTS.md）：真正 import
    scripts/mcp_server.py 会在顶层 `from mcp.server.mcpserver import MCPServer`
    处直接失败，这个测试必须在没有 mcp 包的环境里也能跑。
  - lib/index.js 是 Node ESM 代码，Python 测试进程里没有 node 运行时可执行它，
    也不应该为了测一份「工具名清单」而去拉起一个 node 子进程。
  - 所以三处都只用正则对源码文本做静态抽取，不实际加载/执行任何一方；
    这也让本测试本身保持「纯标准库」，可以在最小环境（3.9 job）里当第一道门跑。

为什么三面会漂移（本测试存在的理由）：
  - scripts/dsh_bridge.py 的 TOOLS dispatch 字典、scripts/mcp_server.py 的
    @mcp.tool 装饰器注册、lib/index.js 的 t({ tool: 'xxx', ... }) 声明，是三份
    独立维护的工具清单，分别服务于 DSH 子进程 JSON 协议、MCP 协议、DSH 插件
    参数 schema。新增/改名/删除一个工具时，只要漏改其中一两处，就会悄悄产生
    「插件声明了但桥不认」「桥有但 MCP 没注册」这类不对称——而这类问题不会在
    三者各自的单测里暴露（test_dsh_bridge.py 只验桥自己的协议行为，
    test_mcp_server.py 只验 MCP 自己能否被正常调用），必须有一个横向比较三份
    清单键集合的测试，才能在改动当下就拦住漂移，而不是等某个客户端线上调用
    一个「存在于别处但这一面没有」的工具名才发现。

用法：python scripts/test_surface_contract.py
退出码 0 表示全部断言通过。
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
SKILL = SCRIPTS.parent
BRIDGE = SCRIPTS / "dsh_bridge.py"
MCP_SERVER = SCRIPTS / "mcp_server.py"
INDEX_JS = SKILL / "lib" / "index.js"
# 文档面：工具数在 8 处写死，改工具时必须同步，否则 CI 红
TEST_MCP_SERVER = SCRIPTS / "test_mcp_server.py"
README = SKILL / "README.md"
README_EN = SKILL / "README.en.md"
SKILL_MD = SKILL / "SKILL.md"
MCP_DOC = SKILL / "references" / "mcp-server.md"

# GBK 等遗留控制台无法编码 ✅/⛔：强制 UTF-8 输出（与 dsh_bridge.py 同一防护）
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

PASS, FAIL = "✅", "⛔"
results: list[tuple[bool, str]] = []


def check(condition: bool, message: str) -> None:
    results.append((condition, message))
    print(f"{PASS if condition else FAIL} {message}")


def parse_bridge_dispatch(text: str) -> dict[str, str]:
    """解析 dsh_bridge.py 的 TOOLS = {...} dispatch 字典：键 -> 映射的函数名。"""
    m = re.search(r"TOOLS\s*=\s*\{(.*?)\n\}", text, re.DOTALL)
    assert m, "未在 dsh_bridge.py 中找到 TOOLS = {...} dispatch 字典"
    body = m.group(1)
    return dict(re.findall(r'"(\w+)"\s*:\s*(\w+)', body))


def bridge_has_def(text: str, func_name: str) -> bool:
    """桥文件里是否存在该函数名的顶层 def——静态等价于「能映射到可调用对象」。"""
    return re.search(rf"^def\s+{re.escape(func_name)}\s*\(", text, re.MULTILINE) is not None


def parse_mcp_tools(text: str) -> set[str]:
    """解析 mcp_server.py 里 @mcp.tool(...) 装饰器紧跟的函数名集合。

    非贪婪匹配到下一个「\\n def 函数名(」为止，不依赖 description 字符串内部
    的括号是否配平（critique 等描述里确实带了 ASCII 括号）。
    """
    return set(re.findall(r"@mcp\.tool\(.*?\n(?:async\s+)?def\s+(\w+)\s*\(", text, re.DOTALL))


def parse_lib_tools(text: str) -> set[str]:
    """解析 lib/index.js 里 t({ tool: 'xxx', ... }) 声明的工具名集合。"""
    return set(re.findall(r"tool:\s*'(\w+)'", text))


def main() -> int:
    bridge_text = BRIDGE.read_text(encoding="utf-8")
    mcp_text = MCP_SERVER.read_text(encoding="utf-8")
    lib_text = INDEX_JS.read_text(encoding="utf-8")

    bridge_map = parse_bridge_dispatch(bridge_text)
    bridge_keys = set(bridge_map)
    mcp_keys = parse_mcp_tools(mcp_text)
    lib_keys = parse_lib_tools(lib_text)

    check(len(bridge_keys) == 23, f"桥 dispatch 声明 23 个工具（实际 {len(bridge_keys)}）")
    check(len(lib_keys) == 23, f"lib/index.js 声明 23 个工具（实际 {len(lib_keys)}）")
    check(len(mcp_keys) == 22, f"MCP 注册 22 个工具（实际 {len(mcp_keys)}）")

    # a. 桥 dispatch 键集合 == lib 声明集合
    check(
        bridge_keys == lib_keys,
        "桥 dispatch 键集合 == lib 声明集合"
        f"（桥多：{sorted(bridge_keys - lib_keys)} / lib 多：{sorted(lib_keys - bridge_keys)}）",
    )

    # b. MCP 注册集合 == 桥集合 - {aos_probe}
    expected_mcp = bridge_keys - {"aos_probe"}
    check(
        mcp_keys == expected_mcp,
        "MCP 注册集合 == 桥集合 - {aos_probe}"
        f"（MCP 多：{sorted(mcp_keys - expected_mcp)} / MCP 缺：{sorted(expected_mcp - mcp_keys)}）",
    )

    # c. 桥里除 aos_probe 外每个工具都能映射到可调用对象（静态：顶层 def 存在）
    missing_callable = [
        name
        for name, func in bridge_map.items()
        if name != "aos_probe" and not bridge_has_def(bridge_text, func)
    ]
    check(
        not missing_callable,
        f"桥里除 aos_probe 外每个工具键都映射到可调用对象（缺失：{missing_callable}）",
    )

    # d. 三份集合都不含意外名字：全部以 aos_ 或 euler_ 开头
    def bad_names(names: set[str]) -> list[str]:
        return sorted(n for n in names if not (n.startswith("aos_") or n.startswith("euler_")))

    bad_bridge, bad_lib, bad_mcp = bad_names(bridge_keys), bad_names(lib_keys), bad_names(mcp_keys)
    check(
        not bad_bridge and not bad_lib and not bad_mcp,
        "三份集合均不含意外名字，全部以 aos_/euler_ 开头"
        f"（异常：桥{bad_bridge} lib{bad_lib} mcp{bad_mcp}）",
    )

    # e. 文档与测试里写死的工具数必须与实测一致
    #    背景：0.1.2 加 aos_appreciate 时，只改了本文件的 22/21，
    #    漏了 test_mcp_server.py 的 21 与 8 处文档数字，CI 红了一次。
    #    这里把「散落在文档里的数字」也纳入校验，避免第三次。
    n_bridge, n_mcp = len(bridge_keys), len(mcp_keys)
    doc_expectations = [
        (TEST_MCP_SERVER, rf"工具数={n_mcp}\b", f"test_mcp_server.py 工具数={n_mcp}"),
        (README, rf"JSON 桥：{n_bridge} 工具", f"README 结构树 桥 {n_bridge} 工具"),
        (README, rf"MCP 服务器：{n_mcp} 工具", f"README 结构树 MCP {n_mcp} 工具"),
        (README, rf"\*\*{n_mcp} 个 MCP 工具", f"README 正文 {n_mcp} 个 MCP 工具"),
        (README, rf"\*\*{n_bridge} 个原生工具", f"README 正文 {n_bridge} 个原生工具"),
        (README_EN, rf"JSON bridge: {n_bridge} tools", f"README.en 结构树 桥 {n_bridge} tools"),
        (README_EN, rf"MCP server: {n_mcp} tools", f"README.en 结构树 MCP {n_mcp} tools"),
        (README_EN, rf"\*\*{n_mcp} MCP tools", f"README.en 正文 {n_mcp} MCP tools"),
        (README_EN, rf"\*\*{n_bridge} native tools", f"README.en 正文 {n_bridge} native tools"),
        (SKILL_MD, rf"暴露 {n_mcp} 工具", f"SKILL.md 暴露 {n_mcp} 工具"),
        (MCP_DOC, rf"## 工具目录（{n_mcp}）", f"mcp-server.md 工具目录（{n_mcp}）"),
    ]
    for path, pattern, label in doc_expectations:
        text = path.read_text(encoding="utf-8")
        check(re.search(pattern, text) is not None, f"文档数字一致：{label}")

    failed = [m for ok, m in results if not ok]
    print("\n" + "─" * 52)
    print(f"断言 {len(results) - len(failed)}/{len(results)} 通过")
    if failed:
        for item in failed:
            print(f"  未通过：{item}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
