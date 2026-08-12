"""A write that cannot take effect is not offered — asserted rather than promised.

gc-5x4's fifth defect: with dispatch paused, pressing Approve & dispatch recorded an
approval, ran `gt sling`, watched it queue a bead nothing was draining, and reported
success. The operator had approved a plan and put an agent on nothing.

That behaviour was read out of the fork's own source before anything was changed, and
NOTHING HERE SLINGS ANYTHING — which is the bead's own acceptance criterion. Every test
below returns before the first subprocess: the refusals are decided from the `queue`
panel the console drew, several checks ahead of any `bd` or `gt` call.

The chain being asserted:

    gt status ─ daemon.running ─┐
                                ├─> queued.stops() ─> panel["stops"] ─┬─> the page
    gt scheduler status ─ paused┘        (queued.py)                  ├─> dispatch.py
                                                                      └─> respond.py

One list, three readers. The point of the tests is that the last two read it rather than
deciding it again, because a front end that hides a button the server would have taken —
or draws one it would refuse — is the same defect pointed the other way.
"""
import unittest

import demo
import dispatch
import queued
import respond

PAUSED_AND_DOWN = demo.fixtures(parked=True)["queue"]
HEALTHY = demo.fixtures()["queue"]


class BothStopsAreVisible(unittest.TestCase):
    """Defect 3. The town was stopped twice over and the console reported the milder
    one — which is also the reversible one."""

    def test_a_town_stopped_twice_names_both(self):
        got = [s["key"] for s in queued.stops(True, False, 4)]
        self.assertEqual(got, ["paused", "no-daemon"])

    def test_the_worse_stop_decides_how_it_is_drawn(self):
        """`paused` is grey — a pause is a decision. A stopped daemon is not, and a town
        that is both must not be drawn as the milder of the two."""
        state, _headline, reason = queued._verdict(
            queued.stops(True, False, 4), {"free": 4, "max": 4}, 5, 5)
        self.assertEqual(state, "no-daemon")
        self.assertIn("paused", reason)
        self.assertIn("daemon", reason)

    def test_each_stop_carries_the_command_that_clears_it(self):
        for stop in queued.stops(True, False, 4):
            self.assertTrue(stop["fix"].startswith("gt "), stop)

    def test_direct_dispatch_has_neither_stop(self):
        """max_polecats <= 0 is gt's spelling of "deferred dispatch is off"
        (sling_schedule.go shouldDeferDispatch). A sling then spawns the polecat itself
        and never touches the scheduler, so neither of these stops it — and a gate that
        fired here would refuse a press that would have worked."""
        for cap_max in (0, -1):
            self.assertEqual(queued.stops(True, False, cap_max), [])

    def test_a_running_town_has_no_stops(self):
        self.assertEqual(queued.stops(False, True, 4), [])


class TheDispatchWriteRefuses(unittest.TestCase):
    """Defect 5, on the write that starts an agent. dispatch.blocked() is reached before
    the gate, before the re-read and before any `bd` call, so a refusal here means no
    approval was recorded either — which is the half that would have outlived the
    dispatch that never happened."""

    def test_a_parked_town_is_a_wall(self):
        refusal, unknown = dispatch.blocked(PAUSED_AND_DOWN)
        self.assertFalse(unknown)
        self.assertIn("paused", refusal)
        self.assertIn("the daemon is not running", refusal)
        self.assertIn("gt scheduler resume", refusal)

    def test_a_running_town_is_not(self):
        self.assertEqual(dispatch.blocked(HEALTHY), ("", ""))

    def test_an_unread_queue_is_a_question_and_not_a_wall(self):
        """Ignorance is not a stop. One failed read may not close the only dispatch path
        in the console — it becomes a reason that has to be pressed through, with the
        words on screen (guard 4's mechanism)."""
        for panel in (None, {}, {"stops": "no"}):
            refusal, unknown = dispatch.blocked(panel)
            self.assertEqual(refusal, "")
            self.assertTrue(unknown)


class TheResponseWriteReportsInstead(unittest.TestCase):
    """Defect 5 on the path that did not exist when the bead was written. respond.py's
    contract is that a failure to START must never lose the REVIEW, so this one reports
    the stop rather than refusing the whole response."""

    def test_a_parked_town_does_not_start_a_rig_revision(self):
        got, err = respond._start_planning_work(
            "billing_api", "ba-34", "witness", PAUSED_AND_DOWN, demo=False)
        self.assertIsNone(got, "nothing may be claimed as started")
        self.assertIn("paused", err)
        self.assertIn("gt scheduler resume", err)

    def test_the_review_is_still_said_to_be_safe(self):
        _got, err = respond._start_planning_work(
            "billing_api", "ba-34", "witness", PAUSED_AND_DOWN, demo=False)
        self.assertIn("recorded", err)

    def test_a_dog_is_not_held_by_a_paused_scheduler(self):
        """gt's own comment at sling.go:487: dogs "are a self-managed pool owned by the
        Deacon, not rig polecat slots, and therefore don't participate in the capacity
        scheduler". Refusing one would be inventing a stop. It still returns the demo
        answer rather than running anything."""
        for rig in ("town", "hq", ""):
            got, err = respond._start_planning_work(
                rig, "hq-1", "coordinator", PAUSED_AND_DOWN, demo=True)
            self.assertIsNone(err)
            self.assertIn("demo", got)


class TheFixtureIsAParkedTown(unittest.TestCase):
    """Acceptance 6: this bug exists because the parked case was never viewed, so the
    parked case has to be viewable. `python3 server.py --demo --parked`."""

    def test_the_daemon_is_stopped_and_carries_no_pid(self):
        status = demo.fixtures(parked=True)["status"]
        self.assertFalse(status["daemon"]["running"])
        self.assertNotIn("pid", status["daemon"])

    def test_the_registry_still_counts_what_is_not_running(self):
        """Defect 4's shape: the identities do not go away when the sessions do, which
        is exactly why a count of them may not be drawn as a count of live agents."""
        parked = demo.fixtures(parked=True)
        self.assertEqual(parked["status"]["summary"]["polecat_count"], 4)
        polecats = [a for rig in parked["status"]["rigs"]
                    for a in rig["agents"] if a["role"] == "polecat"]
        self.assertEqual(len(polecats), 4)
        self.assertEqual([a for a in polecats if a["running"]], [])

    def test_the_healthy_fixture_is_untouched(self):
        self.assertTrue(demo.fixtures()["status"]["daemon"]["running"])
        self.assertEqual(HEALTHY["stops"], [])


if __name__ == "__main__":
    unittest.main()
