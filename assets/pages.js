"use strict";

const legacyPages = new Map([
    ["quote", "drawdown.html"], ["drawdown", "drawdown.html"],
    ["status", "status.html"], ["indicators", "indicators.html"], ["analogs", "analogs.html"], ["turn", "turn.html"],
]);
const legacyPage = new URLSearchParams(location.search).get("page");
if (new URLSearchParams(location.search).get("from") === "analogs" &&
    ["drawdown", "indicators"].includes(document.querySelector(".stMain")?.dataset.page)) {
    const back = document.querySelector(".detail-back");
    if (back) {
        back.href = "analogs.html#indicator-notes-title";
        back.lastChild.textContent = " Назад";
    }
}
if (new URLSearchParams(location.search).get("from") === "status" &&
    ["analogs", "indicators"].includes(document.querySelector(".stMain")?.dataset.page)) {
    const back = document.querySelector(".detail-back");
    if (back) {
        const anchor = document.querySelector(".stMain")?.dataset.page === "analogs" ? "status-periods" : "status-indicators";
        back.href = `status.html#${anchor}`;
        back.lastChild.textContent = " Назад";
    }
}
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

function turnAnnotationText(note) {
    if (typeof note.text !== "string") return note.text;
    const parts = note.text.split("<br>").slice(0, 2);
    if (parts.length > 1 && !note.name?.startsWith("BBG ")) parts[1] = parts[1].split(" ")[0];
    return parts.join("<br>");
}

function initialTurnHidden(mobile) {
    return new Set(mobile ? ["Исторический аналог"] : []);
}

function isTurnEndpointAnnotation(note) {
    return (note.name === "Сценарий 1" || note.name === "Сценарий 2" || note.name?.startsWith("BBG ")) && note.text?.includes("<br>");
}
function turnTargetVisible(name, offset, visible, range) {
    return visible.has(name) && Number.isFinite(offset) && (!range || (offset >= range[0] && offset <= range[1]));
}
function turnTargetValues(cards, visible, range) {
    return cards.filter(card => turnTargetVisible(card.dataset.turnTarget, Number(card.dataset.turnOffset), visible, range))
        .map(card => Number(card.dataset.turnValue)).filter(Number.isFinite);
}

function turnTargetPositions(items, height, desiredGap = 4) {
    const ordered = items.map(item => ({...item})).sort((a,b) => a.center-b.center);
    if (!ordered.length || !(height > 0)) return [];
    const total = ordered.reduce((sum,item) => sum + item.height, 0);
    const gap = ordered.length > 1 ? Math.min(desiredGap, Math.max(0, (height-total)/(ordered.length-1))) : 0;
    ordered.forEach((item,index) => {
        item.top = Math.max(0, item.center-item.height/2);
        if (index) item.top = Math.max(item.top, ordered[index-1].top + ordered[index-1].height + gap);
    });
    const last = ordered.at(-1);
    last.top = Math.min(last.top, Math.max(0, height-last.height));
    for (let i=ordered.length-2; i>=0; i--) ordered[i].top = Math.min(ordered[i].top, ordered[i+1].top-ordered[i].height-gap);
    return ordered;
}
function placeTurnTargetCards(chart) {
    const panel = document.querySelector(".turn-target-cards");
    const full = chart?._fullLayout, axis = full?.yaxis;
    if (!panel || panel.hidden || !axis || typeof axis.l2p !== "function") return;
    const height = chart.clientHeight;
    if (!(height > 0)) return;
    panel.style.height = `${height}px`;
    const items = [...panel.querySelectorAll("[data-turn-target]")].filter(card => !card.hidden).map(card => ({
        card, center:full._size.t + axis.l2p(Number(card.dataset.turnValue)), height:card.offsetHeight
    })).filter(item => Number.isFinite(item.center) && item.height > 0);
    for (const item of turnTargetPositions(items, height)) item.card.style.top = `${Math.max(0,item.top)}px`;
}

