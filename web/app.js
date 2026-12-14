"use strict";

const $ = id => document.getElementById(id);
const displayNumber = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 12, useGrouping: false});
const format = value => displayNumber.format(value);
const opLabels = {"-": "−", "*": "×", "/": "÷", "+": "+"};
const state = {operation: "+", operationSeries: [], dataset: null, originalDataset: null,
  partition: null, mapProjection: null, groupPreview: null, lineData: null, chartRequest: 0, clusterRequest: 0};
const shortNumber = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 4, useGrouping: false});
const short = value => shortNumber.format(value);
const operationPlot = new Plot($("operationPlot"), $("operationTools"));
const clusterPlot = new Plot($("clusterPlot"), $("clusterTools"));

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function post(path, body) {
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Связь с локальной программой прервалась. Проверь, что она запущена.");
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Не удалось выполнить действие.");
  return payload;
}

function status(id, text, kind) {
  const box = $(id);
  box.hidden = !text;
  box.textContent = text || "";
  box.className = "status" + (kind ? " " + kind : "");
}

function legendItem(color, label) {
  const item = element("span", null, "legend-item");
  const swatch = element("i", null, "swatch");
  swatch.style.backgroundColor = color;
  swatch.setAttribute("aria-hidden", "true");
  item.append(swatch, document.createTextNode(label));
  return item;
}

function renderTable(columns, rows, caption) {
  const pane = element("div", null, "table-pane");
  const table = element("table");
  if (caption) table.append(element("caption", caption));
  const head = element("thead");
  const labels = element("tr");
  for (const column of columns) {
    const th = element("th", column.title, column.numeric ? "numeric" : "");
    th.scope = "col";
    labels.append(th);
  }
  head.append(labels);
  table.append(head);
  const body = element("tbody");
  table.append(body);
  pane.append(table);

  // The result of multiplication or division can contain tens of thousands of keys.
  const pageSize = 120;
  let page = 0;
  const previous = element("button", "Назад", "button secondary");
  const next = element("button", "Дальше", "button secondary");
  previous.type = next.type = "button";
  const pager = element("span", null, "summary-note");
  function paint() {
    const first = page * pageSize;
    const visible = rows.slice(first, first + pageSize);
    const fragment = document.createDocumentFragment();
    for (const row of visible) {
      const tr = element("tr");
      row.forEach((value, i) => tr.append(element("td", value, columns[i].numeric ? "numeric" : "")));
      fragment.append(tr);
    }
    body.replaceChildren(fragment);
    pane.scrollTop = 0;
    previous.disabled = page === 0;
    next.disabled = first + pageSize >= rows.length;
    pager.textContent = [first + 1, first + visible.length].join("–") + " из " + rows.length;
  }
  previous.addEventListener("click", () => { page -= 1; paint(); });
  next.addEventListener("click", () => { page += 1; paint(); });
  paint();

  const wrapper = element("div", null, "table-wrap");
  wrapper.append(pane);
  if (rows.length > pageSize) {
    const controls = element("div", null, "table-pagination");
    controls.append(previous, pager, next);
    wrapper.append(controls);
  }
  return wrapper;
}

function intervalLabel(cut) {
  if (!cut) return "нет точек";
  const bounds = cut.first === cut.last ? `{${format(cut.first)}}`
    : `[${format(cut.first)}; ${format(cut.last)}]`;
  const area = cut.area == null ? "" : ` · площадь над линией ${format(cut.area)}`;
  return `${bounds} · ширина ${format(cut.width)} · середина ${format(cut.midpoint)}${area}`;
}

function cutSummary(item, alpha) {
  let first = null;
  let last = null;
  let area = 0;
  let integers = true;
  for (const [x, mu] of item.points) {
    if (!Number.isInteger(x)) integers = false;
    if (mu < alpha) continue;
    if (first === null) first = x;
    last = x;
    area += mu - alpha;
  }
  if (first === null) return null;
  return {first, last, width: last - first, midpoint: (first + last) / 2, area: integers ? area : null};
}

