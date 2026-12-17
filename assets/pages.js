"use strict";

const legacyPages = new Map([
    ["quote", "drawdown.html"], ["drawdown", "drawdown.html"],
    ["status", "status.html"], ["analogs", "analogs.html"], ["turn", "turn.html"],
]);
const legacyPage = new URLSearchParams(location.search).get("page");
if (!location.pathname.endsWith(".html") || location.pathname.endsWith("/index.html")) {
    if (legacyPages.has(legacyPage)) location.replace(legacyPages.get(legacyPage));
}

const readJson = element => JSON.parse(element.textContent);
const rangesElement = document.querySelector("#chart-ranges");
const ranges = rangesElement && readJson(rangesElement);

const compactChartWidth = 520;
const narrowDateWidth = 360;
const horizontalAxis = /^xaxis\d*$/;
const verticalAxis = /^yaxis\d*$/;
const sourceLayouts = new WeakMap();
const chartSeries = new WeakMap();

function paddedDateRange(range) {
    const start = Date.parse(`${range[0]}T00:00:00Z`);
    const end = Date.parse(`${range[1]}T00:00:00Z`);
    const padding = Math.max(86400000, (end - start) * .04);
    return [range[0], new Date(end + padding).toISOString()];
}

function decodeChartValues(values) {
    if (Array.isArray(values) || ArrayBuffer.isView(values)) return values;
    if (!values?.bdata || !["f8", "f4"].includes(values.dtype)) return [];
    const binary = atob(values.bdata);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const step = values.dtype === "f8" ? 8 : 4;
    return Array.from({ length: bytes.length / step }, (_, index) =>
        step === 8 ? view.getFloat64(index * step, true) : view.getFloat32(index * step, true));
}

function periodAxisRanges(series, layout, range) {
    const grouped = new Map();
    for (const trace of series) {
        if (trace.visible === false || !trace.mode?.includes("lines")) continue;
        const axis = "yaxis" + (trace.yaxis || "y").slice(1);
        const values = grouped.get(axis) || [];
        for (let index = 0; index < trace.x.length && index < trace.values.length; index++) {
            const date = String(trace.x[index]).slice(0, 10);
            const value = trace.values[index];
            if (date >= range[0] && date <= range[1] && Number.isFinite(value)) values.push(value);
        }
        grouped.set(axis, values);
    }
    const result = {};
    for (const [axis, values] of grouped) {
        if (!values.length) continue;
        let low = Infinity, high = -Infinity;
        for (const value of values) { low = Math.min(low, value); high = Math.max(high, value); }
        if (layout[axis]?.type === "log") {
            if (low <= 0) continue;
            low = Math.log10(low); high = Math.log10(high);
        }
        const padding = Math.max((high - low) * .1, Math.abs(high) * .005, .01);
        result[axis] = [low - padding, high + padding];
    }
    return result;
}