function updateTurnTargetCards(visible, range) {
    const cards = [...document.querySelectorAll("[data-turn-target]")];
    for (const card of cards) card.hidden = !turnTargetVisible(card.dataset.turnTarget, Number(card.dataset.turnOffset), visible, range);
    const panel = document.querySelector(".turn-target-cards");
    if (panel) panel.hidden = !cards.some(card => !card.hidden);
    const chart = document.getElementById("forward_path");
    if (chart && typeof requestAnimationFrame === "function") requestAnimationFrame(() => placeTurnTargetCards(chart));
}

function turnAxisTicks(range, annotations) {
    const [low, high] = range;
    const span = high - low;
    if (!(span > 0)) return [];
    const base = 10 ** Math.floor(Math.log10(span / 4));
    const step = [1, 2, 5, 10].map(value => value * base).find(value => value >= span / 4);
    const values = [];
    for (let value = Math.ceil(low / step) * step; value <= high; value += step) {
        values.push(Number(value.toPrecision(10)));
    }
    return values;
}

function turnLabelOffset(value, range, height) {
    const [low, high] = range;
    const span = high - low;
    if (!(span > 0) || !(height > 0)) return 0;
    const position = (value - low) / span * height;
    const ticks = turnAxisTicks(range);
    const candidates = [0, 24, -24, 36, -36].filter(shift => position + shift >= 12 && position + shift <= height - 12);
    const distance = shift => ticks.length ? Math.min(...ticks.map(tick => Math.abs((value - tick) / span * height + shift))) : Infinity;
    return candidates.find(shift => distance(shift) >= 20) ?? candidates.sort((a,b) => distance(b) - distance(a))[0] ?? 0;
}

function arrangeTurnLabels(notes, range, height) {
    if (!range || !(height > 0) || !(range[1] > range[0])) return;
    const labels = notes.filter(note => note.xref === "paper" && (note.name === "Сценарий 1" || note.name === "Сценарий 2" || note.name?.startsWith("BBG ")) && Number.isFinite(note.y));
    const span = range[1] - range[0];
    const minimum = 14, maximum = Math.max(minimum, height - 14);
    const gap = Math.min(60, labels.length > 1 ? (maximum - minimum) / (labels.length - 1) : 60);
    const ordered = labels.map(note => ({note, natural:(note.y - range[0]) / span * height})).sort((a,b) => a.natural - b.natural);
    ordered.forEach((item,index) => { item.position = Math.max(minimum + index * gap, Math.min(maximum - (ordered.length - 1 - index) * gap, item.natural)); if (index) item.position = Math.max(item.position, ordered[index-1].position + gap); });
    for (let i=ordered.length-2; i>=0; i--) ordered[i].position = Math.min(ordered[i].position, ordered[i+1].position-gap);
    ordered.forEach(item => { item.note.yshift = item.position - item.natural; });
}

function turnLabelsForHeight(notes, range, height, margin) {
    const labels = notes.map(note => ({...note}));
    arrangeTurnLabels(labels, range, height - (margin?.t || 0) - (margin?.b || 0));
    return labels;
}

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

function spacedTurnDates(axis, width, margin) {
    if (axis?.tickmode !== "array" || !axis.tickvals || !axis.ticktext || !axis.range) return axis;
    const [start, end] = axis.range;
    const pixels = Math.max(1, width - (margin?.l || 0) - (margin?.r || 0));
    const span = end - start;
    if (!(span > 0)) return axis;
    const gap = span * 76 / pixels;
    const last = axis.tickvals.length - 1;
    const selected = [];
    axis.tickvals.forEach((value, index) => {
        if (index !== last && last > index && axis.tickvals[last] - value < gap) return;
        if (selected.length && value - axis.tickvals[selected[selected.length - 1]] < gap) return;
        selected.push(index);
    });
    return { ...axis, tickvals:selected.map(i => axis.tickvals[i]), ticktext:selected.map(i => axis.ticktext[i]) };
}

