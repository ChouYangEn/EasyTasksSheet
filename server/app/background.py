"""常駐背景工作：全站只有一個 asyncio 迴圈（FastAPI lifespan 啟動，見 app.py 的 `create_app(background=True)`）。

目前的工作：
- 通知發送（notify_dispatch.background_job）：每 5 秒，或有新通知時被 wake 提早叫醒。
- 自動化的日期觸發（automation_schedule.background_job）：每分鐘問一次是否到了每天的掃描時間（含啟動時補跑）。

每個工作的同步函式都丟到執行緒池跑（不卡住事件迴圈），工作之間依序執行（同一時間只跑一個，
不會兩個背景工作同時搶資料庫鎖）。單一 uvicorn worker（HANDOFF §7），所以全站只有這一個迴圈，不需要跨行程的鎖。
新增背景工作：寫一個回傳 `Job` 的函式，在 app.py 的 lifespan 加進清單即可，不要另開迴圈或執行緒。
測試不啟動迴圈，直接呼叫各工作的 tick()（以假時鐘驅動）。
"""

from __future__ import annotations

import asyncio
import logging
import threading
from dataclasses import dataclass
from typing import Any, Callable

log = logging.getLogger("server.background")

#: 迴圈檢查間隔（秒）：wake 事件最多延遲這麼久被發現
STEP_SECONDS = 0.25


@dataclass
class Job:
    name: str
    #: 每輪要做的事（同步函式，在執行緒池執行）
    tick: Callable[[], Any]
    #: 兩輪之間至少間隔幾秒
    every: float
    #: 啟動時先執行一次（例如把送出途中中斷的通知改回待送）
    startup: Callable[[], Any] | None = None
    #: 設定後立刻執行下一輪（例如有新通知）
    wake: threading.Event | None = None


async def run_jobs(jobs: list[Job]) -> None:
    from starlette.concurrency import run_in_threadpool

    loop = asyncio.get_running_loop()
    for j in jobs:
        if j.startup is None:
            continue
        try:
            await run_in_threadpool(j.startup)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("背景工作 %s 啟動時失敗", j.name)
    next_at = {j.name: 0.0 for j in jobs}  # 0 = 啟動後立刻跑第一輪（日期觸發的補跑靠這一輪）
    while True:
        for j in jobs:
            woke = j.wake is not None and j.wake.is_set()
            if not woke and loop.time() < next_at[j.name]:
                continue
            if woke:
                j.wake.clear()  # type: ignore[union-attr]
            try:
                await run_in_threadpool(j.tick)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001（單一工作出錯不讓整個迴圈停掉）
                log.exception("背景工作 %s 失敗", j.name)
            next_at[j.name] = loop.time() + j.every
        await asyncio.sleep(STEP_SECONDS)