function chartLayoutForWidth(layout, width) {
    if (width > compactChartWidth) return layout;

    const compact = { ...layout, width, margin: { ...layout.margin } };
    const pairedDates = layout.xaxis?.tickmode === "array";
    const secondScale = layout.yaxis2?.overlaying === "y";
    const mobileReversal = pairedDates && secondScale && document.querySelector('[data-page="turn"]');
    compact.margin.l = pairedDates ? 30 : 36;
    compact.margin.r = secondScale ? 30 : 10;
    if (pairedDates) {
        compact.height = Math.min(layout.height ?? 500, Math.max(300, Math.round(width * .8)));
        compact.margin.t = 14;
        compact.margin.b = 52;
    }
    if (mobileReversal) {
        compact.height = Math.min(330, Math.max(280, Math.round(width * .78)));
        compact.margin.l = 48;
        const analogVisible = document.querySelector('[data-trace="Исторический аналог"]')?.getAttribute("aria-pressed") === "true";
        compact.margin.r = analogVisible ? 48 : 16;
        compact.hoverlabel = { ...layout.hoverlabel, font: { ...layout.hoverlabel?.font, size: 12 } };
        compact.margin.t = 18;
        compact.margin.b = 58;
    }
    for (const [name, axis] of Object.entries(layout)) {
        if (horizontalAxis.test(name)) {
            compact[name] = { ...axis, tickfont: { ...axis.tickfont, size: 13 } };
            if (axis.tickmode === "array") {
                compact[name].tickangle = 0;
                compact[name].tickfont.size = 12;
                if (width <= narrowDateWidth && axis.tickvals?.length === 4 && axis.ticktext?.length === 4) {
                    const visibleIndices = [0, 1, 3];
                    compact[name].tickvals = visibleIndices.map(index => axis.tickvals[index]);
                    compact[name].ticktext = visibleIndices.map(index => axis.ticktext[index]);
                }
            } else {
                compact[name].nticks = 3;
            }
        }
        if (verticalAxis.test(name)) {
            compact[name] = { ...axis, nticks: 4, tickfont: { ...axis.tickfont, size: 13 } };
            if (axis.title) {
                compact[name].title = { ...axis.title, standoff: 4, font: { ...axis.title.font, size: 13 } };
            }
        }
    }
    if (mobileReversal && compact.xaxis?.range) {
        const [left, right] = compact.xaxis.range;
        const padding = Math.max(1, (right - left) * .04);
        compact.xaxis.range = [left - padding, right + padding];
    }
    if (layout.annotations) {
        compact.annotations = layout.annotations.map(note => {
            const annotation = { ...note, font: { ...note.font, size: 14 } };
            if (pairedDates && note.text?.includes('<br>')) annotation.yshift = 18;
            const lastTick = layout.xaxis?.tickvals?.at(-1);
            if (width <= narrowDateWidth && pairedDates && note.x === lastTick && note.xanchor === "right") {
                annotation.yshift = (note.yshift ?? 0) + 24;
            }
            return annotation;
        });
    }
    if (mobileReversal && compact.annotations) {
        const current = compact.annotations.find(note => note.name === "Текущий период" && note.x === 0);
        const visible = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')].map(button => button.dataset.trace));
        const scenarios = compact.annotations.filter(note => (note.name === "Сценарий 1" || note.name === "Сценарий 2") && visible.has(note.name));
        const minimum = scenarios.reduce((best, note) => !best || note.y < best.y ? note : best, null);
        compact.annotations = [current, minimum].filter(Boolean).map(note => ({
            ...note, xanchor: "center", xshift: 0, yshift: 18, borderpad: 2,
            font: { ...note.font, size: 13 }
        }));
    }
    return compact;
}

function visibleAnnotations(chart, layout) {
    if (chart.id !== "forward_path") return layout.annotations;
    const visible = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')]
        .map(button => button.dataset.trace));
    return layout.annotations?.filter(note => visible.has(note.name));
}

function watchChartWidth(chart, original, initialWidth) {
    const size = width => width <= narrowDateWidth ? "narrow" : width <= compactChartWidth ? "compact" : "wide";
    let currentSize = size(initialWidth);
    let currentWidth = initialWidth;
    let managedWidth = currentSize !== "wide";
    const observer = new ResizeObserver(([entry]) => {
        const width = Math.floor(entry.contentRect.width);
        if (!width || width === currentWidth) return;
        currentWidth = width;
        const nextSize = size(width);
        if (currentSize === nextSize) {
            if (managedWidth) Plotly.relayout(chart, { width });
            return;
        }
        currentSize = nextSize;
        managedWidth = true;
        const layout = chartLayoutForWidth(original, width);
        const update = {
            width,
            height: layout.height,
            "margin.l": layout.margin.l,
            "margin.r": layout.margin.r,
            "margin.b": layout.margin.b,
            "margin.t": layout.margin.t,
            annotations: visibleAnnotations(chart, layout) || [],
        };
        if (chart.id === "forward_path") {
            const analogVisible = document.querySelector('[data-trace="Исторический аналог"]')?.getAttribute("aria-pressed") === "true";
            update["yaxis.side"] = width <= compactChartWidth && !analogVisible ? "left" : "right";
            update["yaxis2.visible"] = width > compactChartWidth || analogVisible;
        }
        for (const [name, axis] of Object.entries(layout)) {
            if (horizontalAxis.test(name) || verticalAxis.test(name)) {
                for (const property of ["nticks", "tickangle", "tickfont", "tickvals", "ticktext", "title"]) {
                    update[name + "." + property] = axis[property] ?? null;
                }
            }
        }
        Plotly.relayout(chart, update);
    });
    observer.observe(chart);
}