function chartLayoutForWidth(layout, width) {
    if (width > compactChartWidth) {
        if (!document.querySelector('[data-page="turn"]') || layout.yaxis2?.overlaying !== "y") return layout;
        const enabled = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')].map(button => button.dataset.trace));
        const annotations = (layout.annotations || []).map(note => {
            const endpoint = (note.name === "Сценарий 1" || note.name === "Сценарий 2" || note.name?.startsWith("BBG ")) && note.text?.includes("<br>");
            return endpoint ? { ...note, xref:"paper", x:1, xanchor:"left", xshift:35, align:"left", font:{ ...note.font, size:13 },
                yshift:note.name === "BBG медиана" ? -34 : turnLabelOffset(note.y, layout.yaxis.range, (layout.height || 500) - (layout.margin?.t || 0) - (layout.margin?.b || 0)),
                text:turnAnnotationText(note) } : { ...note };
        });
        arrangeTurnLabels(annotations.filter(note => enabled.has(note.name)), layout.yaxis.range, (layout.height || 500) - (layout.margin?.t || 0) - (layout.margin?.b || 0));
        annotations.push({name:"axis-title", xref:"paper", yref:"paper", x:1, y:.5, xshift:document.querySelector(".turn-target-cards") ? 50 : 155,
            text:layout.yaxis?.title?.text || "", textangle:90, showarrow:false, font:{size:13, color:"#203548"}});
        return { ...layout, xaxis:spacedTurnDates(layout.xaxis, width, layout.margin), margin:{ ...layout.margin, r:document.querySelector(".turn-target-cards") ? 70 : 175 }, annotations,
            yaxis2:{ ...layout.yaxis2, tickfont:{ ...layout.yaxis2.tickfont, size:13 } },
            yaxis:{ ...layout.yaxis, title:{text:""}, side:"right", tickmode:"array", tickfont:{...layout.yaxis.tickfont, size:13},
                tickvals:turnAxisTicks(layout.yaxis.range, (layout.annotations || []).filter(note => enabled.has(note.name))) } };
    }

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
        compact.margin.r = document.querySelector(".turn-target-cards") ? 62 : 150;
        compact.hoverlabel = { ...layout.hoverlabel, font: { ...layout.hoverlabel?.font, size: 12 } };
        compact.margin.t = 18;
        compact.margin.b = 78;
    }
    for (const [name, axis] of Object.entries(layout)) {
        if (horizontalAxis.test(name)) {
            compact[name] = { ...axis, tickfont: { ...axis.tickfont, size: 13 } };
            if (axis.tickmode === "array") {
                compact[name].tickangle = mobileReversal ? -35 : 0;
                compact[name].tickfont.size = 12;
                if ((width <= narrowDateWidth || mobileReversal) && axis.tickvals?.length === 4 && axis.ticktext?.length === 4) {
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
    if (mobileReversal) compact.xaxis = spacedTurnDates(compact.xaxis, width, compact.margin);
    if (mobileReversal && compact.yaxis) {
        compact.yaxis.title = { text:"" };
        compact.yaxis.tickfont = { ...compact.yaxis.tickfont, size:13 };
        const enabled = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')].map(button => button.dataset.trace));
        compact.yaxis.tickmode = "array";
        compact.yaxis.tickvals = turnAxisTicks(layout.yaxis.range, (layout.annotations || []).filter(note => enabled.has(note.name)));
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
        const bbg = compact.annotations.filter(note => note.name?.startsWith("BBG ") && visible.has(note.name));
        const displaced = [...scenarios, ...bbg].filter(note => ["●", "◐", "◑"].includes(note.text));
        const minimum = scenarios.filter(note => !["●", "◐", "◑"].includes(note.text)).reduce((best, note) => !best || note.y < best.y ? note : best, null);
        const endpoints = [...scenarios, ...bbg].filter(note => note.xanchor === "right" && note.text?.includes('<br>'));
        const analogVisible = visible.has("Исторический аналог");
        compact.annotations = [current, minimum, ...displaced, ...endpoints].filter((note, index, list) => note && list.indexOf(note) === index).map(note => ({
            ...note, ...(endpoints.includes(note) ? {xref:"paper", x:1, xanchor:"left"} : {xanchor:"center"}),
            xshift: endpoints.includes(note) ? 30 : 0, align:"left",
            yshift: endpoints.includes(note) ? (note.name === "BBG медиана" ? -34 : turnLabelOffset(note.y, layout.yaxis.range, compact.height - compact.margin.t - compact.margin.b)) : (displaced.includes(note) ? 0 : 18), borderpad: 2,
            text: endpoints.includes(note) ? turnAnnotationText(note) : note.text,
            font: { ...note.font, size: ["◐", "◑"].includes(note.text) ? 22 : (displaced.includes(note) ? 16 : 11) }
        }));
        arrangeTurnLabels(compact.annotations, layout.yaxis.range, compact.height - compact.margin.t - compact.margin.b);
        compact.annotations.push({name:"axis-title", xref:"paper", yref:"paper", x:1, y:.5, xshift:document.querySelector(".turn-target-cards") ? 48 : 135,
            text:layout.yaxis?.title?.text || "", textangle:90, showarrow:false, font:{size:11, color:"#203548"}});
    }
    return compact;
}

function visibleAnnotations(chart, layout) {
    if (chart.id !== "forward_path") return layout.annotations;
    const visible = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')]
        .map(button => button.dataset.trace));
    const cards = !!document.querySelector(".turn-target-cards");
    const notes = layout.annotations?.filter(note => (note.name === "axis-title" || visible.has(note.name)) && !(cards && isTurnEndpointAnnotation(note)));
    return completeEndpointHalves(notes || []);
}

function completeEndpointHalves(notes) {
    return notes.map(note => {
        if (!["◐", "◑"].includes(note.text)) return note;
        const partner = notes.some(other => other !== note && ["◐", "◑"].includes(other.text) && other.x === note.x && other.y === note.y);
        return partner ? note : { ...note, text: "●" };
    });
}

function watchChartWidth(chart, original, initialWidth) {
    const size = width => width <= narrowDateWidth ? "narrow" : width <= compactChartWidth ? "compact" : "wide";
    let currentSize = size(initialWidth);
    let currentWidth = initialWidth;
    let managedWidth = currentSize !== "wide" || chart.id === "forward_path";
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
            update["yaxis.side"] = "right";
            update["yaxis2.visible"] = width > compactChartWidth || analogVisible;
        }
        for (const [name, axis] of Object.entries(layout)) {
            if (horizontalAxis.test(name) || verticalAxis.test(name)) {
                for (const property of ["nticks", "tickmode", "tickangle", "tickfont", "tickvals", "ticktext", "title"]) {
                    update[name + "." + property] = axis[property] ?? null;
                }
            }
        }
        Plotly.relayout(chart, update);
    });
    observer.observe(chart.id === "forward_path" ? chart.parentElement : chart);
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
            const hidden = initialTurnHidden(true);
            for (const button of document.querySelectorAll("[data-trace]")) {
                button.setAttribute("aria-pressed", String(!hidden.has(button.dataset.trace)));
            }
            for (const trace of data) trace.visible = !hidden.has(trace.meta || trace.name);
        }
        const rendered = structuredClone(chartLayoutForWidth(layout, width));
        if (chart.id === "forward_path" && width <= compactChartWidth) {
            rendered.yaxis.side = "right";
            rendered.yaxis2.visible = false;
        }
        if (chart.id === "forward_path") rendered.annotations = visibleAnnotations(chart, rendered) || [];
        await Plotly.newPlot(chart, data, rendered, { responsive: true, displayModeBar: false });
        watchChartWidth(chart, layout, width);
        return chart;
    }));

    if (location.hash.startsWith("#indicator-")) {
        document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }
    const turnChart = charts.find(chart => chart.id === "forward_path");
    if (turnChart) {
        turnChart.on("plotly_afterplot", () => placeTurnTargetCards(turnChart));
        placeTurnTargetCards(turnChart);
        const fitTurnChart = () => {
            if (window.innerWidth <= 920) return;
            const available = Math.floor(window.innerHeight - turnChart.getBoundingClientRect().top - 20);
            const height = Math.min(650, Math.max(450, available));
            if (turnChart.layout.height !== height) {
                const annotations = turnLabelsForHeight(turnChart.layout.annotations || [], turnChart.layout.yaxis.range, height, turnChart.layout.margin);
                Plotly.relayout(turnChart, { height, annotations });
            }
        };
        fitTurnChart();
        window.addEventListener("resize", fitTurnChart);
        const buttons = [...document.querySelectorAll("[data-trace]")];
        updateTurnTargetCards(new Set(buttons.filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.dataset.trace)), turnChart.layout.xaxis.range);
        const scenarioCards = [...document.querySelectorAll("[data-scenario]")];
        const mobileChart = () => turnChart.clientWidth <= compactChartWidth;
        let selectedScenario = null;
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
            updateTurnTargetCards(visible, turnChart.layout.xaxis.range);
            const updates = { annotations: visibleAnnotations(turnChart, layout) || [] };
            if (mobileChart()) {
                const analogVisible = visible.has("Исторический аналог");
                updates["yaxis.side"] = "right";
                updates["yaxis2.visible"] = analogVisible;
                updates["margin.r"] = document.querySelector(".turn-target-cards") ? 62 : 125;
            }
            await Plotly.update(turnChart, { visible: turnChart.data.map(trace => visible.has(trace.meta || trace.name)) }, updates);
            await emphasizeScenario();
            turnChart.dispatchEvent(new Event("turn-lines-changed"));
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
    for (const toolbar of document.querySelectorAll(".chart-toolbar-group")) {
    const buttons = [...toolbar.querySelectorAll("[data-period]")];
    const form = toolbar.querySelector(".static-dates");
    const start = form.querySelector('[name="start"]');
    const end = form.querySelector('[name="end"]');
    const targets = toolbar.dataset.chartTarget ? charts.filter(chart => chart.id === toolbar.dataset.chartTarget) : charts;
    function applyRange(range, preset) {
        for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.period === preset));
        [start.value, end.value] = range;
        end.setCustomValidity("");
        for (const chart of targets) {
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
    bindChartDates(toolbar.querySelector(".static-custom"), form, applyRange);
    }
}

