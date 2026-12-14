"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";
const ILLUSTRATION_COLORS = ["#83b4ff", "#ffba88", "#7de0be"];
const GROUP_COLORS = ["#83b4ff", "#ffba88", "#7de0be", "#dcabff", "#f7de74", "#f692ae", "#72dceb", "#b9da7a"];
const MEDOID_LANE_HEIGHT = 12;
let nextPlotId = 0;
const SCATTER_PROJECTIONS = {
  parameters: {
    axes: ["Испытания n", "Вероятность p"],
    label: "Диаграмма параметров n и p",
    coordinates: ({n, p}) => [n, p],
  },
  moments: {
    axes: ["Среднее np", "Разброс σ"],
    label: "Карта по биномиальному среднему и разбросу",
    coordinates: ({mean, sigma}) => [mean, sigma],
  },
  cuts: {
    axes: ["Ширина среза ℓ", "Середина среза m"],
    label: "Карта по ширине и середине среза",
    coordinates: ({cut}) => [cut.width, cut.midpoint],
  },
};

function groupColor(index) {
  return GROUP_COLORS[index] || `hsl(${Math.round((index * 137.5 + 42) % 360)} 75% 69%)`;
}

function svg(tag, attributes = {}, label) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (label !== undefined) node.textContent = label;
  return node;
}

function niceTicks(low, high, integer) {
  const raw = (high - low) / 5;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = integer ? Math.max(1, Math.ceil(unit * [1, 2, 2.5, 5, 10].find(n => n * unit >= raw)))
    : unit * [1, 2, 2.5, 5, 10].find(n => n * unit >= raw);
  const first = Math.ceil(low / step - 1e-10);
  const last = Math.floor(high / step + 1e-10);
  return Array.from({length: Math.max(0, last - first + 1)}, (_, i) => (first + i) * step);
}

function tickLabel(value) {
  return String(Number(value.toPrecision(5))).replace(".", ",");
}

class Plot {
  constructor(host, toolbar) {
    this.host = host;
    this.base = null;
    this.frame = null;
    this.drag = null;
    this.hits = [];
    this.lineClipId = `membership-clip-${++nextPlotId}`;
    this.graph = svg("svg", {role: "img", "aria-label": "График"});
    this.tooltip = document.createElement("span");
    this.tooltip.className = "tooltip";
    this.tooltip.hidden = true;
    for (const [text, label, action] of [
      ["−", "Уменьшить график", () => this.zoom(1 / 1.4)],
      ["+", "Увеличить график", () => this.zoom(1.4)],
      ["Сброс", "Вернуть весь диапазон графика", () => this.reset()],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button secondary";
      button.textContent = text;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", action);
      toolbar.append(button);
    }
    this.toolbar = toolbar;
    toolbar.hidden = true;
    this.graph.addEventListener("wheel", event => this.wheel(event), {passive: false});
    this.graph.addEventListener("dblclick", () => this.reset());
    this.graph.addEventListener("pointerdown", event => this.startDrag(event));
    this.graph.addEventListener("pointermove", event => this.move(event));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      this.graph.addEventListener(type, () => {
        this.drag = null;
        this.host.classList.remove("dragging");
      });
    }
    this.graph.addEventListener("pointerleave", () => { this.tooltip.hidden = true; });
    new ResizeObserver(() => this.draw()).observe(this.host);
  }

  clear(title, caption) {
    this.base = this.view = this.frame = null;
    this.toolbar.hidden = true;
    this.host.classList.remove("chart-live");
    const box = document.createElement("div");
    box.className = "empty";
    const heading = document.createElement("strong");
    heading.textContent = title;
    const hint = document.createElement("span");
    hint.textContent = caption;
    box.append(heading, hint);
    this.host.replaceChildren(box);
  }

  membership(series, alpha, kind = "membership") {
    const low = Math.min(...series.map(item => item.points[0]?.[0]).filter(Number.isFinite));
    const high = Math.max(...series.map(item => item.points.at(-1)?.[0]).filter(Number.isFinite));
    this.series = series;
    this.alpha = alpha;
    this.kind = kind;
    this.integer = series.every(item => item.points.every(point => Number.isInteger(point[0])));
    const padding = Math.max((high - low) * .045, this.integer ? .6 : .16);
    const label = kind === "membership-lines" ? "Линии функций принадлежности" : "График функций принадлежности";
    this.prepare([low - padding, high + padding, 0, 1], label);
  }

