import unittest

from fuzzy import alpha_cut, binomial, calculate, comparison_degrees, generate


class BinomialTests(unittest.TestCase):
    def test_normalization_and_two_modes(self):
        value = binomial(3, .5)
        self.assertEqual(value.points, {0: 1/3, 1: 1, 2: 1, 3: 1/3})
        self.assertEqual(value.core(), [1, 2])
        self.assertAlmostEqual(value.centroid(), 1.5)
        self.assertEqual(alpha_cut(value, .5), {'first': 1, 'last': 2, 'count': 2,
                                               'width': 1, 'midpoint': 1.5, 'area': 1.0})
        self.assertEqual(alpha_cut(value, 1)['count'], 2)
        self.assertEqual(alpha_cut(value, 1)['area'], 0)
        self.assertEqual(binomial(4, .2).core(), [0, 1])

    def test_endpoints_and_max_min_division(self):
        zero = binomial(3, 0)
        three = binomial(3, 1)
        self.assertEqual(zero.points, {0: 1.0})
        self.assertEqual(three.points, {3: 1.0})
        self.assertEqual(calculate(three, binomial(1, .2), '/').points, {3.0: .25})
        self.assertEqual(calculate(three, three, '/').points, {1.0: 1.0})
        with self.assertRaises(ValueError):
            calculate(three, zero, '/')
        self.assertEqual(comparison_degrees(zero, three), {
            'possibility_a_leq_b': 1, 'necessity_a_leq_b': 1,
            'possibility_b_leq_a': 0, 'necessity_b_leq_a': 0,
        })

    def test_generation_bounds_and_repeatability(self):
        kwargs = {'count': 100, 'seed': 42, 'n_range': (3, 7), 'p_range': (.2, .4)}
        generated = generate(**kwargs)
        self.assertEqual(generated, generate(**kwargs))
        self.assertTrue(all(3 <= value.n <= 7 and .2 <= value.p <= .4 for value in generated))
        with self.assertRaises(ValueError):
            generate(n_range=(7, 3))
