"""One isolated heavy computation. The web process never invokes the native parser."""

from __future__ import annotations

import sys
import traceback
from pathlib import Path

from .config import DATA, SAMPLES, UserError, clean_id, read_json, write_json


def run(jid):
    work = DATA / "jobs" / clean_id(jid)
    args = read_json(work / "request.json")

    def update(fraction, message):
        try:
            write_json(work / "progress.json", dict(fraction=float(fraction), message=message))
        except PermissionError:
            # Status updates are optional. The result and report files are not.
            pass

    try:
        if args["kind"] == "import":
            from .ingest import ingest

            if args.get("directory"):
                from .demo_folder import recording

                source = recording(args["directory"], args["relative"], args["size"], args["modified"])
            elif args.get("sample"):
                name = args["sample"]
                if Path(name).name != name or not name.lower().endswith(".dem"):
                    raise UserError("找不到这份样本")
                source = SAMPLES / name
            else:
                source = DATA / "incoming" / (jid + ".dem")
            result = ingest(
                source,
                filename=args["filename"],
                source=args["source"],
                modified=args["modified"],
                force=args["force"],
                mid=args["mid"],
                progress=update,
            )
            mid = result["id"]
        elif args["kind"] == "precompute":
            from . import storage
            from .coverage import ready_keys
            from .report import analyze_many

            mid = args["mid"]
            if storage.metadata(mid)["archived"]:
                raise UserError("比赛已归档")
            # A report may have been opened on demand since the batch was
            # planned. Repair only missing, stale or unreadable report files.
            queries = [tuple(pair) for pair in args["queries"]]
            ready = ready_keys(mid, queries)
            missing = [q for q in queries if q not in ready]
            if missing:
                analyze_many(mid, missing, progress=update, force=True)
        else:
            from .report import analyze

            mid = args["mid"]
            analyze(mid, args["pid"], args["aspect"], progress=update, force=args.get("force", False))
        write_json(work / "result.json", dict(mid=mid, duplicate=mid != args["mid"]))
    except UserError as e:
        write_json(work / "result.json", dict(error=str(e)))
    except BaseException:
        # Some damaged protobufs can raise a native parser panic instead of an Exception.
        traceback.print_exc()
        message = (
            "无法解析该录像，请检查文件是否完整，或是否为 CS2 的竞技 Demo"
            if args["kind"] == "import"
            else "分析失败。请重试，详细信息见本地任务日志"
        )
        write_json(work / "result.json", dict(error=message))


if __name__ == "__main__":
    run(sys.argv[1])