  membershipLines(series, alpha) {
    this.lineMedoids = series.filter(value => value.medoid).sort((a, b) => a.group - b.group);
    this.membership(series, alpha, "membership-lines");
  }

  setMembershipAlpha(alpha) {
    if (this.kind !== "membership" && this.kind !== "membership-lines") return;
    this.alpha = alpha;
    if (this.kind === "membership-lines" && this.lineCutOverlay?.isConnected) this.drawLineCuts();
    else this.draw();
  }

  scatter(values, labels, projection = "moments", medoids = []) {
    const projectionConfig = SCATTER_PROJECTIONS[projection];
    this.medoids = new Set(medoids);
    this.labels = labels;
    if (this.kind === "scatter" && this.values === values && this.projection === projection && this.base) {
      this.draw();
      return;
    }
    this.kind = "scatter";
    this.values = values;
    this.projection = projection;
    this.coordinates = values.map(projectionConfig.coordinates);
    const parameters = projection === "parameters";
    this.integer = parameters;
    const horizontal = this.coordinates.map(([x]) => x);
    const vertical = this.coordinates.map(([, y]) => y);
    const minX = Math.min(...horizontal);
    const maxX = Math.max(...horizontal);
    const minY = Math.min(...vertical);
    const maxY = Math.max(...vertical);
    const padX = Math.max((maxX - minX) * .055, .5);
    const padY = Math.max((maxY - minY) * .08, parameters ? .025 : .25);
    const ceiling = parameters ? Math.min(1, maxY + padY) : maxY + padY;
    this.prepare([Math.max(0, minX - padX), maxX + padX, Math.max(0, minY - padY), ceiling],
      projectionConfig.label);
  }

  prepare(bounds, label) {
    this.base = bounds;
    this.graph.setAttribute("aria-label", label);
    if (!this.graph.isConnected) this.host.replaceChildren(this.graph, this.tooltip);
    this.toolbar.hidden = false;
    this.host.classList.add("chart-live");
    this.reset();
  }

  reset() {
    this.view = this.base && this.base.slice();
    this.draw();
  }

  constrain(lo, hi, baseLo, baseHi) {
    const full = baseHi - baseLo;
    const size = Math.max(full / 10000, Math.min(full, hi - lo));
    const from = Math.max(baseLo, Math.min(lo, baseHi - size));
    return [from, from + size];
  }

  zoom(factor, fx = .5, fy = .5) {
    if (!this.view) return;
    const [x0, x1, y0, y1] = this.view;
    const dx = (x1 - x0) / factor;
    const dy = (y1 - y0) / factor;
    const x = x0 + (x1 - x0) * fx;
    const y = y0 + (y1 - y0) * fy;
    this.view = [...this.constrain(x - dx * fx, x + dx * (1 - fx), ...this.base.slice(0, 2)),
      ...this.constrain(y - dy * fy, y + dy * (1 - fy), ...this.base.slice(2))];
    this.draw();
  }

  location(event) {
    const box = this.graph.getBoundingClientRect();
    const [width, height] = this.dimensions;
    return [(event.clientX - box.left) * width / box.width, (event.clientY - box.top) * height / box.height];
  }

  inside(x, y) {
    const box = this.frame;
    return box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  }

  wheel(event) {
    if (!this.frame) return;
    const [x, y] = this.location(event);
    if (!event.deltaY || !this.inside(x, y)) return;
    const {left, right, top, bottom} = this.frame;
    if (event.deltaY > 0 && this.view.every((n, i) => Math.abs(n - this.base[i]) < 1e-9)) return;
    event.preventDefault();
    this.zoom(event.deltaY < 0 ? 1.18 : 1 / 1.18, (x - left) / (right - left), (bottom - y) / (bottom - top));
  }

  startDrag(event) {
    if (!this.frame || event.button !== 0) return;
    const [x, y] = this.location(event);
    if (!this.inside(x, y) || this.view.every((n, i) => Math.abs(n - this.base[i]) < 1e-9)) return;
    this.drag = {x, y, bounds: this.view.slice()};
    this.graph.setPointerCapture(event.pointerId);
    this.host.classList.add("dragging");
  }

