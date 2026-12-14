"""Локальный веб-интерфейс. Запуск: python3 app.py."""
import argparse
from collections import OrderedDict
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import random
from threading import Lock, Timer
import uuid
import webbrowser

from clustering import build_hierarchy
from fuzzy import FuzzyValue, alpha_cut, binomial, calculate, compare, comparison_degrees, generate
from medoids import build_distance_matrix, pam

ROOT = Path(__file__).resolve().parent
LOG_PATH = ROOT / 'practice.jsonl'
STATIC_FILES = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/style.css': ('style.css', 'text/css; charset=utf-8'),
    '/plot.js': ('plot.js', 'text/javascript; charset=utf-8'),
    '/app.js': ('app.js', 'text/javascript; charset=utf-8'),
}


def real(value, label):
    if isinstance(value, bool):
        raise ValueError(f'{label} должно быть числом.')
    try:
        number = float(str(value).strip().replace(',', '.'))
    except (ValueError, OverflowError) as exc:
        raise ValueError(f'{label} должно быть числом.') from exc
    if not math.isfinite(number):
        raise ValueError(f'{label} должно быть конечным числом.')
    return number


def integer(value, label):
    if type(value) is int:
        return value
    if isinstance(value, str):
        try:
            return int(value)
        except ValueError:
            pass
    raise ValueError(f'{label} должно быть целым числом.')


def unit_interval(value, label, positive=False):
    number = real(value, label)
    if not 0 <= number <= 1 or (positive and number == 0):
        interval = 'больше 0 и не больше 1' if positive else 'от 0 до 1'
        raise ValueError(f'{label} должно быть {interval}.')
    return number


def serialize(value, alpha=None):
    points = sorted(value.points.items())
    return {**describe(value), 'points': points, 'core': value.core(),
            'cut': alpha_cut(value, alpha) if alpha is not None else None}


def describe(value):
    mean = value.n * value.p if value.n is not None else None
    sigma = math.sqrt(mean * (1 - value.p)) if mean is not None else None
    return {
        'name': value.name, 'centroid': value.centroid(),
        'height': max(value.points.values()), 'n': value.n, 'p': value.p,
        'mean': mean, 'sigma': sigma,
    }


class Dataset:
    def __init__(self, values, seed, subset=None):
        self.values = values
        self.seed = seed
        self.subset = subset
        self._hierarchy = None
        self._distance_matrix = None
        self.lock = Lock()

    @property
    def cut_level(self):
        if self.subset and self.subset['kind'] in ('trim', 'width'):
            return self.subset['alpha']
        return None

    def hierarchy(self):
        with self.lock:
            if self._hierarchy is None:
                self._hierarchy = build_hierarchy(self.values)
            return self._hierarchy

    def distance_matrix(self):
        with self.lock:
            if self._distance_matrix is None:
                self._distance_matrix = build_distance_matrix(self.values)
            return self._distance_matrix


