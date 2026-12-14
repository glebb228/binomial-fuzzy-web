"""Конечные нечёткие величины и биномиальная функция принадлежности."""

from dataclasses import dataclass
from decimal import Decimal, localcontext
import math
import random


@dataclass
class FuzzyValue:
    """Имя, таблица принадлежности и параметры исходной биномиальной формы."""

    name: str
    points: dict
    n: int | None = None
    p: float | None = None

    def __post_init__(self):
        self.points = dict(self.points)
        if not self.points:
            raise ValueError('Нечёткая величина не может быть пустой.')
        for x, mu in self.points.items():
            if not math.isfinite(x) or not math.isfinite(mu) or not 0 < mu <= 1:
                raise ValueError('Ожидаются конечные x и степени принадлежности 0 < μ ≤ 1.')

    def centroid(self):
        return math.fsum(x * mu for x, mu in self.points.items()) / math.fsum(self.points.values())

    def core(self):
        return sorted(x for x, mu in self.points.items() if mu == 1)


def binomial(n, p, name='A'):
    """Нормировать P(X=k) на максимум по k из {0, ..., n}."""
    if type(n) is not int or not 1 <= n <= 200:
        raise ValueError('Число испытаний n должно быть целым от 1 до 200.')
    if type(p) not in (int, float) or not math.isfinite(p) or not 0 <= p <= 1:
        raise ValueError('Вероятность p должна быть от 0 до 1.')
    if p == 0:
        return FuzzyValue(name, {0: 1.0}, n=n, p=p)
    if p == 1:
        return FuzzyValue(name, {n: 1.0}, n=n, p=p)

    # Считаем веса до преобразования в float: маленькие вероятности не мешают
    # нормировке, а симметричные значения при p=0.5 сохраняют обе моды.
    with localcontext() as context:
        context.prec = 48
        probability = Decimal(str(p))
        failure = 1 - probability
        weights = [math.comb(n, k) * probability**k * failure**(n-k) for k in range(n + 1)]
        peak = max(weights)
        points = {k: float(weight / peak) for k, weight in enumerate(weights)}
    return FuzzyValue(name, {k: mu for k, mu in points.items() if mu > 0}, n=n, p=p)


def alpha_cut(value, alpha):
    """Границы, ширина и высота столбиков выше уровня α."""
    if not math.isfinite(alpha) or not 0 < alpha <= 1:
        raise ValueError('Уровень α должен быть больше 0 и не больше 1.')
    active = [(x, mu) for x, mu in value.points.items() if mu >= alpha]
    if not active:
        return None
    first = min(x for x, _ in active)
    last = max(x for x, _ in active)
    integer_support = all(float(x).is_integer() for x in value.points)
    area = math.fsum(mu - alpha for _, mu in active) if integer_support else None
    return {'first': first, 'last': last, 'count': len(active), 'width': last-first,
            'midpoint': (first+last)/2, 'area': area}


def calculate(a, b, operation):
    """Расширение Заде с максимумом по всем парам для каждого результата."""
    if operation not in ('+', '-', '*', '/'):
        raise ValueError('Неизвестная операция.')

    right_points = list(b.points.items())
    if operation == '/':
        right_points = [(y, mu) for y, mu in right_points if y != 0]
        if not right_points:
            raise ValueError('Деление невозможно. У знаменателя осталась только точка 0.')
    result = {}
    for x, mx in a.points.items():
        for y, my in right_points:
            if operation == '+':
                z = x + y
            elif operation == '-':
                z = x - y
            elif operation == '*':
                z = x * y
            else:
                z = round(x / y, 12)
            result[z] = max(result.get(z, 0), min(mx, my))
    return FuzzyValue(f'({a.name} {operation} {b.name})', result)


def compare(a, b):
    """Знак сравнения по центру тяжести."""
    ca, cb = a.centroid(), b.centroid()
    if math.isclose(ca, cb, rel_tol=1e-9, abs_tol=1e-9):
        return '='
    return '<' if ca < cb else '>'


def comparison_degrees(a, b):
    """Степени возможности и необходимости для двух направлений сравнения."""
    possible_le = possible_ge = possible_lt = possible_gt = 0.0
    for x, mx in a.points.items():
        for y, my in b.points.items():
            degree = min(mx, my)
            if x <= y:
                possible_le = max(possible_le, degree)
            if x >= y:
                possible_ge = max(possible_ge, degree)
            if x < y:
                possible_lt = max(possible_lt, degree)
            if x > y:
                possible_gt = max(possible_gt, degree)
    return {
        'possibility_a_leq_b': possible_le, 'necessity_a_leq_b': 1 - possible_gt,
        'possibility_b_leq_a': possible_ge, 'necessity_b_leq_a': 1 - possible_lt,
    }


def generate(count=150, seed=42, n_range=(5, 20), p_range=(.1, .9)):
    """Создать набор таблиц, выбирая n и p отдельно для каждой величины."""
    if type(count) is not int or not 100 <= count <= 300:
        raise ValueError('Количество должно быть целым от 100 до 300.')
    n_min, n_max = n_range
    p_min, p_max = p_range
    if type(n_min) is not int or type(n_max) is not int or not 1 <= n_min <= n_max <= 200:
        raise ValueError('Границы n должны быть целыми от 1 до 200, минимум не больше максимума.')
    if not 0 <= p_min <= p_max <= 1:
        raise ValueError('Границы p должны быть от 0 до 1, минимум не больше максимума.')

    rng = random.Random(seed)
    return [binomial(rng.randint(n_min, n_max), rng.uniform(p_min, p_max), f'G{i + 1}')
            for i in range(count)]
