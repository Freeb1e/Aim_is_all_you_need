"""Same-origin loopback service for the local web UI."""

from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import orjson
from fastapi import FastAPI, Query, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import audit, storage
from .ambient import VOLUME
from .analysis_queue import AnalysisQueue
from .config import DATA, MAX_UPLOAD, MESH, ROOT, SAMPLES, SCHEMA, UserError, folder, read_json
from .coverage import coverage
from .demo_folder import recording, scan
from .jobs import jobs
from .metrics import MODES, MOVEMENT, TAGS
from .plan_view import floor_plan
from .replay import clip
from .report import cached_report, check_query, report_path

Source = Literal["auto", "hltv", "perfect", "5e", "other"]
Aspect = Literal["16:9", "4:3"]


@asynccontextmanager
async def lifespan(_app):
    storage.initialize()
    queue = AnalysisQueue(jobs)
    _app.state.analysis_queue = queue
    queue.start()
    try:
        yield
    finally:
        queue.close()
        jobs.close()


app = FastAPI(title="Aim is all you need", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(audit.router)
app.add_middleware(GZipMiddleware, minimum_size=2048, compresslevel=3)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "[::1]", "testserver"])


@app.middleware("http")
async def local_only(request: Request, call_next):
    if request.method not in ("GET", "HEAD"):
        origin = request.headers.get("origin")
        if (origin and urlsplit(origin).netloc.lower() != request.headers.get("host", "").lower()) or (
            request.headers.get("sec-fetch-site") == "cross-site"
        ):
            return JSONResponse(status_code=403, content={"detail": "此服务仅接受本地页面操作"})
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "same-origin"
    if request.url.path.startswith("/api/") and request.url.path not in {"/api/mesh", "/api/ambient"}:
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(UserError)
async def expected_error(_request, exc):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


def payload(obj):
    return Response(orjson.dumps(obj, option=orjson.OPT_SERIALIZE_NUMPY), media_type="application/json")


@app.get("/api/health")
def health():
    return {
        "app": "aim-mirage",
        "ready": MESH.is_file(),
        "schema": SCHEMA,
        "instance": getattr(app.state, "instance", None),
    }


@app.get("/api/mesh")
def geometry():
    if not MESH.is_file():
        raise UserError("需要准备 Mirage 地图")
    return FileResponse(
        MESH, media_type="application/octet-stream", headers={"Cache-Control": "private, max-age=86400"}
    )


@app.get("/api/ambient")
def ambient():
    if not VOLUME.is_file():
        return Response(status_code=204)
    return FileResponse(
        VOLUME, media_type="application/octet-stream", headers={"Cache-Control": "private, max-age=86400"}
    )


@app.get("/api/plan")
def plan():
    if not MESH.is_file():
        raise UserError("需要准备 Mirage 地图")
    return Response(
        floor_plan(),
        media_type="application/octet-stream",
        headers={"Cache-Control": "private, max-age=86400"},
    )


