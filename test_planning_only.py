"""The safety property, asserted rather than promised.

server.py's plan-respond note requires that a review must never become an
implementation (hq-y1te's failure). Before 2026-08-12 that held because this
module started nothing at all — which is also why an operator's review reached a
coordinator and stopped (hq-56kp).

It now starts work, so the guarantee has to be enforced instead of implied.
"""
import unittest
import respond

# A `queue` panel from a town that can dispatch — the state every test below is about
# something OTHER than. The parked town's own answers are in test_parked_town.py.
CAN_DISPATCH = {"stops": []}


class OnlyPlanningWorkCanStart(unittest.TestCase):
    def test_the_startable_set_is_exactly_two_things(self):
        """Anything added here must be review_only. The test exists to make adding
        something else a deliberate act with a failing test attached."""
        self.assertEqual(respond.DOG_PLUGIN, "plan-review-response")
        self.assertEqual(respond.RIG_FORMULA, "mol-plan-revise")

    def test_town_beads_take_the_dog_path(self):
        """A town bead cannot be slung: gt sling --on fails with 'cannot resolve rig'
        because town beads have no rig and therefore no polecat."""
        for rig in ("town", "hq", ""):
            got, err = respond._start_planning_work(rig, "hq-56kp", "coordinator", CAN_DISPATCH,
                                                    demo=True)
            self.assertIsNone(err)
            self.assertIn("demo", got)

    def test_demo_starts_nothing(self):
        got, err = respond._start_planning_work("gastown", "gtf-1", "witness", CAN_DISPATCH,
                                              demo=True)
        self.assertIsNone(err)
        self.assertIn("demo", got)

    def test_a_failure_to_start_is_not_fatal(self):
        """The notes are already on the bead. Losing the START must not lose the
        REVIEW — that would be the failure this whole path exists to prevent."""
        got, err = respond._start_planning_work(
            "no-such-rig-xyz", "no-such-bead-xyz", "witness", CAN_DISPATCH, demo=False)
        self.assertIsNone(got)
        self.assertIsNotNone(err, "a failed start must report, not raise")


if __name__ == "__main__":
    unittest.main()