class Lab:
    def __init__(self, log_path):
        self.log_path = log_path
        self.datasets = OrderedDict()
        self.dataset_lock = Lock()
        self.log_lock = Lock()

    def log(self, action, data):
        record = {'time': datetime.now().astimezone().isoformat(timespec='seconds'),
                  'action': action, 'data': data}
        with self.log_lock, self.log_path.open('a', encoding='utf-8') as file:
            file.write(json.dumps(record, ensure_ascii=False, allow_nan=False) + '\n')

    def operation(self, data, random_pair=False):
        alpha_input = data.get('alpha')
        alpha = None if alpha_input in (None, '') else unit_interval(alpha_input, 'Уровень α', positive=True)
        if random_pair:
            n_a, n_b = random.randint(5, 20), random.randint(5, 20)
            p_a, p_b = (round(random.uniform(.1, .9), 6) for _ in range(2))
        else:
            n_a, n_b = integer(data.get('n_a'), 'n для A'), integer(data.get('n_b'), 'n для B')
            p_a, p_b = unit_interval(data.get('p_a'), 'p для A'), unit_interval(data.get('p_b'), 'p для B')
        a = binomial(n_a, p_a, 'A')
        b = binomial(n_b, p_b, 'B')
        operation = 'show' if random_pair else data.get('operation', 'show')
        result = comparison = comparison_details = warning = None
        if operation == 'compare':
            comparison = compare(a, b)
            support_a = min(a.points), max(a.points)
            support_b = min(b.points), max(b.points)
            support = '=' if support_a == support_b else '<' if support_a < support_b else '>'
            comparison_details = {'distance': build_distance_matrix([a, b])[0][1],
                                  'support': support, **comparison_degrees(a, b)}
        elif operation != 'show':
            result = serialize(calculate(a, b, operation), alpha)
            if operation == '/' and 0 in b.points:
                warning = 'В делении учтены пары с ненулевым значением знаменателя.'
        response = {
            'n_a': n_a, 'p_a': p_a, 'n_b': n_b, 'p_b': p_b, 'alpha': alpha,
            'a': serialize(a, alpha), 'b': serialize(b, alpha),
            'result': result, 'comparison': comparison, 'comparison_details': comparison_details,
            'warning': warning,
        }
        self.log('случайные A и B' if random_pair else f'операции: {operation}', response)
        return response

    def generate_dataset(self, data):
        count = integer(data.get('count'), 'Количество величин')
        seed_input = data.get('seed')
        seed = random.SystemRandom().randrange(2**32) if seed_input in ('', None) else integer(seed_input, 'Seed')
        if not -(2**53-1) <= seed <= 2**53-1:
            raise ValueError('Seed должен быть целым числом по модулю не больше 2⁵³ − 1.')
        n_range = (integer(data.get('n_min', 5), 'Минимальное n'), integer(data.get('n_max', 20), 'Максимальное n'))
        p_range = (unit_interval(data.get('p_min', .1), 'Минимальное p'),
                   unit_interval(data.get('p_max', .9), 'Максимальное p'))
        values = generate(count, seed, n_range, p_range)
        return self.register_dataset(values, seed, 'создание набора', parameters={'n_range': n_range, 'p_range': p_range})

    def register_dataset(self, values, seed, action, subset=None, source_id=None, parameters=None):
        dataset_id = uuid.uuid4().hex
        dataset = Dataset(values, seed, subset)
        cut_level = dataset.cut_level
        record = {'seed': seed, 'dataset_id': dataset_id, 'values': [serialize(value, cut_level) for value in values]}
        if parameters is not None:
            record.update(parameters=parameters)
        if subset is not None:
            record.update(subset=subset, source_id=source_id)
        self.log(action, record)
        with self.dataset_lock:
            self.datasets[dataset_id] = dataset
            if len(self.datasets) > 8:
                self.datasets.popitem(last=False)
        response = {
            'dataset_id': dataset_id, 'seed': seed,
            'values': [describe(value) for value in values],
        }
        if subset is not None:
            response['subset'] = subset
            if subset['kind'] == 'members':
                for item, value in zip(response['values'], values):
                    item['membership'] = value.points[subset['x']]
            if cut_level is not None:
                for item, saved in zip(response['values'], record['values']):
                    item['cut'] = saved['cut']
                    if subset['kind'] == 'width':
                        maximum = subset['max_width']
                        item['relative_width'] = saved['cut']['width'] / maximum if maximum else 1.0
        return response

    def make_subset(self, data):
        source = self.get_dataset(data)
        alpha = unit_interval(data.get('alpha'), 'Уровень принадлежности α', positive=True)
        kind = data.get('kind', 'members')
        x = None
        subset = {'kind': kind, 'alpha': alpha, 'source_count': len(source.values)}
        if kind == 'members':
            x = integer(data.get('x'), 'Значение x')
            if not 0 <= x <= 200:
                raise ValueError('Число успехов должно быть целым от 0 до 200.')
            # Уровень больше нуля, поэтому отсутствующие точки не проходят.
            values = [value for value in source.values if value.points.get(x, 0) >= alpha]
        elif kind in ('trim', 'width'):
            candidates = [(value, alpha_cut(value, alpha)) for value in source.values]
            candidates = [(value, cut) for value, cut in candidates if cut]
            if kind == 'width':
                min_width = unit_interval(data.get('width_level'), 'Порог относительной ширины α₂')
                max_width = max((cut['width'] for _, cut in candidates), default=0)
                subset.update(width_level=min_width, max_width=max_width)
                candidates = [(value, cut) for value, cut in candidates
                              if (cut['width'] / max_width if max_width else 1.0) >= min_width]
            values = []
            for value, _ in candidates:
                retained = {x: mu for x, mu in value.points.items() if mu >= alpha}
                values.append(FuzzyValue(value.name, retained, n=value.n, p=value.p))
        else:
            raise ValueError('Выберите способ построения подмножества.')
        subset['x'] = x
        return self.register_dataset(values, source.seed, 'подмножество по α', subset, data['dataset_id'])

    def get_dataset(self, data):
        dataset_id = data.get('dataset_id')
        with self.dataset_lock:
            if not isinstance(dataset_id, str) or dataset_id not in self.datasets:
                raise ValueError('Набор недоступен. Создайте новый набор.')
            self.datasets.move_to_end(dataset_id)
            return self.datasets[dataset_id]

    def cluster_dataset(self, data):
        dataset = self.get_dataset(data)
        mode = data.get('mode')
        if mode not in ('k', 'threshold'):
            raise ValueError('Выберите режим кластеризации.')
        if not dataset.values:
            raise ValueError('Пустое подмножество. Выберите хотя бы одну величину.')
        if mode == 'k':
            k = integer(data.get('k'), 'Количество групп')
            max_k = min(20, len(dataset.values))
            if not 1 <= k <= max_k:
                raise ValueError(f'Количество групп должно быть от 1 до {max_k}.')
            if data.get('metric', 'euclidean') != 'euclidean':
                raise ValueError('K-медоиды используют евклидово расстояние.')
            fit = pam(dataset.distance_matrix(), k)
            response = self.partition_response(fit.groups, fit.diameters, len(dataset.values))
            response.update(mode=mode, linkage='medoids', metric='euclidean', k=k, medoids=fit.medoids,
                            objective=fit.objective, silhouette=fit.silhouette, iterations=fit.iterations,
                            converged=fit.converged, history=[], profile=[])
            self.log('кластеризация', {'dataset_id': data['dataset_id'], 'seed': dataset.seed, **response})
            return response
        threshold = unit_interval(data.get('threshold'), 'Порог расстояния')
        hierarchy = dataset.hierarchy()
        profile = []
        for tick in range(21):
            level = tick / 20
            count = len(dataset.values) - sum(m.distance <= level for m in hierarchy.merges)
            profile.append({'level': level, 'count': count})
        partition = hierarchy.partition(threshold=threshold)
        history = [
            {'left': merge.left, 'right': merge.right, 'joined': merge.joined,
             'distance': merge.distance, 'size': merge.size}
            for merge in partition.merges
        ]
        response = self.partition_response(partition.groups, partition.diameters, len(dataset.values))
        response.update(mode=mode, linkage='complete', metric='jaccard', threshold=threshold,
                        merges=len(history), history=history, profile=profile)
        self.log('кластеризация', {'dataset_id': data['dataset_id'], 'seed': dataset.seed, **response})
        return response

    @staticmethod
    def partition_response(groups, diameters, count):
        labels = [0] * count
        for group_id, group in enumerate(groups):
            for index in group:
                labels[index] = group_id
        return {'groups': groups, 'labels': labels, 'sizes': [len(group) for group in groups],
                'diameters': diameters, 'max_diameter': max(diameters)}

    def group(self, data):
        dataset = self.get_dataset(data)
        indices = data.get('indices')
        if not isinstance(indices, list) or not 1 <= len(indices) <= len(dataset.values):
            raise ValueError('Выберите непустую группу.')
        if any(type(i) is not int or not 0 <= i < len(dataset.values) for i in indices):
            raise ValueError('Индекс величины вне набора.')
        medoid = data.get('medoid')
        if medoid is not None and (type(medoid) is not int or medoid not in indices):
            raise ValueError('Медоид должен быть участником выбранной группы.')
        order = sorted(set(indices), key=lambda i: (dataset.values[i].centroid(), i))
        representatives = list(dict.fromkeys([order[0], medoid if medoid is not None else order[len(order)//2], order[-1]]))
        alpha = dataset.cut_level
        return {'series': [serialize(dataset.values[i], alpha) for i in representatives],
                'alpha': alpha, 'medoid': dataset.values[medoid].name if medoid is not None else None}

    def functions(self, data):
        dataset = self.get_dataset(data)
        if not dataset.values:
            raise ValueError('Пустое подмножество. Выберите хотя бы одну величину.')
        return {'series': [serialize(value) for value in dataset.values],
                'alpha': dataset.cut_level}


class Handler(BaseHTTPRequestHandler):
    def send_content(self, content, content_type, status=HTTPStatus.OK, filename=None):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if filename:
            self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(content)

    def json_response(self, payload, status=HTTPStatus.OK):
        self.send_content(json.dumps(payload, ensure_ascii=False, allow_nan=False).encode(),
                          'application/json; charset=utf-8', status)

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path == '/README.md':
            self.send_content((ROOT / 'README.md').read_bytes(), 'text/plain; charset=utf-8',
                              filename='README.md')
            return
        if path == '/api/log':
            with self.server.lab.log_lock:
                try:
                    content = self.server.lab.log_path.read_bytes()
                except FileNotFoundError:
                    content = b''
            self.send_content(content, 'text/plain; charset=utf-8', filename='practice.jsonl')
            return
        static = STATIC_FILES.get(path)
        if static:
            filename, content_type = static
            target = ROOT / 'web' / filename
            if target.is_file():
                self.send_content(target.read_bytes(), content_type)
                return
        self.json_response({'error': 'Страница не найдена.'}, HTTPStatus.NOT_FOUND)

    do_HEAD = do_GET

    def do_POST(self):
        lab = self.server.lab
        routes = {
            '/api/operations': lab.operation, '/api/random': lambda data: lab.operation(data, True),
            '/api/generate': lab.generate_dataset, '/api/cluster': lab.cluster_dataset,
            '/api/group': lab.group, '/api/functions': lab.functions, '/api/subset': lab.make_subset,
        }
        action = routes.get(self.path)
        if not action:
            self.json_response({'error': 'Действие не найдено.'}, HTTPStatus.NOT_FOUND)
            return
        if self.headers.get('Origin') not in (None, f'http://127.0.0.1:{self.server.server_port}',
                                                f'http://localhost:{self.server.server_port}'):
            self.json_response({'error': 'Откройте страницу по локальному адресу.'}, HTTPStatus.FORBIDDEN)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 1 <= length <= 65536 or self.headers.get_content_type() != 'application/json':
                raise ValueError('Ожидается запрос с данными JSON.')
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError('Ожидается объект JSON.')
            result = action(data)
        except (ValueError, UnicodeError) as exc:
            self.json_response({'error': str(exc)}, HTTPStatus.BAD_REQUEST)
            return
        except OSError as exc:
            self.log_error('Ошибка файловой системы: %s', exc)
            self.json_response({'error': 'Не удалось сохранить журнал. Проверьте доступ к папке проекта.'},
                               HTTPStatus.INTERNAL_SERVER_ERROR)
            return
        self.json_response(result)


def main():
    parser = argparse.ArgumentParser(description='Веб-приложение «Биномиальные нечёткие величины»')
    parser.add_argument('--port', type=int, default=8765, help='Локальный порт (по умолчанию 8765)')
    parser.add_argument('--open', action='store_true', help='Открыть страницу в браузере')
    options = parser.parse_args()
    if not 0 <= options.port <= 65535:
        parser.error('Порт должен быть от 0 до 65535.')
    try:
        server = ThreadingHTTPServer(('127.0.0.1', options.port), Handler)
    except OSError as exc:
        parser.exit(1, f'Не удалось запустить сервер: {exc}. Попробуйте --port 0.\n')
    server.lab = Lab(LOG_PATH)
    url = f'http://127.0.0.1:{server.server_port}/'
    print(f'Откройте {url}', flush=True)
    print('Для остановки нажмите Ctrl+C в терминале.', flush=True)
    if options.open:
        Timer(.35, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