  move(event) {
    if (!this.frame) return;
    const [x, y] = this.location(event);
    if (this.drag) {
      const {left, right, top, bottom} = this.frame;
      const [x0, x1, y0, y1] = this.drag.bounds;
      const dx = (this.drag.x - x) * (x1 - x0) / (right - left);
      const dy = (y - this.drag.y) * (y1 - y0) / (bottom - top);
      this.view = [...this.constrain(x0 + dx, x1 + dx, ...this.base.slice(0, 2)),
        ...this.constrain(y0 + dy, y1 + dy, ...this.base.slice(2))];
      this.draw();
      return;
    }
    let near;
    let distance = 10;
    for (const hit of this.hits) {
      const current = Math.hypot(x - hit.x, y - hit.y);
      if (current < distance) {
        near = hit;
        distance = current;
      }
    }
    this.tooltip.hidden = !near;
    if (near) {
      this.tooltip.textContent = near.label;
      this.tooltip.style.left = `${Math.max(6, Math.min(near.x + 12, this.host.clientWidth - this.tooltip.offsetWidth - 8))}px`;
      this.tooltip.style.top = `${Math.max(6, near.y - this.tooltip.offsetHeight - 8)}px`;
    }
  }

  draw() {
    if (!this.view || this.host.clientWidth < 100) return;
    const width = this.host.clientWidth;
    const lines = this.kind === "membership-lines";
    const lanes = lines ? this.lineMedoids.length * MEDOID_LANE_HEIGHT : 0;
    const height = Math.round(Math.max(278, Math.min(456, width * .65))) + lanes;
    this.dimensions = [width, height];
    this.graph.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const minW = width < 440 ? 0 : Math.max(0, (width - 710) / 2);
    const left = 55 + minW;
    const right = width - 20 - minW;
    const top = 33;
    const bottom = height - 52 - lanes;
    this.frame = {left, right, top, bottom};
    const [x0, x1, y0, y1] = this.view;
    const px = x => left + (x - x0) * (right - left) / (x1 - x0);
    const py = y => bottom - (y - y0) * (bottom - top) / (y1 - y0);
    const nodes = [];
    for (const x of niceTicks(x0, x1, this.integer)) {
      const u = px(x);
      nodes.push(svg("line", {x1: u, x2: u, y1: top, y2: bottom, class: "gridline"}));
      nodes.push(svg("text", {x: u, y: bottom + 19, "text-anchor": "middle"}, tickLabel(x)));
    }
    for (const y of niceTicks(y0, y1, false)) {
      const v = py(y);
      nodes.push(svg("line", {x1: left, x2: right, y1: v, y2: v, class: "gridline"}));
      nodes.push(svg("text", {x: left - 7, y: v + 4, "text-anchor": "end"}, tickLabel(y)));
    }
    nodes.push(svg("path", {d: `M${left} ${top}V${bottom}H${right}`, fill: "none", class: "axisline"}));
    const [xLabel, yLabel] = this.kind === "scatter" ? SCATTER_PROJECTIONS[this.projection].axes
      : lines ? ["Число успехов k", "Принадлежность μ(k)"] : ["Значение x", "Принадлежность μ(x)"];
    nodes.push(svg("text", {x: left, y: 20, class: "axis-label"}, yLabel));
    nodes.push(svg("text", {x: (left + right) / 2, y: height - 11, class: "axis-label", "text-anchor": "middle"}, xLabel));
    this.hits = [];
    if (this.kind === "membership") this.drawMembership(nodes, px, py);
    else if (lines) this.drawMembershipLines(nodes, px, py);
    else this.drawScatter(nodes, px, py);
    this.tooltip.hidden = true;
    this.graph.replaceChildren(...nodes);
  }

  drawMembership(nodes, px, py) {
    const [x0, x1, y0, y1] = this.view;
    if (this.alpha != null && this.integer && this.alpha <= y1) this.drawCutAreas(nodes, px, py);
    if (this.alpha != null && this.alpha >= y0 && this.alpha <= y1) {
      const y = py(this.alpha);
      const {left, right} = this.frame;
      nodes.push(svg("line", {x1: left, x2: right, y1: y, y2: y, stroke: "#d0a8ff", "stroke-dasharray": "5 4"}));
      nodes.push(svg("text", {x: right - 4, y: y < this.frame.top + 16 ? y + 15 : y - 5, "text-anchor": "end"}, `α = ${tickLabel(this.alpha)}`));
    }
    this.series.forEach((value, i) => {
      const color = this.series.length === 1 ? ILLUSTRATION_COLORS[2] : ILLUSTRATION_COLORS[i];
      let points = value.points.filter(([x, mu]) => x >= x0 && x <= x1 && mu >= y0);
      if (points.length > 650) {
        const all = points;
        points = Array.from({length: 650}, (_, j) => all[Math.round(j * (all.length - 1) / 649)]);
      }
      const baseline = py(y0);
      for (const [x, mu] of points) {
        const u = px(x);
        const v = py(Math.min(mu, y1));
        const active = this.alpha == null || mu >= this.alpha;
        const opacity = active ? .85 : .29;
        nodes.push(svg("line", {x1: u, x2: u, y1: baseline, y2: v, stroke: color, opacity}));
        if (mu > y1) continue;
        nodes.push(svg("circle", {cx: u, cy: v, r: 3.2, fill: color, opacity, stroke: "#111a2a", "stroke-width": .65}));
        this.hits.push({x: u, y: v, label: `${value.name} · x = ${tickLabel(x)} · μ = ${tickLabel(mu)}`});
      }
    });
    if (this.alpha != null && this.alpha >= y0 && this.alpha <= y1) this.drawCutEdges(nodes, px, py);
  }

