"""Start or reopen just this checkout's loopback service on Windows."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import socket
import uuid
import webbrowser
from http.client import HTTPConnection

from .config import DATA, ROOT, ensure_data, read_json, write_json

STATE = DATA / "running.json"
HOST = "127.0.0.1"


def running():
    """Readiness uses the local service ID. We never signal or kill a foreign PID."""
    try:
        s = read_json(STATE)
        key = uuid.UUID(s["key"]).hex
        if key != s["key"] or not 0 < s["port"] < 65536:
            return None
        conn = HTTPConnection(HOST, s["port"], timeout=1.2)
        try:
            conn.request("GET", "/api/health")
            response = conn.getresponse()
            if response.status == 200 and json.loads(response.read(4096)).get("instance") == key:
                return s
        finally:
            conn.close()
    except (OSError, KeyError, ValueError, TypeError):
        pass
    return None


def show(port, launch_browser):
    url = f"http://{HOST}:{port}/"
    print(f"Aim is all you need · 本机复盘  {url}", flush=True)
    if launch_browser:
        # The service may outlive a UI build. Give each build its own launch URL.
        index = ROOT / "web/dist/index.html"
        webbrowser.open(f"{url}?ui={index.stat().st_mtime_ns}")


def listen(port):
    for p in range(port, min(port + 16, 65536)):
        s = socket.socket()
        try:
            s.bind((HOST, p))
            s.set_inheritable(False)
            s.listen(128)
            return s
        except OSError:
            s.close()
    raise OSError(f"端口占用，请用 --port 指定 {port} 以外的本机端口")


async def start(port, launch_browser):
    from .prepare import install

    if not (ROOT / "web/dist/index.html").exists():
        raise SystemExit("尚未构建页面，请先运行 setup.cmd")
    ensure_data()
    install()
    import uvicorn

    from .server import app

    key = uuid.uuid4().hex
    app.state.instance = key
    stop = DATA / (key + ".stop")
    config = uvicorn.Config(app, host=HOST, port=port, log_level="warning", access_log=False)
    server = uvicorn.Server(config)
    with listen(port) as sock:
        bound = sock.getsockname()[1]
        service = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            while not server.started and not service.done():
                await asyncio.sleep(0.04)
            if not server.started:
                await service
                raise SystemExit("本地服务未就绪，请检查启动日志")
            write_json(STATE, dict(key=key, port=bound, pid=os.getpid()))
            show(bound, launch_browser)
            print("保留这个窗口即可运行。按 Ctrl+C 或双击 Stop.cmd 关闭服务。", flush=True)
            while not service.done():
                if stop.exists():
                    server.should_exit = True
                    break
                await asyncio.sleep(0.6)
            await service
        finally:
            server.should_exit = True
            stop.unlink(missing_ok=True)
            if STATE.exists() and read_json(STATE)["key"] == key:
                STATE.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Mirage 复盘工作台")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--stop", action="store_true")
    args = parser.parse_args()
    current = running()
    if args.stop:
        if current:
            (DATA / (current["key"] + ".stop")).touch()
            print("已通知本机工作台关闭。")
        else:
            print("当前项目没有运行中的工作台。")
        return
    if current:
        show(current["port"], not args.no_browser)
        return
    if not 1 <= args.port <= 65535:
        parser.error("端口需在 1 到 65535 之间")
    try:
        asyncio.run(start(args.port, not args.no_browser))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