function renderOperationLegend(alpha) {
  const series = state.operationSeries;
  const legend = series.map((item, index) => {
    const color = ILLUSTRATION_COLORS[series.length === 1 ? 2 : index];
    const peak = item.core.length ? " · ядро {" + item.core.map(format).join("; ") + "}" : "";
    const params = item.n == null ? "" : ` · n = ${item.n}, p = ${short(item.p)}`;
    return legendItem(color, `${item.name}${params}${peak} · C = ${short(item.centroid)}`);
  });
  if (alpha != null) {
    for (const item of series) {
      legend.push(element("p", `${item.name} при α₁ = ${format(alpha)} · ${intervalLabel(cutSummary(item, alpha))}`, "plot-note"));
    }
  }
  $("operationLegend").replaceChildren(...legend);
}

function renderOperationTable(alpha) {
  const series = state.operationSeries;
  $("operationPointCount").textContent = series.reduce((sum, item) => sum + item.points.length, 0) + " строк";
  const columns = [{title: "Значение x", numeric: true}, {title: "Степень μ(x)", numeric: true}];
  if (alpha != null) columns.push({title: "В сечении"});
  $("operationTable").replaceChildren(...series.map(item => {
    const rows = item.points.map(([x, mu]) => alpha == null
      ? [format(x), format(mu)] : [format(x), format(mu), mu >= alpha ? "Да" : ""]);
    return renderTable(columns, rows, item.name);
  }));
}

function changeOperationCut(rebuildTable = false) {
  const alpha = parseLevel($("alphaCut").value);
  if (!state.operationSeries.length) return;
  if (alpha !== null) {
    const slider = $("alphaCutSlider");
    slider.value = alpha;
    slider.setAttribute("aria-valuetext", format(Number(slider.value)));
  }
  operationPlot.setMembershipAlpha(alpha);
  renderOperationLegend(alpha);
  if (rebuildTable) renderOperationTable(alpha);
}

function renderOperation(payload, action) {
  const {a, b, result, comparison, comparison_details: details} = payload;
  const series = result ? [result] : [a, b];
  const alpha = parseLevel($("alphaCut").value);
  const expression = "A " + opLabels[action] + " B";
  $("operationTitle").textContent = result ? "Результат " + expression : comparison ? "Сравнение A и B" : "Графики A и B";
  $("operationCaption").textContent = result
    ? "Принадлежности рассчитаны правилом max–min." + (payload.warning ? " " + payload.warning : "")
    : comparison ? "По центру тяжести A " + comparison + " B."
      : "Высота каждой палочки показывает принадлежность μ(x).";
  operationPlot.membership(series, alpha);
  state.operationSeries = series;
  renderOperationLegend(alpha);
  renderOperationTable(alpha);
  const comparisonBox = $("comparisonDetails");
  const comparisonTable = $("comparisonTable");
  comparisonBox.hidden = !details;
  comparisonTable.replaceChildren();
  if (details) {
    comparisonTable.append(
      renderTable([{title: "Показатель"}, {title: "Значение"}], [
        ["Носители (по крайним точкам)", `A ${details.support} B`],
        ["Евклидово расстояние", short(details.distance)],
        ["Возможность A ≤ B", short(details.possibility_a_leq_b)],
        ["Необходимость A ≤ B", short(details.necessity_a_leq_b)],
        ["Возможность B ≤ A", short(details.possibility_b_leq_a)],
        ["Необходимость B ≤ A", short(details.necessity_b_leq_a)],
      ]),
    );
  }
}

