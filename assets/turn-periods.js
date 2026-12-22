"use strict";

(() => {
    const chart = document.getElementById("forward_path");
    const payload = document.querySelector('[data-chart="forward_path"]');
    const toolbar = document.querySelector(".turn-date-toolbar");
    if (!chart || !payload || !toolbar) return;

    const data = JSON.parse(payload.textContent);
    const traces = data.data.filter(trace => trace.mode !== "markers" && Array.isArray(trace.x) && Array.isArray(trace.customdata));
    const current = traces.find(trace => trace.name === "Текущий период");
    if (!current) return;
    const toISO = value => {
        const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value || "");
        return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
    };
    const dates = new Map();
    const analog = new Map();
    for (const trace of traces) {
        trace.x.forEach((offset, index) => {
            const date = toISO(trace.customdata[index]?.[0]);
            if (!date) return;
            if (trace.name === "Текущий период" || trace.legendgroup === "scenarios" || trace.legendgroup === "bbg") dates.set(offset, date);
            if (trace.name === "Исторический аналог") analog.set(offset, date);
        });
    }
    const points = [...dates].sort((a, b) => a[0] - b[0]);
    if (points.length < 2) return;
    const first = points[0][1];
    const last = points[points.length - 1][1];
    const latest = toISO(current.customdata[current.customdata.length - 1][0]);
    const start = toolbar.querySelector('[name="start"]');
    const end = toolbar.querySelector('[name="end"]');
    const form = toolbar.querySelector("form");
    const short = date => date ? `${date.slice(8,10)}.${date.slice(5,7)}.${date.slice(2,4)}` : "";

    const notice = document.createElement("span");
    notice.className = "turn-period-notice";
    notice.setAttribute("role", "status");
    toolbar.insertAdjacentElement("afterend", notice);
    let activeRange = {
        from: points.find(([offset]) => offset >= data.layout.xaxis.range[0])?.[1] || first,
        to: last,
        preset: null,
    };

    async function setRange(from, to, preset) {
        const selected = points.filter(([, date]) => date >= from && date <= to);
        if (selected.length < 2) { notice.textContent = "В выбранном периоде недостаточно торговых дат"; return false; }
        if (!chart.layout || typeof Plotly === "undefined") { notice.textContent = "График еще загружается. Попробуйте снова"; return false; }
        const left = selected[0][0];
        const right = selected[selected.length - 1][0];
        const indices = [0, Math.round((selected.length - 1) / 3), Math.round(2 * (selected.length - 1) / 3), selected.length - 1];
        const shown = chart.clientWidth <= 520 ? [0, 1, 3] : [0, 1, 2, 3];
        const ticks = shown.map(index => selected[indices[index]]);
        const ratio = data.layout.yaxis.range[1] / data.layout.yaxis2.range[1];
        const values = [];
        for (const trace of traces) {
            const displayed = chart.data.find(item => item.name === trace.name);
            if (displayed && (displayed.visible === false || displayed.visible === "legendonly")) continue;
            trace.x.forEach((offset, index) => {
                if (offset < left || offset > right) return;
                const value = trace.customdata[index]?.[trace.legendgroup === "scenarios" ? 3 : 2];
                if (Number.isFinite(value)) values.push(trace.name === "Исторический аналог" ? value * ratio : value);
            });
        }
        const enabledTargets = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')].map(button => button.dataset.trace));
        values.push(...turnTargetValues([...document.querySelectorAll("[data-turn-target]")], enabledTargets, [left, right]));
        const padding = Math.max(1, (right - left) * .04);
        const update = {
            "xaxis.range": [left - padding, right + padding],
            "xaxis.autorange": false,
            "xaxis.tickvals": ticks.map(([offset]) => offset),
            "xaxis.ticktext": ticks.map(([offset, date]) => short(date) + (analog.get(offset) ? `<br>${short(analog.get(offset))}` : "")),
        };
        {
            const compact = chart.clientWidth <= 520;
            const visible = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')].map(button => button.dataset.trace));
            update.annotations = (data.layout.annotations || []).filter(note => {
                if (!visible.has(note.name) || note.x < left || note.x > right) return false;
                if (document.querySelector(".turn-target-cards") && isTurnEndpointAnnotation(note)) return false;
                const endpoint = (note.name === "Сценарий 1" || note.name === "Сценарий 2" || note.name?.startsWith("BBG ")) && note.text?.includes("<br>");
                return !compact || endpoint || ["◐", "◑"].includes(note.text) || right - note.x > (right - left) * .14;
            }).map(note => {
                const endpoint = (note.name === "Сценарий 1" || note.name === "Сценарий 2" || note.name?.startsWith("BBG ")) && note.text?.includes("<br>");
                return {
                    ...note, align:"left",
                    ...(endpoint ? {xref:"paper", x:1, xanchor:"left", xshift:compact ? 30 : 35, yshift:0} : {}),
                    text: typeof note.text === "string" ? (endpoint ? turnAnnotationText(note) : note.text) : note.text,
                    font: { ...note.font, size: ["◐", "◑"].includes(note.text) ? 22 : (compact ? 11 : 13) }, borderpad: 2,
                };
            });
            update.annotations = completeEndpointHalves(update.annotations);
            update.annotations.push({name:"axis-title", xref:"paper", yref:"paper", x:1, y:.5, xshift:document.querySelector(".turn-target-cards") ? (compact ? 48 : 50) : (compact ? 135 : 155),
                text:data.layout.yaxis?.title?.text || "", textangle:90, showarrow:false, font:{size:compact ? 11 : 13, color:"#203548"}});
        }
        if (values.length) {
            const low = Math.min(...values), high = Math.max(...values);
            const margin = Math.max((high - low) * .13, high * .015);
            update["yaxis.range"] = [low - margin, high + margin];
            update["yaxis.autorange"] = false;
            const enabled = new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')].map(button => button.dataset.trace));
            update["yaxis.tickmode"] = "array";
            update["yaxis.tickvals"] = turnAxisTicks(update["yaxis.range"], (data.layout.annotations || []).filter(note => enabled.has(note.name) && note.x >= left && note.x <= right));
            update["yaxis.ticktext"] = null;
            if (chart._fullLayout?.yaxis2 && chart.layout.yaxis2?.visible !== false) {
                update["yaxis2.range"] = update["yaxis.range"].map(value => value / ratio);
                update["yaxis2.autorange"] = false;
            }
        }
        const labelRange = update["yaxis.range"] || chart.layout.yaxis.range;
        const plotHeight = (chart.layout.height || 500) - (chart.layout.margin?.t || 0) - (chart.layout.margin?.b || 0);
        arrangeTurnLabels(update.annotations || [], labelRange, plotHeight);
        try {
            await Plotly.relayout(chart, update);
            updateTurnTargetCards(new Set([...document.querySelectorAll('[data-trace][aria-pressed="true"]')].map(button => button.dataset.trace)), [left, right]);
            toolbar.querySelectorAll("[data-turn-period]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.turnPeriod === preset)));
            if (start && end) { start.value = selected[0][1]; end.value = selected[selected.length - 1][1]; }
            activeRange = { from, to, preset };
            notice.textContent = "";
            return true;
        } catch (error) {
            console.error("Не удалось изменить период графика", error);
            notice.textContent = "Не удалось изменить период: " + (error?.message || String(error));
            return false;
        }
    }

    chart.addEventListener("turn-lines-changed", () => {
        setRange(activeRange.from, activeRange.to, activeRange.preset);
    });

    toolbar.addEventListener("click", event => {
        const button = event.target.closest("[data-turn-period]");
        if (!button || !toolbar.contains(button)) return;
        const preset = button.dataset.turnPeriod;
        const cutoff = new Date(`${latest}T00:00:00Z`);
        if (preset === "YTD") cutoff.setUTCMonth(0, 1);
        else if (preset !== "MAX") cutoff.setUTCMonth(cutoff.getUTCMonth() - parseInt(preset, 10) * (preset.endsWith("Y") ? 12 : 1));
        const from = preset === "MAX" ? first : cutoff.toISOString().slice(0, 10);
        setRange(from < first ? first : from, last, preset);
    });
    if (form && start && end) {
        start.min = end.min = first;
        start.max = end.max = last;
        start.value = points.find(([offset]) => offset >= data.layout.xaxis.range[0])?.[1] || first;
        end.value = last;
        form.addEventListener("submit", async event => {
            event.preventDefault();
            if (await setRange(start.value, end.value, null)) toolbar.querySelector("details").open = false;
        });
    }
})();
