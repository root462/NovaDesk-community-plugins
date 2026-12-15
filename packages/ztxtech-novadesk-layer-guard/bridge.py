"""隔离运行 npm 包自带的 MCP 服务或写入前检查。"""

import os
import sys
from pathlib import Path

if __name__ == "__main__":
    if not hasattr(Path, "full_match"):
        sys.exit("Layer Guard requires Python 3.13+.")
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    if sys.argv[1] == "mcp":
        os.environ["LAYER_GUARD_REQUIRE_ROOT"] = "1"
        from layer_guard.mcp import main
    elif sys.argv[1] == "hook":
        from layer_guard.hook import main
    else:
        sys.exit("Expected mcp or hook.")
    sys.exit(main())