def samples():
    if not SAMPLES.is_dir():
        return []
    return [
        dict(name=p.name, size=p.stat().st_size, modified=p.stat().st_mtime_ns // 1_000_000)
        for p in sorted(SAMPLES.glob("*.dem"))
        if p.is_file() and not p.is_symlink()
    ]


@app.get("/api/library")
def library():
    return payload(dict(matches=storage.library(), samples=samples(), hasMap=MESH.is_file()))


class AnalysisTarget(BaseModel, extra="forbid"):
    mid: str
    pids: list[str] = Field(min_length=1, max_length=128)


class AnalysisPlan(BaseModel, extra="forbid"):
    name: str = Field(min_length=1, max_length=200)
    aspects: list[Aspect] = Field(min_length=1, max_length=2)
    targets: list[AnalysisTarget] = Field(min_length=1)
    mode: Literal["idle", "now"] = "idle"


class QueueControl(BaseModel, extra="forbid"):
    id: str
    action: Literal["pause", "resume", "cancel", "retry", "now", "idle"]


@app.get("/api/analysis/coverage")
def report_coverage():
    return payload(coverage())


@app.get("/api/analysis/queue")
def queue_status():
    return app.state.analysis_queue.status()


@app.post("/api/analysis/queue")
def start_analysis(plan: AnalysisPlan):
    return app.state.analysis_queue.submit(**plan.model_dump())


@app.put("/api/analysis/queue")
def control_analysis(info: QueueControl):
    return app.state.analysis_queue.control(info.action, info.id)


class LibraryState(BaseModel):
    ids: list[str] = Field(min_length=1)
    action: Literal["archive", "restore", "prefer"]


@app.put("/api/library/state")
def update_library_state(state: LibraryState):
    storage.change_library_state(state.ids, state.action)
    return {"ok": True}


class Info(BaseModel):
    source: Source
    label: str = Field(min_length=1, max_length=120)
    notes: str = Field(default="", max_length=2000)


@app.put("/api/matches/{mid}")
def update_match(mid: str, info: Info):
    storage.metadata(mid)
    if not info.label.strip():
        raise UserError("请输入比赛名称")
    return payload(storage.change_metadata(mid, info.label.strip(), info.source, info.notes.strip()))


@app.post("/api/sample")
def sample(name: str, source: Source = "auto", force: bool = False):
    item = next((p for p in samples() if p["name"] == name), None)
    if item is None:
        raise UserError("请选择本地样本目录中已有的录像")
    return jobs.submit(
        dict(
            kind="import",
            sample=name,
            filename=name,
            size=item["size"],
            modified=item["modified"],
            source=source,
            force=force,
        )
    )


class FolderScan(BaseModel):
    directory: str = Field(min_length=1, max_length=4096)
    recursive: bool = True


class FolderImport(BaseModel):
    directory: str = Field(min_length=1, max_length=4096)
    relative: str = Field(min_length=1, max_length=4096)
    size: int = Field(ge=0)
    modified: int
    source: Source = "auto"


@app.post("/api/import/folder/scan")
def scan_demos(info: FolderScan):
    return payload({**scan(info.directory, info.recursive), "parallelism": jobs.parallelism})


@app.post("/api/import/folder")
def import_local(info: FolderImport):
    path = recording(info.directory, info.relative, info.size, info.modified)
    return jobs.submit(dict(kind="import", filename=path.name, force=False, **info.model_dump()))


@app.post("/api/import")
async def upload(
    request: Request,
    filename: str = Query(min_length=1, max_length=260),
    modified: int = 0,
    source: Source = "auto",
    force: bool = False,
):
    if Path(filename).name != filename or not filename.lower().endswith(".dem"):
        raise UserError("请选择解压后的 .dem 文件")
    jid = uuid.uuid4().hex
    incoming = DATA / "incoming" / (jid + ".dem")
    size = 0
    try:
        with incoming.open("xb") as f:
            async for block in request.stream():
                size += len(block)
                if size > MAX_UPLOAD:
                    raise UserError("单份录像不能超过 2 GiB")
                f.write(block)
        if size < 1024:
            raise UserError("文件为空或不完整")
        return jobs.submit(
            dict(kind="import", filename=filename, size=size, modified=modified, source=source, force=force),
            jid,
        )
    except BaseException:
        incoming.unlink(missing_ok=True)
        raise


@app.get("/api/jobs/{jid}")
def status(jid: str):
    return jobs.status(jid)


@app.delete("/api/jobs/{jid}")
def cancel(jid: str):
    return jobs.cancel(jid)


@app.get("/api/report/{mid}/{pid}")
def report(mid: str, pid: str, aspect: Aspect = "16:9", ignore_map: bool = False):
    meta = storage.metadata(mid)
    check_query(meta, pid, aspect)
    value = cached_report(mid, pid, aspect, ignore_map)
    if value is None:
        return JSONResponse({"cached": False}, status_code=202)
    return payload(value)


@app.post("/api/report/{mid}/{pid}")
def build(mid: str, pid: str, aspect: Aspect = "16:9", force: bool = False):
    check_query(storage.metadata(mid), pid, aspect)
    return jobs.submit(dict(kind="analyze", mid=mid, pid=pid, aspect=aspect, force=force))


@app.get("/api/clip/{mid}/{pid}")
def replay(
    mid: str, pid: str, number: int, start: int, end: int, target: str | None = None, aspect: Aspect = "16:9"
):
    meta = storage.metadata(mid)
    check_query(meta, pid, aspect)
    return payload(clip(mid, pid, aspect, number, start, end, target))


class Revision(BaseModel):
    target: str | None = None
    mode: str | None = None
    movement: str | None = None
    start: int | None = None
    end: int | None = None
    ignored: bool = False
    note: str = Field(default="", max_length=500)
    tags: list[str] = Field(default_factory=list, max_length=12)


class Review(BaseModel):
    revision: int = Field(ge=0)
    data: Revision | None = None
    number: int | None = Field(default=None, ge=1)


@app.put("/api/review/{mid}/{pid}/{duel}")
def review(mid: str, pid: str, duel: str, body: Review, aspect: Aspect = "16:9"):
    meta = storage.metadata(mid)
    check_query(meta, pid, aspect)
    doc = cached_report(mid, pid, aspect)
    if not doc:
        raise UserError("请重新打开该报告后再标注")
    event = next((d for d in doc["duels"] if d["id"] == duel), None)
    if duel == "new":
        if not body.number or body.number > len(meta["rounds"]) or not body.data:
            raise UserError("请选择一个有效的回合")
        row = body.data
        if not row.target or row.start is None or row.end is None:
            raise UserError("添加片段需要对手、开始 tick 和结束 tick")
        duel = "manual_" + uuid.uuid4().hex[:20]
        event = dict(
            id=duel, round=body.number, target=row.target, start=row.start, end=row.end, original=None
        )
    if not event:
        raise UserError("找不到对应的交火")
    row = body.data
    patch = row.model_dump(exclude_none=True) if row else None
    if row:
        original = event["original"] or event
        sides = read_json(folder(mid) / f"{event['round']}.json")["sides"]
        if pid not in sides:
            raise UserError("选手未参与本回合")
        if row.target and (row.target not in sides or sides[row.target] == sides.get(pid)):
            raise UserError("目标必须是本回合的对手")
        if (
            (row.mode and row.mode not in MODES)
            or (row.movement and row.movement not in MOVEMENT)
            or (not set(row.tags) <= set(TAGS))
        ):
            raise UserError("标注类别无效")
        bounds = meta["rounds"][event["round"] - 1]
        a, b = patch.get("start", original["start"]), patch.get("end", original["end"])
        if not bounds["start"] <= a <= b <= bounds["end"] or b - a > 3600:
            raise UserError("请在当前回合内选择起止 tick，片段最多 3600 tick")
        for d in doc["duels"]:
            if (
                d["id"] != duel
                and d["target"] == patch.get("target", original["target"])
                and d["round"] == event["round"]
                and d["start"] <= b
                and d["end"] >= a
                and not d["ignored"]
                and not row.ignored
            ):
                raise UserError("与已有的同目标片段重叠，请调整边界或先排除重复片段")
        if duel.startswith("manual_"):
            patch.update(
                manual=True,
                number=event["round"],
                start=a,
                end=b,
                target=patch.get("target", original["target"]),
            )
        else:
            for key in ("start", "end", "target"):
                if patch.get(key) == original[key]:
                    patch.pop(key, None)
    storage.change_review(mid, pid, aspect, duel, patch, body.revision)
    job = jobs.submit(
        dict(kind="analyze", mid=mid, pid=pid, aspect=aspect, force=True, revision=body.revision + 1)
    )
    return {**job, "duel": duel}


@app.get("/api/history/{pid}")
def history(pid: str, aspect: Aspect = "16:9", ignore_map: bool = False):
    out = []
    for meta in storage.library():
        if any(p["id"] == pid for p in meta["players"]):
            doc = cached_report(meta["id"], pid, aspect, ignore_map)
            out.append(dict(mid=meta["id"], summary=doc["summary"] if doc else None))
    return payload(out)


@app.get("/api/export/{mid}/{pid}")
def export(mid: str, pid: str, aspect: Aspect = "16:9", ignore_map: bool = False):
    check_query(storage.metadata(mid), pid, aspect)
    doc = cached_report(mid, pid, aspect, ignore_map)
    if not doc:
        raise UserError("请先完成分析")
    if ignore_map:
        response = payload(doc)
        name = f"aim-{mid}-{pid}-{aspect.replace(':', 'x')}-estimated.json"
        response.headers["Content-Disposition"] = f'attachment; filename="{name}"'
        return response
    return FileResponse(
        report_path(mid, pid, aspect),
        media_type="application/json",
        filename=f"aim-{mid}-{pid}-{aspect.replace(':', 'x')}.json",
    )


dist = ROOT / "web" / "dist"
if dist.exists():
    app.mount("/", StaticFiles(directory=dist, html=True), name="ui")
