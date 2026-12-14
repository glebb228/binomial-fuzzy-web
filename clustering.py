"""Расстояние Жаккара и агломерация с полной связью."""

import heapq
import math
from dataclasses import dataclass


def distance(a, b):
    """Расстояние между таблицами; принадлежность отсутствующих точек равна 0."""
    intersection = 0.0
    union = 0.0
    for x in a.points.keys() | b.points.keys():
        left = a.points.get(x, 0)
        right = b.points.get(x, 0)
        intersection += min(left, right)
        union += max(left, right)
    return 1.0 - intersection / union


@dataclass(frozen=True)
class Merge:
    left: int
    right: int
    joined: int
    distance: float
    size: int


@dataclass(frozen=True)
class Partition:
    groups: list[list[int]]
    diameters: list[float]
    merges: list[Merge]


@dataclass(frozen=True)
class Hierarchy:
    distances: list[list[float]]
    merges: list[Merge]

    def partition(self, *, k=None, threshold=None):
        """Разрез дерева: оставить k групп либо принять слияния до порога."""
        n = len(self.distances)
        if (k is None) == (threshold is None):
            raise ValueError('Укажите ровно один параметр: число групп или порог.')
        if k is not None and (type(k) is not int or not 1 <= k <= n):
            raise ValueError(f'Число групп должно быть целым от 1 до {n}.')
        if threshold is not None and (
            type(threshold) not in (int, float)
            or not math.isfinite(threshold)
            or not 0 <= threshold <= 1
        ):
            raise ValueError('Порог расстояния должен быть от 0 до 1.')

        members = {i: [i] for i in range(n)}
        accepted = []
        for merge in self.merges:
            if len(members) == k or (threshold is not None and merge.distance > threshold):
                break
            members[merge.joined] = members.pop(merge.left) + members.pop(merge.right)
            accepted.append(merge)

        groups = sorted(sorted(group) for group in members.values())
        diameters = [self.diameter(group) for group in groups]
        return Partition(groups, diameters, accepted)

    def diameter(self, group):
        """Диаметр — наибольшее исходное расстояние внутри группы."""
        return max(
            (self.distances[i][j] for position, i in enumerate(group) for j in group[position + 1:]),
            default=0.0,
        )


def build_hierarchy(values):
    """Вычисляет пары и строит последовательность слияний один раз."""
    if not values:
        raise ValueError('Сначала создайте набор величин.')
    n = len(values)
    distances = [[0.0] * n for _ in range(n)]
    # Рабочие расстояния между группами. Идентификаторы 0..n-1 относятся
    # к отдельным объектам, с n начинаются группы, полученные слиянием.
    between = [{} for _ in range(2 * n - 1)]
    candidates = []
    for i, a in enumerate(values):
        for j in range(i + 1, n):
            d = distance(a, values[j])
            distances[i][j] = distances[j][i] = d
            between[i][j] = between[j][i] = d
            candidates.append((d, i, j))

    # Куча всегда выдаёт ближайшую пару; равенства разрешаются по индексам.
    heapq.heapify(candidates)
    active = {i: 1 for i in range(n)}
    merges = []
    while len(active) > 1:
        d, i, j = heapq.heappop(candidates)
        if i not in active or j not in active:
            continue
        joined = n + len(merges)
        size = active.pop(i) + active.pop(j)
        merges.append(Merge(i, j, joined, d, size))
        for other in active:
            # Расстояние между группами задаёт самая далёкая пара.
            new_distance = max(between[i][other], between[j][other])
            between[joined][other] = between[other][joined] = new_distance
            heapq.heappush(candidates, (new_distance, other, joined))
        active[joined] = size

    return Hierarchy(distances, merges)


def cluster(values, k=None, threshold=None):
    """Возвращает только списки индексов для разбиения по полной связи."""
    return build_hierarchy(values).partition(k=k, threshold=threshold).groups
