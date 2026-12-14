import unittest

from clustering import build_hierarchy, distance
from fuzzy import FuzzyValue, generate


class HierarchyTests(unittest.TestCase):
    def test_complete_link_prevents_threshold_chain(self):
        # A–B ≈ .111, B–C = .1, A–C = .2.
        values = [FuzzyValue(name, {1: 1.0, 2: mu})
                  for name, mu in zip('ABC', (0.6, 0.8, 1.0))]
        complete = build_hierarchy(values)
        complete_cut = complete.partition(threshold=0.12)
        self.assertEqual(complete_cut.groups, [[0], [1, 2]])
        self.assertAlmostEqual(complete_cut.diameters[1], 0.1)
        self.assertEqual(complete.partition(k=2).groups, complete_cut.groups)
        self.assertEqual(complete.partition(k=3).merges, [])
        self.assertAlmostEqual(complete.merges[-1].distance, 0.2)

    def test_threshold_includes_boundary_and_identical_tables(self):
        values = [FuzzyValue('A', {1: 1.0}), FuzzyValue('B', {1: 1.0, 2: 1.0}),
                  FuzzyValue('C', {1: 1.0})]
        hierarchy = build_hierarchy(values)
        self.assertEqual(hierarchy.partition(threshold=0.0).groups, [[0, 2], [1]])
        self.assertEqual(hierarchy.partition(threshold=0.5).groups, [[0, 1, 2]])
        self.assertEqual(hierarchy.partition(threshold=0.5).diameters, [0.5])

    def test_reuses_full_hierarchy_for_generated_data(self):
        values = generate(100, seed=42)
        hierarchy = build_hierarchy(values)
        self.assertEqual(len(hierarchy.merges), 99)
        self.assertEqual(len(hierarchy.partition(k=5).groups), 5)
        threshold = 0.08
        result = hierarchy.partition(threshold=threshold)
        self.assertEqual(sorted(i for group in result.groups for i in group), list(range(100)))
        for group, diameter in zip(result.groups, result.diameters):
            expected = max(
                (distance(values[i], values[j]) for i in group for j in group),
                default=0.0,
            )
            self.assertEqual(diameter, expected)
            self.assertLessEqual(diameter, threshold)


if __name__ == '__main__':
    unittest.main()