function bindChartDates(button, form, applyRange) {
    const { start, end } = form.elements;
    function setOpen(open) {
        form.hidden = !open;
        button.setAttribute("aria-expanded", String(open));
    }

    button.addEventListener("click", () => setOpen(form.hidden));
    form.addEventListener("input", () => end.setCustomValidity(""));
    form.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        setOpen(false);
        button.focus();
    });
    form.addEventListener("submit", event => {
        event.preventDefault();
        if (start.value >= end.value) {
            end.setCustomValidity("Дата окончания должна быть позже даты начала");
            end.reportValidity();
            return;
        }
        applyRange([start.value, end.value]);
        setOpen(false);
        button.focus();
    });
}

async function showCharts() {
    const charts = await Promise.all([...document.querySelectorAll("[data-chart]")].map(async element => {
        const { data, layout } = readJson(element);
        const chart = document.getElementById(element.dataset.chart);
        if (ranges) {
            for (const axis of Object.keys(layout).filter(key => horizontalAxis.test(key))) {
                layout[axis].range = paddedDateRange(ranges["10Y"]);
            }
            const series = data.filter(trace => trace.mode?.includes("lines") && Array.isArray(trace.x))
                .map(trace => ({ x: trace.x, values: decodeChartValues(trace.y), yaxis: trace.yaxis, mode: trace.mode, visible: trace.visible }));
            chartSeries.set(chart, series);
            for (const [axis, range] of Object.entries(periodAxisRanges(series, layout, ranges["10Y"]))) {
                Object.assign(layout[axis], { range, autorange: false, tickmode: "auto", tickvals: null });
            }
        }
        sourceLayouts.set(chart, layout);
        const width = chart.clientWidth;
        if (chart.id === "forward_path" && width <= compactChartWidth) {
            const hidden = new Set(["Исторический аналог", "Сценарий 2"]);
            for (const button of document.querySelectorAll("[data-trace]")) {
                button.setAttribute("aria-pressed", String(!hidden.has(button.dataset.trace)));
            }
            for (const trace of data) trace.visible = !hidden.has(trace.meta || trace.name);
        }
        const rendered = structuredClone(chartLayoutForWidth(layout, width));
        if (chart.id === "forward_path" && width <= compactChartWidth) {
            rendered.yaxis.side = "left";
            rendered.yaxis2.visible = false;
        }
        await Plotly.newPlot(chart, data, rendered, { responsive: true, displayModeBar: false });
        watchChartWidth(chart, layout, width);
        return chart;
    }));

    const turnChart = charts.find(chart => chart.id === "forward_path");
    if (turnChart) {
        const fitTurnChart = () => {
            if (window.innerWidth <= 920) return;
            const available = Math.floor(window.innerHeight - turnChart.getBoundingClientRect().top - 20);
            const height = Math.min(500, Math.max(280, available));
            if (turnChart.layout.height !== height) Plotly.relayout(turnChart, { height });
        };
        fitTurnChart();
        window.addEventListener("resize", fitTurnChart);
        const periodButtons = [...document.querySelectorAll("[data-turn-period]")];
        const datePanel = document.querySelector(".turn-date-custom");
        const form = datePanel?.querySelector("form");
        const points = new Map();
        const analogDates = new Map();
        const isoDate = value => {
            const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value || "");
            return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
        };
        for (const trace of turnChart.data) {
            if (trace.mode === "markers" || !trace.customdata) continue;
            trace.x.forEach((offset, index) => {
                const datum = trace.customdata[index];
                if (trace.name === "Текущий период" || trace.legendgroup === "scenarios") {
                    const date = isoDate(datum[0]);
                    if (date) points.set(offset, date);
                }
                if (trace.name === "Исторический аналог") analogDates.set(offset, isoDate(datum[0]));
                if (trace.legendgroup === "scenarios") analogDates.set(offset, isoDate(datum[2]));
            });
        }
        const ordered = [...points].sort((a, b) => a[0] - b[0]);
        if (form && ordered.length > 1) {
            const { start, end } = form.elements;
            const first = ordered[0][1], last = ordered.at(-1)[1];
            start.min = end.min = first;
            start.max = end.max = last;
            const initialLeft = sourceLayouts.get(turnChart).xaxis.range?.[0];
            start.value = ordered.find(([offset]) => offset >= initialLeft)?.[1] || first;
            end.value = last;
            const shortDate = date => date ? `${date.slice(8,10)}.${date.slice(5,7)}.${date.slice(2,4)}` : "";
            const applyDates = (from, to, preset) => {
                const matching = ordered.filter(([, date]) => date >= from && date <= to);
                if (matching.length < 2) {
                    end.setCustomValidity("Выберите период минимум из двух торговых дат");
                    end.reportValidity();
                    return false;
                }
                end.setCustomValidity("");
                const left = matching[0][0], right = matching.at(-1)[0];
                const indexes = [...new Set([0, Math.round((matching.length - 1) / 3), Math.round(2 * (matching.length - 1) / 3), matching.length - 1])];
                const tickvals = indexes.map(index => matching[index][0]);
                const ticktext = indexes.map(index => {
                    const [offset, date] = matching[index];
                    const analog = analogDates.get(offset);
                    return shortDate(date) + (analog ? `<br>${shortDate(analog)}` : "");
                });
                const axis = sourceLayouts.get(turnChart).xaxis;
                Object.assign(axis, {range: [left, right], tickvals, ticktext});
                const layout = sourceLayouts.get(turnChart);
                const ratio = layout.yaxis.range[1] / layout.yaxis2.range[1];
                const values = [];
                for (const trace of turnChart.data) {
                    if (trace.mode === "markers" || !trace.customdata) continue;
                    trace.x.forEach((offset, index) => {
                        if (offset < left || offset > right) return;
                        const value = trace.customdata[index]?.[trace.legendgroup === "scenarios" ? 3 : 2];
                        if (Number.isFinite(value)) values.push(trace.name === "Исторический аналог" ? value * ratio : value);
                    });
                }
                const extra = Math.max(1, (right - left) * .04);
                const update = {"xaxis.range": [left - extra, right + extra], "xaxis.tickvals": tickvals, "xaxis.ticktext": ticktext};
                if (values.length) {
                    const low = Math.min(...values), high = Math.max(...values);
                    const padding = Math.max((high - low) * .13, high * .015);
                    const range = [low - padding, high + padding];
                    update["yaxis.range"] = range;
                    update["yaxis2.range"] = range.map(value => value / ratio);
                }
                Plotly.relayout(turnChart, update);
                start.value = matching[0][1]; end.value = matching.at(-1)[1];
                periodButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.turnPeriod === preset)));
                return true;
            };
            const current = turnChart.data.find(trace => trace.name === "Текущий период");
            const latest = isoDate(current?.customdata?.at(-1)?.[0]) || last;
            for (const button of periodButtons) {
                const preset = button.dataset.turnPeriod;
                const cutoff = new Date(`${latest}T00:00:00Z`);
                if (preset !== "MAX") cutoff.setUTCMonth(cutoff.getUTCMonth() - parseInt(preset) * (preset.endsWith("Y") ? 12 : 1));
                const from = preset === "MAX" ? first : cutoff.toISOString().slice(0, 10);
                button.addEventListener("click", () => applyDates(from < first ? first : from, last, preset));
            }
            form.addEventListener("input", () => end.setCustomValidity(""));
            form.addEventListener("submit", event => {
                event.preventDefault();
                if (applyDates(start.value, end.value, null)) datePanel.open = false;
            });
        }
        const buttons = [...document.querySelectorAll("[data-trace]")];
        const scenarioCards = [...document.querySelectorAll("[data-scenario]")];
        const mobileChart = () => turnChart.clientWidth <= compactChartWidth;
        let selectedScenario = mobileChart() ? "Сценарий 1" : null;
        if (selectedScenario) {
            for (const card of scenarioCards) {
                const selected = card.dataset.scenario === selectedScenario;
                card.classList.toggle("is-highlighted", selected);
                card.setAttribute("aria-pressed", String(selected));
            }
        }
        async function emphasizeScenario() {
            const active = selectedScenario;
            for (const card of scenarioCards) {
                card.classList.toggle("is-highlighted", card.dataset.scenario === active);
                card.setAttribute("aria-pressed", String(card.dataset.scenario === selectedScenario));
            }
            const names = new Set(scenarioCards.map(card => card.dataset.scenario));
            const opacity = turnChart.data.map(trace => {
                const name = trace.meta || trace.name;
                return active && names.has(name) && name !== active ? .22 : 1;
            });
            await Plotly.restyle(turnChart, { opacity });
            for (const name of names) {
                const indexes = turnChart.data.map((trace, index) => trace.name === name ? index : -1).filter(index => index >= 0);
                if (indexes.length) await Plotly.restyle(turnChart, { 'line.width': active === name ? 1.6 : 1.2 }, indexes);
            }
            const layout = chartLayoutForWidth(sourceLayouts.get(turnChart), turnChart.clientWidth);
            const annotations = (visibleAnnotations(turnChart, layout) || []).map(note => ({
                ...note, opacity: active && names.has(note.name) && note.name !== active ? .25 : 1
            }));
            await Plotly.relayout(turnChart, { annotations });
        }
        async function applyLines() {
            const visible = new Set(buttons.filter(item => item.getAttribute("aria-pressed") === "true")
                .map(item => item.dataset.trace));
            const layout = chartLayoutForWidth(sourceLayouts.get(turnChart), turnChart.clientWidth);
            const updates = { annotations: visibleAnnotations(turnChart, layout) || [] };
            if (mobileChart()) {
                const analogVisible = visible.has("Исторический аналог");
                updates["yaxis.side"] = analogVisible ? "right" : "left";
                updates["yaxis2.visible"] = analogVisible;
                updates["margin.r"] = analogVisible ? 48 : 16;
            }
            await Plotly.update(turnChart, { visible: turnChart.data.map(trace => visible.has(trace.meta || trace.name)) }, updates);
            await emphasizeScenario();
        }
        for (const card of scenarioCards) {
            card.addEventListener('click', async () => {
                if (mobileChart()) {
                    selectedScenario = card.dataset.scenario;
                    for (const button of buttons) {
                        if (button.dataset.trace === "Сценарий 1" || button.dataset.trace === "Сценарий 2") {
                            button.setAttribute("aria-pressed", String(button.dataset.trace === selectedScenario));
                        }
                    }
                    await applyLines();
                } else {
                    selectedScenario = selectedScenario === card.dataset.scenario ? null : card.dataset.scenario;
                    await emphasizeScenario();
                }
            });
        }
        for (const button of buttons) {
            button.addEventListener("click", async () => {
                button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
                if (mobileChart() && button.dataset.trace.startsWith("Сценарий ")) {
                    const active = buttons.filter(item => item.dataset.trace.startsWith("Сценарий ") && item.getAttribute("aria-pressed") === "true");
                    selectedScenario = active.length === 1 ? active[0].dataset.trace : null;
                }
                await applyLines();
            });
        }
    }

    if (!ranges) return;
    const buttons = [...document.querySelectorAll("[data-period]")];
    const form = document.querySelector("#chart-dates");
    const { start, end } = form.elements;
    function applyRange(range, preset) {
        for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.period === preset));
        [start.value, end.value] = range;
        end.setCustomValidity("");
        for (const chart of charts) {
            const update = {};
            for (const axis of Object.keys(chart.layout).filter(key => horizontalAxis.test(key))) {
                update[axis + ".range"] = paddedDateRange(range);
            }
            const source = sourceLayouts.get(chart);
            for (const [axis, limits] of Object.entries(periodAxisRanges(chartSeries.get(chart) || [], source, range))) {
                update[axis + ".range"] = limits;
                update[axis + ".autorange"] = false;
                update[axis + ".tickmode"] = "auto";
                update[axis + ".tickvals"] = null;
                Object.assign(source[axis], { range: limits, autorange: false, tickmode: "auto", tickvals: null });
            }
            Plotly.relayout(chart, update);
        }
    }
    for (const button of buttons) {
        button.addEventListener("click", () => applyRange(ranges[button.dataset.period], button.dataset.period));
    }
    bindChartDates(document.querySelector('[aria-controls="chart-dates"]'), form, applyRange);
}

showCharts().catch(error => {
    console.error(error);
    for (const chart of document.querySelectorAll(".static-plot:empty")) {
        chart.textContent = "Не удалось отобразить график. Обновите страницу.";
    }
});