  drawCutAreas(nodes, px, py) {
    const [x0, x1, y0, y1] = this.view;
    const floor = Math.max(y0, this.alpha);
    const base = py(floor).toFixed(2);
    this.series.forEach((value, i) => {
      const color = this.series.length === 1 ? ILLUSTRATION_COLORS[2] : ILLUSTRATION_COLORS[i];
      const bars = [];
      for (const [x, mu] of value.points) {
        if (x + .5 <= x0 || x - .5 >= x1 || mu <= floor) continue;
        const left = px(Math.max(x0, x - .5)).toFixed(2);
        const right = px(Math.min(x1, x + .5)).toFixed(2);
        const top = py(Math.min(mu, y1)).toFixed(2);
        bars.push(`M${left} ${base}V${top}H${right}V${base}Z`);
      }
      if (bars.length) nodes.push(svg("path", {d: bars.join(""), fill: color, "fill-opacity": .34,
        "data-cut-area": value.name}));
    });
  }

  drawCutEdges(nodes, px, py) {
    const [x0, x1, y0] = this.view;
    const alphaY = py(this.alpha);
    const baseline = py(y0);
    this.series.forEach((value, i) => {
      const first = value.points.find(([x, mu]) => mu >= this.alpha);
      if (!first) return;
      const last = value.points.findLast(([x, mu]) => mu >= this.alpha);
      const edges = first === last ? [first[0]] : [first[0], last[0]];
      const color = this.series.length === 1 ? ILLUSTRATION_COLORS[2] : ILLUSTRATION_COLORS[i];
      for (const edge of edges) {
        if (edge < x0 || edge > x1) continue;
        const u = px(edge);
        const guide = svg("path", {d: `M${u} ${alphaY}V${baseline}m-3 0h6`, fill: "none", stroke: color,
          "stroke-width": 1.4, "stroke-dasharray": "4 3", "stroke-dashoffset": i * 3,
          "data-cut-edge": value.name});
        guide.append(svg("title", {}, `${value.name} · граница среза x = ${tickLabel(edge)}`));
        nodes.push(guide);
      }
    });
  }

  drawMembershipLines(nodes, px, py) {
    const {left, top, right, bottom} = this.frame;
    const clip = svg("clipPath", {id: this.lineClipId});
    clip.append(svg("rect", {x: left, y: top, width: right - left, height: bottom - top}));
    const defs = svg("defs");
    defs.append(clip);
    const curves = svg("g", {"clip-path": `url(#${this.lineClipId})`});
    const medoids = svg("g", {"clip-path": `url(#${this.lineClipId})`});
    this.series.forEach(value => {
      const {points, name, group, medoid} = value;
      const color = groupColor(group);
      const style = {"data-membership-line": name, "data-medoid": medoid, "opacity": medoid ? 1 : .22};
      const label = `${name} · группа ${group + 1}${medoid ? " · медоид" : ""}`;
      let mark;
      if (points.length === 1) {
        const [k, mu] = points[0];
        mark = svg("circle", {...style, cx: px(k), cy: py(mu), r: medoid ? 4 : 2.5, fill: color});
      } else {
        const d = points.map(([k, mu], index) => {
          const command = index && k === points[index - 1][0] + 1 ? "L" : "M";
          return `${command}${px(k).toFixed(2)} ${py(mu).toFixed(2)}`;
        }).join("");
        mark = svg("path", {...style, d, fill: "none", stroke: color,
          "stroke-width": medoid ? 3.2 : 1.2, "stroke-linejoin": "round"});
      }
      mark.append(svg("title", {}, label));
      (medoid ? medoids : curves).append(mark);
      if (medoid) {
        for (const [k, mu] of points) {
          const x = px(k);
          const y = py(mu);
          if (this.inside(x, y)) {
            this.hits.push({x, y, label: `${label} · k = ${tickLabel(k)} · μ = ${tickLabel(mu)}`});
          }
        }
      }
    });
    this.lineCutOverlay = svg("g");
    this.lineCutScales = {px, py};
    this.drawLineCuts();
    nodes.push(defs, curves, medoids, this.lineCutOverlay);
  }

