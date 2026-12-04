# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""Counts, per fake gateway and run id, the runs it started and the finishes that COMPLETED (returned without raising).

The web finishes a run once. A finish that raised did not complete: the agent may legitimately try again (journal_review
calls finish("ok"), the gateway raises, then finish("failed")), and that second finish is the first one that took effect.
So the guard counts completed finishes, and fails only when a run is finished again after a finish that completed.
"""
from __future__ import annotations

import functools


class FinishCounts:
    def __init__(self) -> None:
        self.counts: dict[tuple[int, str], list[int]] = {}

    def clear(self) -> None:
        self.counts.clear()

    def repeated(self) -> list[str]:
        return sorted(run_id for (_, run_id), (started, finished) in self.counts.items() if finished > started)

    def wrap_start(self, original):
        @functools.wraps(original)
        def start_run(fake, *args, **kwargs):
            run_id = original(fake, *args, **kwargs)
            self.counts.setdefault((id(fake), str(run_id)), [0, 0])[0] += 1
            return run_id

        return start_run

    def wrap_finish(self, original):
        @functools.wraps(original)
        def finish_run(fake, *args, **kwargs):
            run_id = str(args[0] if args else kwargs.get("run_id"))
            result = original(fake, *args, **kwargs)  # a raise skips the count below: an attempt that failed is not a finish
            if (id(fake), run_id) in self.counts:  # only runs this fake started are judged
                self.counts[(id(fake), run_id)][1] += 1
            return result

        return finish_run
