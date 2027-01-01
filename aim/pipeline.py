"""Overlap preparation of one round with consumption of its predecessor."""

from concurrent.futures import ThreadPoolExecutor


def prepare_rounds(prepare, rounds):
    # Executor.map on Python 3.13 would retain a whole match of prepared frames
    # if the consumer (e.g. a multi-player report) falls behind.
    if len(rounds) < 2:
        yield from map(prepare, rounds)
        return
    with ThreadPoolExecutor(max_workers=1, thread_name_prefix="aim_round") as pool:
        pending = pool.submit(prepare, rounds[0])
        for item in rounds[1:]:
            ready = pending.result()
            pending = pool.submit(prepare, item)
            yield ready
        yield pending.result()
