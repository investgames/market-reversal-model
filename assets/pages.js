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

async function showCharts() {
    const charts = await Promise.all([...document.querySelectorAll("[data-chart]")].map(async element => {
        const { data, layout } = readJson(element);
        const chart = document.getElementById(element.dataset.chart);
        if (ranges) {
            for (const axis of Object.keys(layout).filter(key => /^xaxis\d*$/.test(key))) {
                layout[axis].range = ranges["15Y"];
            }
        }
        await Plotly.newPlot(chart, data, layout, { responsive: true, displayModeBar: false });
        return chart;
    }));

    const turnChart = charts.find(chart => chart.id === "forward_path");
    if (turnChart) {
        const annotations = turnChart.layout.annotations;
        const buttons = [...document.querySelectorAll("[data-trace]")];
        for (const button of buttons) {
            button.addEventListener("click", async () => {
                button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
                const visible = new Set(buttons.filter(item => item.getAttribute("aria-pressed") === "true")
                    .map(item => item.dataset.trace));
                await Plotly.update(turnChart, { visible: turnChart.data.map(trace => visible.has(trace.meta || trace.name)) },
                    { annotations: annotations.filter(note => visible.has(note.name)) });
            });
        }
    }

    if (!ranges) return;
    const buttons = [...document.querySelectorAll("[data-period]")];
    const form = document.querySelector(".static-dates");
    const start = form.elements.start;
    const end = form.elements.end;
    function applyRange(range, preset) {
        for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.period === preset));
        [start.value, end.value] = range;
        for (const chart of charts) {
            const update = {};
            for (const axis of Object.keys(chart.layout).filter(key => /^xaxis\d*$/.test(key))) {
                update[axis + ".range"] = range;
            }
            Plotly.relayout(chart, update);
        }
    }
    for (const button of buttons) {
        button.addEventListener("click", () => applyRange(ranges[button.dataset.period], button.dataset.period));
    }
    start.addEventListener("input", () => end.setCustomValidity(""));
    end.addEventListener("input", () => end.setCustomValidity(""));
    form.addEventListener("submit", event => {
        event.preventDefault();
        if (start.value >= end.value) {
            end.setCustomValidity("Дата окончания должна быть позже даты начала");
            end.reportValidity();
            return;
        }
        applyRange([start.value, end.value]);
        form.closest("details").open = false;
    });
}

showCharts().catch(error => {
    console.error(error);
    for (const chart of document.querySelectorAll(".static-plot:empty")) {
        chart.textContent = "Не удалось отобразить график. Обновите страницу.";
    }
});
