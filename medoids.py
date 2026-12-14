"""Детерминированный PAM на матрице расстояний между функциями принадлежности."""

from dataclasses import dataclass
import math


@dataclass(frozen=True)
class MedoidResult:
    groups: list[list[int]]
    medoids: list[int]
    diameters: list[float]
    objective: float
    silhouette: float | None
    iterations: int
    converged: bool


def build_distance_matrix(values):
    """Вычисляет евклидово расстояние на объединении носителей каждой пары."""
    tables = [value.points for value in values]
    matrix = [[0.0] * len(tables) for _ in tables]
    for i, a in enumerate(tables):
        for j in range(i + 1, len(tables)):
            b = tables[j]
            differences = (a.get(x, 0.0) - b.get(x, 0.0) for x in a.keys() | b.keys())
            distance = math.sqrt(math.fsum(delta * delta for delta in differences))
            matrix[i][j] = matrix[j][i] = distance
    return matrix


def _build(matrix, k):
    """Постепенно добавляет объект, который сильнее всех снижает сумму расстояний."""
    n = len(matrix)
    first = min(range(n), key=lambda i: (math.fsum(matrix[i]), i))
    medoids = [first]
    nearest = list(matrix[first])
    unused = set(range(n)) - {first}
    while len(medoids) < k:
        def score(candidate):
            gain = math.fsum(max(0.0, old - new)
                             for old, new in zip(nearest, matrix[candidate]))
            return -gain, candidate

        chosen = min(unused, key=score)
        medoids.append(chosen)
        unused.remove(chosen)
        nearest = [min(old, new) for old, new in zip(nearest, matrix[chosen])]
    return sorted(medoids)


def _assign(matrix, medoids):
    """Возвращает владельца, ближайшее и второе по величине расстояния."""
    owners, nearest, second = [], [], []
    for i, distances in enumerate(matrix):
        # Если все расстояния равны, медоид представляет хотя бы себя.
        order = sorted(medoids, key=lambda medoid: (distances[medoid], medoid != i, medoid))
        owners.append(order[0])
        nearest.append(distances[order[0]])
        second.append(distances[order[1]] if len(order) > 1 else math.inf)
    return owners, nearest, second


def _best_swap(matrix, medoids, owners, nearest, second):
    positions = {medoid: j for j, medoid in enumerate(medoids)}
    blocks = [positions[owner] for owner in owners]
    best = None
    best_delta = -1e-12  # Игнорируем шум округления около нуля.
    for candidate, distances in enumerate(matrix):
        if candidate in positions:
            continue
        additions = 0.0
        removal_cost = [0.0] * len(medoids)
        for group, old, other, new in zip(blocks, nearest, second, distances):
            with_candidate = min(old, new)
            additions += with_candidate - old
            # При удалении ближайшего медоида остаётся второй либо новый кандидат.
            removal_cost[group] += min(other, new) - with_candidate
        for medoid, cost in zip(medoids, removal_cost):
            delta = additions + cost
            if delta < best_delta:
                best_delta = delta
                best = medoid, candidate
    return best


def _silhouette(matrix, groups):
    n = len(matrix)
    if not 1 < len(groups) < n:
        return None
    scores = []
    for index, group in enumerate(groups):
        if len(group) == 1:
            scores.append(0.0)
            continue
        neighbors = [other for j, other in enumerate(groups) if j != index]
        for i in group:
            row = matrix[i]
            own = math.fsum(row[j] for j in group) / (len(group) - 1)
            outside = min(math.fsum(row[j] for j in other) / len(other) for other in neighbors)
            scale = max(own, outside)
            scores.append((outside - own) / scale if scale else 0.0)
    return math.fsum(scores) / n


def pam(matrix, k, max_iter=100):
    """BUILD и лучшая одиночная замена до локального минимума либо лимита.

    Поддерживает 1 ≤ k ≤ размер набора. Один объект входит в каждую группу
    как её медоид. Сумма расстояний считается до выбранных представителей.
    """
    n = len(matrix)
    if type(k) is not int or not 1 <= k <= n:
        raise ValueError('Число групп должно быть целым от 1 до размера набора.')
    if type(max_iter) is not int or max_iter <= 0:
        raise ValueError('Лимит итераций должен быть положительным целым.')
    if any(len(row) != n for row in matrix):
        raise ValueError('Матрица расстояний должна быть квадратной.')
    for i, row in enumerate(matrix):
        if row[i] != 0 or any(not math.isfinite(value) or value < 0 or value != matrix[j][i]
                              for j, value in enumerate(row)):
            raise ValueError('Нужны конечные симметричные расстояния и нули на диагонали.')

    medoids = _build(matrix, k) if k < n else list(range(n))
    iterations = 0
    owners, nearest, second = _assign(matrix, medoids)
    replacement = _best_swap(matrix, medoids, owners, nearest, second)
    while replacement is not None and iterations < max_iter:
        removed, added = replacement
        medoids = sorted(added if medoid == removed else medoid for medoid in medoids)
        iterations += 1
        owners, nearest, second = _assign(matrix, medoids)
        replacement = _best_swap(matrix, medoids, owners, nearest, second)

    membership = {medoid: [] for medoid in medoids}
    for i, owner in enumerate(owners):
        membership[owner].append(i)
    groups = list(membership.values())
    diameters = [max((matrix[i][j] for i in group for j in group if i < j), default=0.0)
                 for group in groups]
    return MedoidResult(groups, medoids, diameters, math.fsum(nearest),
                        _silhouette(matrix, groups), iterations, replacement is None)
