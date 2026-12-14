import math
from types import SimpleNamespace
import unittest

from medoids import build_distance_matrix, pam


class MedoidsTests(unittest.TestCase):
    def test_euclidean_distance_uses_union_of_supports(self):
        a = SimpleNamespace(points={0: 1.0, 3: 0.5})
        b = SimpleNamespace(points={3: 0.75, 4: 1.0})
        expected = math.sqrt(2.0625)
        distance = build_distance_matrix([a, b])
        self.assertEqual(distance, [[0.0, expected], [expected, 0.0]])

    def test_swapping_reaches_local_minimum_and_keeps_real_medoid(self):
        # Several points in a row make BUILD pick the centre first. A swap
        # improves the solution by moving that representative out of the middle.
        points = [0, 0, 1, 3, 5, 6, 6]
        matrix = [[abs(x - y) for y in points] for x in points]
        result = pam(matrix, 2)
        self.assertTrue(result.converged)
        self.assertGreater(result.iterations, 0)
        self.assertEqual(result.objective, 5)
        self.assertEqual(sorted(i for group in result.groups for i in group), list(range(len(points))))
        for medoid, group in zip(result.medoids, result.groups):
            self.assertIn(medoid, group)
        for medoid in result.medoids:
            for candidate in set(range(len(points))) - set(result.medoids):
                swapped = (set(result.medoids) - {medoid}) | {candidate}
                cost = sum(min(row[j] for j in swapped) for row in matrix)
                self.assertGreaterEqual(cost, result.objective)
        self.assertGreater(result.silhouette, 0.5)

    def test_duplicates_and_undefined_silhouette(self):
        identical = [[0.0] * 4 for _ in range(4)]
        self.assertEqual(pam(identical, 2).groups, [[0, 2, 3], [1]])
        self.assertIsNone(pam(identical, 1).silhouette)
        self.assertIsNone(pam(identical, 4).silhouette)
        self.assertEqual(pam(identical, 2).silhouette, 0.0)


if __name__ == '__main__':
    unittest.main()