async function operate(action, randomize = false) {
  const buttons = Array.from($("pairForm").querySelectorAll("button"));
  buttons.forEach(button => { button.disabled = true; });
  status("operationStatus", "Считаю…");
  try {
    const alpha = $("alphaCut").value.trim();
    const payload = await post(randomize ? "/api/random" : "/api/operations", {
      n_a: $("nA").value,
      p_a: $("pA").value,
      n_b: $("nB").value,
      p_b: $("pB").value,
      operation: action,
      alpha,
    });
    if (randomize) {
      $("nA").value = payload.n_a;
      $("pA").value = format(payload.p_a);
      $("nB").value = payload.n_b;
      $("pB").value = format(payload.p_b);
    }
    renderOperation(payload, action);
    status("operationStatus", "");
  } catch (error) {
    status("operationStatus", error.message, "error");
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

function metric(value, label) {
  const item = element("span", null, "metric");
  item.append(element("strong", value), document.createTextNode(label));
  return item;
}

function currentMode() {
  return $("clusterForm").querySelector("input[name=mode]:checked").value;
}

function syncMode() {
  const fixedCount = currentMode() === "k";
  $("groupCountField").hidden = $("groupCount").disabled = !fixedCount;
  $("thresholdField").hidden = $("threshold").disabled = fixedCount;
  $("clusterForm").querySelector("button[type=submit]").disabled = false;
}

function clearClusterLegend() {
  $("clusterLegend").replaceChildren();
  $("clusterLegend").hidden = false;
}

function showClusterMap() {
  const {dataset, partition} = state;
  if (!dataset) return;
  const n = dataset.values.length;
  const subset = dataset.subset;
  const widthMode = subset?.kind === "width";
  const projection = widthMode ? "cuts" : state.mapProjection ?? (partition ? "moments" : "parameters");
  $("mapAxesRow").hidden = !n || widthMode;
  if (!widthMode) $("mapAxes").value = projection;
  $("lineGroupRow").hidden = true;
  $("groupCutControl").hidden = true;
  state.groupPreview = null;
  if (n) clusterPlot.scatter(dataset.values, partition?.labels, projection, partition?.medoids);
  else clusterPlot.clear("Подмножество пустое", "Попробуй уменьшить α или верни исходный набор.");
  $("clusterTitle").textContent = partition ? "Группы на карте" : subset ? "Подмножество до группировки" : "Карта исходного набора";
  const axesCaption = {
    parameters: "По горизонтали — число испытаний n, по вертикали — вероятность успеха p.",
    moments: "По горизонтали — среднее np, по вертикали — разброс σ.",
    cuts: "По горизонтали — ширина среза, по вертикали — его середина.",
  }[projection];
  $("clusterCaption").textContent = (partition ? "Цвет точки обозначает группу. " : "Каждая точка — одна величина. ") + axesCaption;
  const metrics = $("clusterMetrics");
  metrics.replaceChildren(metric(n, "величин"));
  if (subset) {
    metrics.append(metric("из " + subset.source_count, "исходных"));
    if (widthMode) {
      metrics.append(metric(`α₁ = ${format(subset.alpha)} · α₂ = ${format(subset.width_level)}`, ""),
        metric(format(subset.max_width), "максимальная ширина ℓₘₐₓ"));
    } else {
      const condition = subset.kind === "trim" ? "обрезка функций" : "отбор при x = " + format(subset.x);
      metrics.append(metric(condition + " · α = " + format(subset.alpha), ""));
    }
  }
  metrics.hidden = false;
  clearClusterLegend();
  if (partition) {
    const count = partition.groups.length;
    const g = partition.mode === "threshold" ? "порог " + format(partition.threshold) : "PAM · L₂";
    metrics.append(metric(count, "кластеров"), metric(short(partition.max_diameter), "наибольший диаметр"), metric(g, ""));
    const legend = $("clusterLegend");
    partition.sizes.slice(0, 8).forEach((size, index) => {
      legend.append(legendItem(groupColor(index), "Группа " + (index + 1) + " · " + size));
    });
    if (count > 8) legend.append(element("span", "Остальные — в составе групп."));
    if (partition.medoids) {
      metrics.append(metric(short(partition.objective), "сумма расстояний J"),
        metric(partition.silhouette == null ? "—" : short(partition.silhouette), "средний силуэт"));
      legend.append(element("p", "Ромб отмечает медоид — реальную величину из группы.", "plot-note"));
    }
    legend.append(element("p", "Диаметр группы — самое большое расстояние между двумя её величинами.", "plot-note"));
  } else if (n) {
    $("clusterLegend").append(element("p", "Выбери правило и нажми «Разделить на группы».", "plot-note"));
  }
}

function detailColumns(partition, kind) {
  const columns = [{title: "Величина"}, {title: "Испытаний n", numeric: true},
    {title: "Вероятность p", numeric: true}, {title: "Центр тяжести", numeric: true}];
  if (kind === "members") columns.push({title: "Принадлежность μ(x)", numeric: true});
  if (kind === "trim" || kind === "width") columns.push({title: "Границы среза"},
    {title: "Ширина ℓ", numeric: true}, {title: "Середина m", numeric: true}, {title: "Площадь над линией", numeric: true});
  if (kind === "width") columns.push({title: "Доля от ℓₘₐₓ", numeric: true});
  if (partition) columns.push({title: "Кластер", numeric: true});
  if (partition?.medoids) columns.push({title: "Медоид"});
  return columns;
}

function detailRows(dataset, indices, partition) {
  const medoids = partition?.medoids && new Set(partition.medoids);
  return indices.map(i => {
    const value = dataset.values[i];
    const row = [value.name, format(value.n), short(value.p), short(value.centroid)];
    if (dataset.subset?.kind === "members") row.push(format(value.membership));
    if (value.cut) row.push(`[${format(value.cut.first)}; ${format(value.cut.last)}]`,
      format(value.cut.width), format(value.cut.midpoint), format(value.cut.area));
    if (value.relative_width != null) row.push(format(value.relative_width));
    if (partition) row.push(partition.labels[i] + 1);
    if (medoids) row.push(medoids.has(i) ? "Да" : "");
    return row;
  });
}

function updateGroupPicker() {
  const {dataset, partition} = state;
  const filter = $("clusterView");
  const options = [new Option(partition ? "Все группы на карте" : "Все величины на карте", "map")];
  if (partition) options.push(new Option("Линии функций принадлежности", "lines"));
  const hasCuts = Boolean(dataset?.values[0]?.cut);
  if (hasCuts) options.push(new Option("Примеры срезов из подмножества", "sample"));
  partition?.groups.forEach((indices, index) => {
    const medoid = partition.medoids ? " · медоид " + dataset.values[partition.medoids[index]].name : "";
    options.push(new Option("Группа " + (index + 1) + " · " + indices.length + " вел." + medoid, String(index)));
  });
  filter.replaceChildren(...options);
  filter.disabled = !partition && !hasCuts;
  $("clusterViewRow").hidden = filter.disabled;
}

function renderComposition(index) {
  const {dataset, partition} = state;
  const content = $("clusterTable");
  const indices = index != null ? partition.groups[index] : dataset.values.map((_, i) => i);
  $("clusterTableTitle").textContent = index != null ? "Состав группы " + (index + 1)
    : partition ? "Полный состав групп" : dataset.subset ? "Состав подмножества" : "Параметры созданных величин";
  $("clusterTableCount").textContent = indices.length + " величин";
  const rows = detailRows(dataset, indices, partition);
  if (rows.length) content.replaceChildren(renderTable(detailColumns(partition, dataset.subset?.kind), rows));
  else content.replaceChildren();
  $("clusterDetails").hidden = !rows.length;
}

function renderProcess(partition) {
  const container = $("clusterProcessBody");
  const process = $("clusterProcess");
  if (partition.medoids) {
    const values = state.dataset.values;
    container.replaceChildren(
      element("p", "PAM выбирает представителей из набора. Каждая величина относится к ближайшему медоиду.", "process-copy"),
      element("p", `Улучшающих замен: ${partition.iterations}. ${partition.converged
        ? "Замены больше не уменьшают сумму расстояний." : "Достигнут предел итераций."}`, "process-copy"),
      renderTable([{title: "Группа"}, {title: "Медоид"}, {title: "n", numeric: true}, {title: "p", numeric: true},
        {title: "Величин", numeric: true}, {title: "Диаметр", numeric: true}],
        partition.medoids.map((i, j) => [j + 1, values[i].name, values[i].n, short(values[i].p),
          partition.sizes[j], short(partition.diameters[j])])),
    );
    process.hidden = false;
    return;
  }
  const description = "Полная связь. Сравниваем самую далёкую пару между группами. Группы объединяются, если даже эта пара укладывается в порог.";
  const content = [element("p", description, "process-copy")];
  content.push(element("p", "Слияний выполнено · " + partition.merges, "process-copy"));
  if (partition.profile?.length) {
    const graphic = svg("svg", {viewBox: "0 0 640 174", role: "img", "aria-label": "Число групп при изменении порога"});
    const points = partition.profile;
    const maximum = Math.max(...points.map(item => item.count), 1);
    const x = value => 48 + value * 562;
    const y = value => 133 - value * 105 / maximum;
    graphic.append(svg("path", {d: "M48 22V133H610", stroke: "#56739d", fill: "none"}));
    graphic.append(svg("text", {x: 48, y: 17}, "Число групп"));
    graphic.append(svg("text", {x: 329, y: 167, "text-anchor": "middle"}, "Порог расстояния"));
    graphic.append(svg("text", {x: 40, y: 32, "text-anchor": "end"}, maximum));
    graphic.append(svg("text", {x: 40, y: 136, "text-anchor": "end"}, "0"));
    for (const level of [0, .25, .5, .75, 1]) {
      graphic.append(svg("text", {x: x(level), y: 149, "text-anchor": "middle"}, format(level)));
    }
    const coordinates = points.map(point => x(point.level) + "," + y(point.count));
    graphic.append(svg("polyline", {points: coordinates.join(" "), stroke: "#83b4ff", "stroke-width": 2, fill: "none"}));
    for (const point of points) {
      const dot = svg("circle", {cx: x(point.level), cy: y(point.count), r: 3, fill: "#83b4ff"});
      dot.append(svg("title", {}, format(point.level) + " · групп " + point.count));
      graphic.append(dot);
    }
    const graph = element("div", null, "profile-plot");
    graph.append(graphic);
    const note = "График показывает значения порога с шагом 0,05. Точное число групп для введённого порога указано сверху.";
    content.push(graph, element("p", note, "field-note"));
  }
  if (partition.history?.length) {
    const n = state.dataset.values.length;
    const name = id => id < n ? state.dataset.values[id].name : "Слияние " + (id - n + 1);
    content.push(renderTable(
      [{title: "Шаг", numeric: true}, {title: "Соединились"}, {title: "Расстояние", numeric: true}, {title: "Величин", numeric: true}],
      partition.history.map((item, i) => [i + 1, name(item.left) + " и " + name(item.right),
        format(item.distance), item.size]), "История слияний"));
  }
  container.replaceChildren(...content);
  process.hidden = false;
}

function adoptDataset(dataset) {
  state.clusterRequest += 1;
  state.dataset = dataset;
  state.partition = null;
  state.mapProjection = null;
  state.lineData = null;
  state.chartRequest += 1;
  $("clusterInputs").disabled = !dataset.values.length;
  syncMode();
  $("groupCount").max = Math.max(1, Math.min(20, dataset.values.length));
  if (Number($("groupCount").value) > Number($("groupCount").max)) {
    $("groupCount").value = Math.max(1, Math.min(3, dataset.values.length));
  }
  $("clusterProcess").hidden = true;
  $("restoreDataset").disabled = !dataset.subset;
  updateGroupPicker();
  showClusterMap();
  renderComposition();
  status("clusterStatus", dataset.values.length ? "Набор готов. Выбери правило." : "Для кластеризации нужна хотя бы одна величина.");
}

function subsetKind() {
  return $("subsetForm").querySelector("input[name=subsetKind]:checked").value;
}

function syncSubsetKind() {
  const members = subsetKind() === "members";
  const width = subsetKind() === "width";
  $("subsetXField").hidden = !members;
  $("subsetX").disabled = !members;
  $("subsetWidthField").hidden = !width;
  $("subsetWidth").disabled = !width;
  $("subsetWidthHint").hidden = !width;
  $("subsetAlphaLabel").textContent = members ? "Уровень α" : "Высота среза α₁";
}

async function applySubset(event) {
  event.preventDefault();
  const original = state.originalDataset;
  if (!original) return;
  const button = $("subsetForm").querySelector("button[type=submit]");
  button.disabled = true;
  $("restoreDataset").disabled = true;
  status("subsetStatus", "Выделяю подмножество…");
  try {
    const dataset = await post("/api/subset", {
      dataset_id: original.dataset_id, kind: subsetKind(),
      x: $("subsetX").value, alpha: $("subsetAlpha").value,
      width_level: $("subsetWidth").value,
    });
    if (original !== state.originalDataset) return;
    adoptDataset(dataset);
    status("subsetStatus", "Осталось " + dataset.values.length + " из " + dataset.subset.source_count + " величин.", "success");
  } catch (error) {
    if (original === state.originalDataset) status("subsetStatus", error.message, "error");
  } finally {
    button.disabled = false;
    $("restoreDataset").disabled = !state.dataset?.subset;
  }
}

async function generate(event) {
  event.preventDefault();
  const button = $("generateForm").querySelector("button");
  button.disabled = true;
  status("generationStatus", "Создаю набор…");
  try {
    const dataset = await post("/api/generate", {
      count: $("count").value, seed: $("seed").value.trim(),
      n_min: $("nMin").value, n_max: $("nMax").value,
      p_min: $("pMin").value, p_max: $("pMax").value,
    });
    state.originalDataset = dataset;
    adoptDataset(dataset);
    $("clusterDetails").open = true;
    $("subsetCard").hidden = false;
    status("subsetStatus", "");
    status("generationStatus", "Готово · ключ набора " + dataset.seed, "success");
  } catch (error) {
    status("generationStatus", error.message, "error");
  } finally {
    button.disabled = false;
  }
}

function parseLevel(value) {
  const parsed = Number(value.trim().replace(",", "."));
  return parsed > 0 && parsed <= 1 ? parsed : null;
}

function changeClusterMode() {
  state.clusterRequest += 1;
  syncMode();
  if (!state.dataset) return;
  state.partition = null;
  state.chartRequest += 1;
  $("clusterProcess").hidden = true;
  updateGroupPicker();
  showClusterMap();
  renderComposition();
  status("clusterStatus", "Нажми «Разделить на группы», чтобы применить правило.");
}

async function requestPartition() {
  const dataset = state.dataset;
  if (!dataset?.values.length) return;
  const mode = currentMode();
  const request = ++state.clusterRequest;
  const isCurrent = () => state.clusterRequest === request && state.dataset === dataset && currentMode() === mode;
  const button = $("clusterForm").querySelector("button[type=submit]");
  button.disabled = true;
  status("clusterStatus", "Обновляю группы…");
  try {
    const settings = mode === "k" ? {k: $("groupCount").value} : {threshold: $("threshold").value};
    const partition = await post("/api/cluster", {
      dataset_id: dataset.dataset_id, mode, ...settings,
    });
    if (!isCurrent()) return;
    state.partition = partition;
    state.chartRequest += 1;
    updateGroupPicker();
    showClusterMap();
    renderComposition();
    renderProcess(partition);
    status("clusterStatus", "Разбиение готово. В списке «На графике» можно открыть линии функций.", "success");
  } catch (error) {
    if (isCurrent()) status("clusterStatus", error.message, "error");
  } finally {
    if (isCurrent()) button.disabled = false;
  }
}

async function selectGroup() {
  const id = $("clusterView").value;
  const request = ++state.chartRequest;
  if (id === "map") {
    showClusterMap();
    renderComposition();
    return;
  }
  const {dataset, partition} = state;
  $("mapAxesRow").hidden = true;
  $("lineGroupRow").hidden = true;
  $("groupCutControl").hidden = true;
  state.groupPreview = null;
  $("clusterCaption").textContent = "Загружаю функции принадлежности…";
  try {
    if (id === "lines") {
      const lineData = state.lineData ?? await post("/api/functions", {dataset_id: dataset.dataset_id});
      if (request !== state.chartRequest) return;
      state.lineData = lineData;
      $("lineGroup").replaceChildren(new Option("Все группы", "all"),
        ...partition.groups.map((_, i) => new Option("Группа " + (i + 1), String(i))));
      $("lineGroupRow").hidden = partition.groups.length <= 1;
      renderClusterLines(lineData.alpha);
      return;
    }
    const sample = id === "sample";
    const index = sample ? null : Number(id);
    const indices = sample ? dataset.values.map((_, i) => i) : partition.groups[index];
    const {series, alpha, medoid} = await post("/api/group", {
      dataset_id: dataset.dataset_id, indices, medoid: sample ? null : partition.medoids?.[index],
    });
    if (request !== state.chartRequest) return;
    state.groupPreview = {series, medoid};
    const level = showCutControl(alpha, "Уровень сечения функций группы α",
      "Ползунок меняет срез на графике выбранных функций. Состав группы сохраняется.");
    clusterPlot.membership(series, level);
    $("clusterTitle").textContent = sample ? "Срезы подмножества" : "Функции группы " + (index + 1);
    $("clusterCaption").textContent = series.length === indices.length
      ? series.length === 1 ? "В группе одна величина." : "Показаны все функции группы."
      : medoid ? `Показан медоид ${medoid} и примеры из группы.`
        : "Показаны крайние и центральная величины по центру тяжести.";
    const metrics = $("clusterMetrics");
    metrics.replaceChildren(metric(indices.length, "величин"));
    if (!sample) metrics.append(metric(format(partition.diameters[index]), "диаметр группы"));
    renderGroupCut();
    renderComposition(index);
  } catch (error) {
    if (request === state.chartRequest) {
      $("clusterView").value = "map";
      showClusterMap();
      renderComposition();
      status("clusterStatus", error.message, "error");
    }
  }
}

function showCutControl(alpha, label, hint) {
  const slider = $("groupCutSlider");
  if (alpha != null) slider.value = alpha;
  $("groupCutLabel").textContent = label;
  $("groupCutHint").textContent = hint;
  $("groupCutControl").hidden = false;
  return Number(slider.value);
}

function renderClusterLines(alpha = null) {
  const selected = $("lineGroup").value;
  const index = selected === "all" ? null : Number(selected);
  const {partition, lineData} = state;
  const medoids = new Set(partition.medoids);
  const indices = index == null ? lineData.series.map((_, i) => i) : partition.groups[index];
  const series = indices.map(i => ({...lineData.series[i], group: partition.labels[i], medoid: medoids.has(i)}));
  state.groupPreview = {series, lineView: true};
  $("clusterTitle").textContent = index == null ? "Функции принадлежности" : "Функции группы " + (index + 1);
  $("clusterCaption").textContent = medoids.size
    ? "Цвет показывает группу. Медоиды выделены толстыми линиями."
    : "Каждая линия — одна величина. Цвет показывает группу.";
  $("clusterMetrics").replaceChildren(metric(series.length, "функций на графике"));
  const hint = medoids.size ? "Цветные полосы под осью показывают α-срезы медоидов." : "Ползунок задаёт высоту линии α.";
  const level = showCutControl(alpha, "Уровень сечения функций α", hint);
  clusterPlot.membershipLines(series, level);
  renderGroupCut();
  renderComposition(index);
}

function renderGroupCut() {
  if (!state.groupPreview) return;
  const {series, medoid, lineView} = state.groupPreview;
  const slider = $("groupCutSlider");
  const alpha = Number(slider.value);
  slider.setAttribute("aria-valuetext", format(alpha));
  $("groupCutValue").value = format(alpha);
  clusterPlot.setMembershipAlpha(alpha);
  clearClusterLegend();
  if (lineView) {
    const representatives = series.filter(value => value.medoid);
    const legend = $("clusterLegend");
    if (representatives.length) {
      for (const value of representatives) {
        const cut = cutSummary(value, alpha);
        const bounds = cut ? (cut.first === cut.last ? format(cut.first)
          : `[${format(cut.first)}; ${format(cut.last)}]`) : "нет точек";
        legend.append(legendItem(groupColor(value.group), `Группа ${value.group + 1} · ${value.name} · срез ${bounds}`));
      }
    } else {
      const groups = [...new Set(series.map(value => value.group))].sort((a, b) => a - b);
      for (const group of groups.slice(0, 8)) legend.append(legendItem(groupColor(group), "Группа " + (group + 1)));
    }
    return;
  }
  series.forEach((value, i) => {
    const label = `${value.name}${value.name === medoid ? " · медоид" : ""} · n = ${value.n} · p = ${short(value.p)}`;
    $("clusterLegend").append(legendItem(series.length === 1 ? ILLUSTRATION_COLORS[2] : ILLUSTRATION_COLORS[i], label),
      element("p", `При α = ${format(alpha)} · ${intervalLabel(cutSummary(value, alpha))}`, "plot-note"));
  });
}

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    for (const item of document.querySelectorAll(".tab")) {
      const active = item === tab;
      item.classList.toggle("is-active", active);
      if (active) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
      $(item.dataset.page).hidden = !active;
    }
  });
}
$("pairForm").addEventListener("submit", event => { event.preventDefault(); operate("show"); });
$("randomPair").addEventListener("click", () => operate("show", true));
$("calculate").addEventListener("click", () => operate(state.operation));
$("compare").addEventListener("click", () => operate("compare"));
$("alphaCutSlider").addEventListener("input", event => {
  $("alphaCut").value = format(Number(event.target.value));
  changeOperationCut();
});
$("alphaCutSlider").addEventListener("change", () => changeOperationCut(true));
$("alphaCut").addEventListener("input", () => changeOperationCut());
$("alphaCut").addEventListener("change", () => changeOperationCut(true));
$("operationButtons").addEventListener("click", event => {
  const op = event.target.dataset.op;
  if (!op) return;
  state.operation = op;
  for (const button of $("operationButtons").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.op === op));
  }
  $("calculate").textContent = "Вычислить A " + opLabels[op] + " B";
});
$("generateForm").addEventListener("submit", generate);
$("mapAxes").addEventListener("change", event => {
  state.mapProjection = event.target.value;
  showClusterMap();
});
$("subsetForm").addEventListener("change", syncSubsetKind);
$("subsetForm").addEventListener("submit", applySubset);
$("restoreDataset").addEventListener("click", () => {
  adoptDataset(state.originalDataset);
  status("subsetStatus", "Исходный набор снова активен.", "success");
});
$("clusterForm").addEventListener("submit", event => { event.preventDefault(); requestPartition(); });
$("clusterForm").addEventListener("change", event => {
  if (event.target.name === "mode") changeClusterMode();
});
$("clusterView").addEventListener("change", selectGroup);
$("lineGroup").addEventListener("change", () => renderClusterLines());
$("groupCutSlider").addEventListener("input", renderGroupCut);

syncMode();
syncSubsetKind();
operate("show");