  drawLineCuts() {
    const [x0, x1, y0, y1] = this.view;
    const {px, py} = this.lineCutScales;
    const {left, top, right, bottom} = this.frame;
    const nodes = [];
    const showThreshold = this.alpha >= y0 && this.alpha <= y1;
    const alphaY = py(this.alpha);
    if (showThreshold) {
      nodes.push(svg("line", {x1: left, x2: right, y1: alphaY, y2: alphaY, stroke: "#d0a8ff",
        "stroke-dasharray": "5 4", "data-membership-alpha": this.alpha}));
      nodes.push(svg("text", {x: right - 4, y: alphaY < top + 16 ? alphaY + 15 : alphaY - 5,
        "text-anchor": "end"}, `α = ${tickLabel(this.alpha)}`));
    }

    this.lineMedoids.forEach((value, lane) => {
      const first = value.points.find(([, mu]) => mu >= this.alpha);
      if (!first) return;
      const last = value.points.findLast(([, mu]) => mu >= this.alpha);
      const [from, to] = [first[0], last[0]];
      if (to < x0 || from > x1) return;
      const color = groupColor(value.group);
      const y = bottom + 34 + lane * MEDOID_LANE_HEIGHT;
      const mark = {"data-medoid-cut": value.name};
      const cut = from === to
        ? svg("circle", {...mark, cx: px(from), cy: y, r: 3.5, fill: color})
        : svg("line", {...mark, x1: px(Math.max(from, x0)), x2: px(Math.min(to, x1)),
          y1: y, y2: y, stroke: color, "stroke-width": 5, "stroke-linecap": "round"});
      cut.append(svg("title", {}, `Медоид ${value.name} · α-срез ${from === to
        ? tickLabel(from) : `${tickLabel(from)}…${tickLabel(to)}`}`));
      nodes.push(cut);
      if (showThreshold) {
        for (const edge of from === to ? [from] : [from, to]) {
          if (edge < x0 || edge > x1) continue;
          const x = px(edge);
          nodes.push(svg("line", {x1: x, x2: x, y1: alphaY, y2: bottom,
            stroke: color, "stroke-dasharray": "2 4", opacity: .65}));
        }
      }
    });
    this.lineCutOverlay.replaceChildren(...nodes);
  }

  drawScatter(nodes, px, py) {
    const [x0, x1, y0, y1] = this.view;
    const markers = [];
    this.values.forEach((value, i) => {
      const {n, p, mean, sigma, cut} = value;
      const [x, y] = this.coordinates[i];
      if (x < x0 || x > x1 || y < y0 || y > y1) return;
      const u = px(x);
      const v = py(y);
      const group = this.labels?.[i];
      const color = group == null ? ILLUSTRATION_COLORS[0] : groupColor(group);
      const medoid = this.medoids.has(i);
      if (medoid) {
        markers.push(svg("path", {d: `M${u} ${v-8} l8 8 -8 8 -8 -8Z`, fill: color,
          stroke: "#edf4ff", "stroke-width": 1.4}));
      } else {
        nodes.push(svg("circle", {cx: u, cy: v, r: 4.2, fill: color, "fill-opacity": .9, stroke: "#111a2a", "stroke-width": 1.2}));
      }
      const label = this.projection === "cuts"
        ? `${value.name} · [${tickLabel(cut.first)}; ${tickLabel(cut.last)}] · ℓ = ${tickLabel(x)} · m = ${tickLabel(y)}`
        : `${value.name} · n = ${n} · p = ${tickLabel(p)} · np = ${tickLabel(mean)} · σ = ${tickLabel(sigma)}`;
      const hit = {x: u, y: v, label: label + (group == null ? "" : ` · группа ${group + 1}`) + (medoid ? " · медоид" : "")};
      if (medoid) this.hits.unshift(hit);
      else this.hits.push(hit);
    });
    nodes.push(...markers);
  }
}
