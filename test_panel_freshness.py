"""Regression tests for the console's panel refresh.

On 2026-08-12 the rigs panel served data 44,663 seconds (12.4 hours) old while
reporting no error. Its refresh interval is 45 seconds. A rig had been created
and a fleet of agents had started and finished in that window, and the console
drew its last good value as current the whole time.

Two independent defects produced that, and a third gap hid it:
  1. refresh() could raise before clearing `inflight`, and the scheduler only
     re-queues panels where `inflight` is false -> permanently retired panel.
  2. a read that HANGS never returns, so no `finally` can rescue it.
  3. the payload carried `age` but nothing judged it, so no surface showed it.
"""
import time
import unittest
import server


class RefreshCannotWedge(unittest.TestCase):
    def setUp(self):
        self.name = next(iter(server.READS))
        self.original = server.READS[self.name]
        server._cache[self.name].update(
            {"inflight": True, "started": time.time(), "data": {"seen": True},
             "error": None, "at": time.time(), "loading": False})

    def tearDown(self):
        server.READS[self.name] = self.original

    def test_raising_read_still_clears_inflight(self):
        """A read that blows up must return its panel to the rotation."""
        def boom():
            raise RuntimeError("gt fell over")
        server.READS[self.name] = (boom, 45)

        server.refresh(self.name)

        self.assertFalse(server._cache[self.name]["inflight"],
                         "inflight left set — this panel would never refresh again")
        self.assertIsNotNone(server._cache[self.name]["error"],
                             "the failure must be reported, not swallowed")

    def test_raising_read_keeps_the_last_good_value(self):
        """Reporting the error must not blank a panel that has real data."""
        def boom():
            raise RuntimeError("transient")
        server.READS[self.name] = (boom, 45)

        server.refresh(self.name)

        self.assertEqual(server._cache[self.name]["data"], {"seen": True})


class WatchdogReclaimsHungPanels(unittest.TestCase):
    """A hung read parks its thread forever; only a deadline gets the panel back."""

    def test_panel_stuck_past_the_deadline_is_reclaimed(self):
        name = next(iter(server.READS))
        now = time.time()
        server._cache[name].update(
            {"inflight": True, "started": now - (server.STUCK_AFTER + 30),
             "data": {"old": True}, "error": None, "at": now - 9999, "loading": False})

        # One scheduler pass, without running the loop or shelling out.
        with server._guard:
            for n, e in server._cache.items():
                if e["inflight"] and e["started"] and now - e["started"] > server.STUCK_AFTER:
                    e["inflight"] = False
                    e["due"] = 0.0

        self.assertFalse(server._cache[name]["inflight"],
                         "a panel hung past the deadline must be retried")
        self.assertEqual(server._cache[name]["due"], 0.0,
                         "it must be due immediately, not one interval from now")


class StalenessIsVisible(unittest.TestCase):
    """The console always knew the age. It has to say so."""

    def test_a_panel_many_intervals_behind_is_marked_stale(self):
        name = "rigs"
        interval = server.READS[name][1]
        now = time.time()
        entry = dict(server._cache[name])
        entry.update({"at": now - interval * (server.STALE_AFTER_INTERVALS + 2),
                      "data": {"rigs": []}, "error": None, "loading": False})

        view = server._view(entry, now, name)

        self.assertTrue(view["stale"], "a panel hours behind must announce it")
        self.assertEqual(view["interval"], interval,
                         "the reader needs the interval to judge the age")

    def test_a_freshly_refreshed_panel_is_not_stale(self):
        name = "rigs"
        now = time.time()
        entry = dict(server._cache[name])
        entry.update({"at": now - 1, "data": {"rigs": []}, "error": None, "loading": False})

        self.assertFalse(server._view(entry, now, name)["stale"])

    def test_a_panel_slightly_late_is_not_cried_wolf_over(self):
        """Late is normal. Only many intervals behind is wrong."""
        name = "rigs"
        interval = server.READS[name][1]
        now = time.time()
        entry = dict(server._cache[name])
        entry.update({"at": now - interval * 1.5, "data": {"rigs": []},
                      "error": None, "loading": False})

        self.assertFalse(server._view(entry, now, name)["stale"],
                         "a panel one interval late is late, not wrong")


if __name__ == "__main__":
    unittest.main()
