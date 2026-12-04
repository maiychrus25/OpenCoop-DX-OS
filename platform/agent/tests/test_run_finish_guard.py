# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
"""The guard `each run is finished at most once` (conftest.py) is itself tested here, on a private counter."""
import pytest

from run_finish_guard import FinishCounts


def _fake(counts: FinishCounts, fail_first_finish: bool = False):
    class Fake:
        def __init__(self):
            self.attempts = 0

        def start_run(self, **kwargs):
            return "run-1"

        def finish_run(self, run_id, status, **kwargs):
            self.attempts += 1
            if fail_first_finish and self.attempts == 1:
                raise RuntimeError("gateway down")

    Fake.start_run = counts.wrap_start(Fake.start_run)
    Fake.finish_run = counts.wrap_finish(Fake.finish_run)
    return Fake()


def test_a_run_finished_twice_is_reported():
    # Red when: the guard stops counting completed finishes, so a repeated finish goes unseen.
    counts = FinishCounts()
    fake = _fake(counts)
    fake.start_run()
    fake.finish_run("run-1", "ok")
    assert counts.repeated() == []
    fake.finish_run("run-1", "failed")
    assert counts.repeated() == ["run-1"]


def test_a_finish_that_raised_does_not_count_and_the_retry_is_the_first_finish():
    # Red when: attempts are counted instead of completed finishes (journal_review: finish("ok") raises, then finish("failed") takes effect).
    counts = FinishCounts()
    fake = _fake(counts, fail_first_finish=True)
    fake.start_run()
    with pytest.raises(RuntimeError):
        fake.finish_run("run-1", "ok")
    fake.finish_run("run-1", "failed")
    assert counts.repeated() == []


def test_a_run_the_fake_did_not_start_is_not_judged():
    # Red when: the guard fails fakes that are finished with ids they never issued.
    counts = FinishCounts()
    fake = _fake(counts)
    fake.finish_run("other", "ok")
    fake.finish_run("other", "ok")
    assert counts.repeated() == []