showCharts().catch(error => {
    console.error(error);
    for (const chart of document.querySelectorAll(".static-plot:empty")) {
        chart.textContent = "Не удалось отобразить график. Обновите страницу.";
    }
});

function methodPeriodRange(preset, minimum, maximum) {
    if (preset === "MAX") return [minimum, maximum];
    const end = new Date(`${maximum}T00:00:00Z`);
    let start;
    if (preset === "YTD") start = new Date(Date.UTC(end.getUTCFullYear(), 0, 1));
    else {
        const months = Number.parseInt(preset, 10) * (preset.endsWith("Y") ? 12 : 1);
        const day = end.getUTCDate();
        start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months, 1));
        const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
        start.setUTCDate(Math.min(day, last));
    }
    const iso = start.toISOString().slice(0, 10);
    return [iso < minimum ? minimum : iso, maximum];
}

function setupMethodPeriods() {
    for (const toolbar of document.querySelectorAll('.method-period-toolbar')) {
        const chart = toolbar.closest('.method-real-chart');
        const buttons = [...toolbar.querySelectorAll('[data-method-period]')];
        const form = toolbar.querySelector('.method-custom-dates');
        const toggle = toolbar.querySelector('.method-dates-toggle');
        const start = form.querySelector('[name="start"]');
        const end = form.querySelector('[name="end"]');
        const dates = chart.querySelectorAll('.method-real-dates time');
        const years = chart.querySelector('.method-real-years');
        const minTime = Date.parse(`${toolbar.dataset.min}T00:00:00Z`);
        const maxTime = Date.parse(`${toolbar.dataset.max}T00:00:00Z`);
        const day = 86_400_000;
        const timeSpan = Math.max(maxTime - minTime, day);
        const xFor = date => 8 + 984 * (Date.parse(`${date}T00:00:00Z`) - minTime) / timeSpan;
        const rows = [...chart.querySelectorAll('.method-real-row')].map(row => ({
            row, svg: row.querySelector('svg'), range: row.querySelector('div span'),
            points: [...row.querySelectorAll('circle[data-observed]')].map(node => ({
                date: node.dataset.observed, value: Number(node.dataset.value), y: Number(node.getAttribute('cy'))
            }))
        }));
        function render(from, until, preset) {
            for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.methodPeriod === preset));
            start.value = from; end.value = until;
            const first = xFor(from), last = xFor(until);
            const width = Math.max(last - first, 984 * day / timeSpan);
            const left = (first + last - width) / 2;
            for (const {row, svg, range, points} of rows) {
                const visible = points.filter(point => point.date >= from && point.date <= until);
                svg.style.visibility = visible.length ? '' : 'hidden';
                if (!visible.length) { range.textContent = 'Нет данных за период'; continue; }
                const low = Math.min(...visible.map(p => p.value)), high = Math.max(...visible.map(p => p.value));
                const ys = visible.map(p => p.y), top = Math.min(...ys), bottom = Math.max(...ys);
                const margin = Math.max((bottom - top) * .12, 1);
                svg.setAttribute('viewBox', `${left} ${top - margin} ${width} ${Math.max(2 * margin, bottom - top + 2 * margin)}`);
                const format = value => value.toLocaleString('ru-RU', {minimumFractionDigits:2, maximumFractionDigits:2});
                range.textContent = `${format(low)} - ${format(high)} ${row.dataset.unit}`;
                const grid = svg.querySelector('.method-real-grid');
                const mid = (top + bottom) / 2;
                grid.setAttribute('d', `M${left} ${top}h${width} M${left} ${mid}h${width} M${left} ${bottom}h${width}`);
            }
            for (const [node, value] of [[dates[0], from], [dates[1], until]]) {
                node.dateTime = value;
                const [y,m,d] = value.split('-'); node.textContent = `${d}.${m}.${y}`;
            }
            if (years) {
                years.replaceChildren();
                const fromYear = Number(from.slice(0,4)), endYear = Number(until.slice(0,4));
                const step = endYear - fromYear > 8 ? 5 : endYear - fromYear > 3 ? 2 : 1;
                for (let year = fromYear + 1; year <= endYear; year++) {
                    const date = `${year}-01-01`;
                    if (year % step || date >= until) continue;
                    const label = document.createElement('span'); label.textContent = String(year);
                    label.style.left = `${100 * (xFor(date) - first) / Math.max(last - first, 1)}%`;
                    years.appendChild(label);
                }
            }
        }
        for (const button of buttons) button.addEventListener('click', () => {
            const period = button.dataset.methodPeriod;
            render(...methodPeriodRange(period, toolbar.dataset.min, toolbar.dataset.max), period);
            form.hidden = true; toggle.setAttribute('aria-expanded', 'false');
        });
        toggle.addEventListener('click', () => { form.hidden = !form.hidden; toggle.setAttribute('aria-expanded', String(!form.hidden)); });
        form.addEventListener('submit', event => {
            event.preventDefault();
            end.setCustomValidity(start.value > end.value ? 'Дата окончания должна быть не раньше начала' : '');
            if (!form.reportValidity()) return;
            render(start.value, end.value, null); form.hidden = true; toggle.setAttribute('aria-expanded', 'false');
        });
    }
}
setupMethodPeriods();
