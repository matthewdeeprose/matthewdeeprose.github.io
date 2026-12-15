var chartjs2music = (function (c2mChart) {
    'use strict';

    const calcMedian = (nums) => (nums.length % 2) ? nums[Math.floor(nums.length / 2)] : (nums[nums.length / 2] + nums[nums.length / 2 - 1]) / 2;
    const fiveNumberSummary = (nums) => {
        const sortedNumbers = nums.sort();
        let min, max, q1, q3;
        const datamin = Math.min(...sortedNumbers);
        const datamax = Math.max(...sortedNumbers);
        const median = calcMedian(sortedNumbers);
        const length = sortedNumbers.length;
        if (length % 2) {
            q1 = calcMedian(sortedNumbers.slice(0, Math.floor(length / 2)));
            q3 = calcMedian(sortedNumbers.slice(Math.ceil(length % 2)));
        }
        else {
            q1 = calcMedian(sortedNumbers.slice(0, length / 2 - 1));
            q3 = calcMedian(sortedNumbers.slice(length / 2));
        }
        const iqr = q3 - q1;
        if (datamax < q3 + iqr) {
            max = datamax;
        }
        else {
            max = sortedNumbers.reverse().find((num) => num < datamax) ?? datamax;
        }
        if (datamin < q1 - iqr) {
            min = datamin;
        }
        else {
            min = sortedNumbers.reverse().find((num) => num < datamin) ?? datamin;
        }
        const outlier = sortedNumbers.filter((num) => num < min || num > max);
        return {
            low: min,
            high: max,
            median,
            q1,
            q3,
            ...(outlier.length > 0 ? { outlier } : {})
        };
    };
    const whichBoxData = (data) => {
        return data.map((row, index) => {
            if (typeof row === "object" && "min" in row) {
                return {
                    ...row,
                    low: row.min,
                    high: row.max,
                    x: index,
                    ...("outliers" in row ? { outlier: row.outliers } : {})
                };
            }
            if (Array.isArray(row)) {
                return {
                    ...fiveNumberSummary(row),
                    x: index
                };
            }
        });
    };
    const processBoxData = (data) => {
        if (data.datasets.length === 1) {
            return {
                data: whichBoxData(data.datasets[0].data)
            };
        }
        const groups = [];
        const result = {};
        data.datasets.forEach((obj, index) => {
            const groupName = obj.label ?? `Group ${index + 1}`;
            groups.push(groupName);
            result[groupName] = whichBoxData(obj.data);
        });
        return { groups, data: result };
    };

    const chartStates = new Map();
    const chartjs_c2m_converter = {
        bar: "bar",
        line: "line",
        pie: "pie",
        polarArea: "bar",
        doughnut: "pie",
        boxplot: "box",
        radar: "bar",
        wordCloud: "bar",
        scatter: "scatter",
        matrix: "matrix"
    };
    const processChartType = (chart) => {
        const topLevelType = chart.config.type;
        const panelTypes = chart.data.datasets.map(({ type }) => type ?? topLevelType);
        const invalid = panelTypes.find((t) => !(t in chartjs_c2m_converter));
        if (invalid) {
            return {
                valid: false,
                invalidType: invalid
            };
        }
        if ([...new Set(panelTypes)].length === 1) {
            return {
                valid: true,
                c2m_types: chartjs_c2m_converter[panelTypes[0]]
            };
        }
        return {
            valid: true,
            c2m_types: panelTypes.map((t) => chartjs_c2m_converter[t])
        };
    };
    const generateAxisInfo = (chartAxisInfo, chart) => {
        const axis = {};
        if (chartAxisInfo?.min !== undefined) {
            if (typeof chartAxisInfo.min === "string") {
                axis.minimum = chart.data.labels.indexOf(chartAxisInfo.min);
            }
            else {
                axis.minimum = chartAxisInfo.min;
            }
        }
        if (chartAxisInfo?.max !== undefined) {
            if (typeof chartAxisInfo.max === "string") {
                axis.maximum = chart.data.labels.indexOf(chartAxisInfo.max);
            }
            else {
                axis.maximum = chartAxisInfo.max;
            }
        }
        const label = chartAxisInfo?.title?.text;
        if (label) {
            axis.label = label;
        }
        if (chartAxisInfo?.type === "logarithmic") {
            axis.type = "log10";
        }
        return axis;
    };
    const generateAxes = (chart, options) => {
        const axes = {
            x: {
                ...generateAxisInfo(chart.options?.scales?.x, chart),
            },
            y: {
                format: options?.axes?.y?.format || ((value) => value.toLocaleString()),
                ...generateAxisInfo(chart.options?.scales?.y, chart),
            }
        };
        const xAxisValueLabels = chart.data.labels.slice(0);
        if (xAxisValueLabels.length > 0) {
            axes.x.valueLabels = xAxisValueLabels;
        }
        return axes;
    };
    const whichDataStructure = (data) => {
        if (Array.isArray(data[0])) {
            return data.map((arr, x) => {
                let [low, high] = arr.sort();
                return { x, low, high };
            });
        }
        return data;
    };
    const labelIndex = (labels, value) => {
        let index = labels.indexOf(value);
        if (index === -1) {
            labels.push(value);
            index = labels.length - 1;
        }
        return index;
    };
    const processMatrixDataPoints = (data, datasetIndex, xLabels, yLabels) => {
        return data.map((point, index) => {
            const x = typeof point.x === "string" ? labelIndex(xLabels, point.x) : point.x;
            const y = typeof point.y === "string" ? labelIndex(yLabels, point.y) : point.y;
            return {
                ...point,
                x,
                y,
                custom: {
                    ...point.custom,
                    group: datasetIndex,
                    datasetIndex,
                    index
                }
            };
        });
    };
    const processMatrixData = (data) => {
        const xLabels = [];
        const yLabels = [];
        // Chart2Music represents matrix rows as groups and columns as points within
        // each group. This preserves two-dimensional keyboard navigation.
        const result = {};
        data.datasets.forEach((obj, index) => {
            const points = processMatrixDataPoints(obj.data, index, xLabels, yLabels);
            points.forEach((point) => {
                const rowLabel = typeof point.y === "number" && yLabels[point.y] !== undefined
                    ? yLabels[point.y]
                    : String(point.y);
                const groupName = data.datasets.length === 1
                    ? rowLabel
                    : `${obj.label ?? `Group ${index + 1}`}: ${rowLabel}`;
                if (!result[groupName]) {
                    result[groupName] = [];
                }
                result[groupName].push(point);
            });
        });
        Object.values(result).forEach((row) => row.sort((a, b) => a.x - b.x));
        return { groups: Object.keys(result), data: result, xLabels, yLabels };
    };
    const scrubX = (data) => {
        const blackboard = JSON.parse(JSON.stringify(data));
        let labels = [];
        if (Array.isArray(data)) {
            // console.log("not grouped");
            // Not grouped
            blackboard.forEach((item, x) => {
                if (typeof item === "object" && item !== null && "x" in item) {
                    labels.push(item.x);
                    item.x = x;
                }
            });
            return { labels, data: blackboard };
        }
        else {
            // Grouped
            return undefined;
        }
    };
    const processData = (data, c2m_types) => {
        if (c2m_types === "box") {
            return processBoxData(data);
        }
        if (c2m_types === "matrix") {
            return processMatrixData(data);
        }
        let groups = [];
        if (data.datasets.length === 1) {
            return {
                data: whichDataStructure(data.datasets[0].data)
            };
        }
        const result = {};
        data.datasets.forEach((obj, index) => {
            const groupName = obj.label ?? `Group ${index + 1}`;
            groups.push(groupName);
            result[groupName] = whichDataStructure(obj.data);
        });
        return { groups, data: result };
    };
    const determineChartTitle = (options) => {
        if (options.plugins?.title?.text) {
            if (Array.isArray(options.plugins.title.text)) {
                return options.plugins.title.text.join(", ");
            }
            return options.plugins.title.text;
        }
        return "";
    };
    const determineCCElement = (canvas, provided) => {
        if (provided) {
            return provided;
        }
        const cc = document.createElement("div");
        canvas.insertAdjacentElement("afterend", cc);
        return cc;
    };
    const createDataSnapshot = (chart) => {
        return JSON.stringify({
            datasets: chart.data.datasets.map(ds => ds.data),
            labels: chart.data.labels
        });
    };
    const displayPoint = (chart) => {
        if (!chartStates.has(chart)) {
            return;
        }
        const { c2m: ref } = chartStates.get(chart);
        const { point, index } = ref.getCurrent();
        // Use Chart2Music's internal visible group tracking
        // @ts-ignore - accessing internal Chart2Music property
        const visibleGroupIndices = ref._visible_group_indices?.slice(1) || [];
        try {
            const highlightElements = [];
            if ("custom" in point) {
                const customPoint = point;
                highlightElements.push({
                    datasetIndex: customPoint.custom.datasetIndex ?? customPoint.custom.group,
                    index: customPoint.custom.index
                });
            }
            else {
                // For stacked charts, Chart2Music includes an "All" group at index 0,
                // so we subtract 1 to get the actual dataset index
                visibleGroupIndices.forEach((groupIndex) => {
                    highlightElements.push({
                        datasetIndex: groupIndex - 1,
                        index
                    });
                });
            }
            chart?.setActiveElements(highlightElements);
            chart?.tooltip?.setActiveElements(highlightElements, {});
            chart?.update();
        }
        catch (e) {
            // console.warn(e);
        }
    };
    const generateChart = (chart, options) => {
        const { valid, c2m_types, invalidType } = processChartType(chart);
        if (!valid) {
            options.errorCallback?.(`Unable to connect chart2music to chart. The chart is of type "${invalidType}", which is not one of the supported chart types for this plugin. This plugin supports: ${Object.keys(chartjs_c2m_converter).join(", ")}`);
            return;
        }
        let axes = generateAxes(chart, options);
        if (chart.config.type === "wordCloud") {
            delete axes.x.minimum;
            delete axes.x.maximum;
            delete axes.y.minimum;
            delete axes.y.maximum;
            if (!axes.x.label) {
                axes.x.label = "Word";
            }
            if (!axes.y.label) {
                axes.y.label = "Emphasis";
            }
        }
        // Generate CC element
        const cc = determineCCElement(chart.canvas, options.cc);
        const processedData = processData(chart.data, c2m_types);
        const { data } = processedData;
        // lastDataObj = JSON.stringify(data);
        if (c2m_types === "matrix") {
            if (processedData.xLabels?.length > 0) {
                axes.x.valueLabels = processedData.xLabels.slice(0);
            }
            if (processedData.yLabels?.length > 0) {
                // Category labels provide the Matrix Plot's Y-axis formatter.
                // The general numeric formatter would otherwise announce row indexes.
                delete axes.y.format;
                axes.y.valueLabels = processedData.yLabels.slice(0);
            }
        }
        let scrub = scrubX(data);
        if (scrub?.labels && scrub?.labels?.length > 0) { // Something was scrubbed
            if (!chart.data.labels || chart.data.labels.length === 0) {
                axes.x.valueLabels = scrub.labels.slice(0);
            }
        }
        if (c2m_types === "scatter") {
            delete scrub?.data;
            delete axes.x.valueLabels;
        }
        axes = {
            ...axes,
            x: {
                ...axes.x,
                ...(options.axes?.x)
            },
            y: {
                ...axes.y,
                ...(options.axes?.y)
            },
        };
        // Start with plugin's internal onFocusCallback
        const pluginOnFocusCallback = () => {
            displayPoint(chart);
        };
        // Merge user's options, wrapping onFocusCallback if provided
        const userOptions = options.options || {};
        const userOnFocusCallback = userOptions.onFocusCallback;
        const c2mOptions = {
            cc,
            element: chart.canvas,
            type: c2m_types,
            data: scrub?.data ?? data,
            title: determineChartTitle(chart.options),
            axes,
            options: {
                ...userOptions,
                onFocusCallback: userOnFocusCallback
                    ? (point) => {
                        pluginOnFocusCallback();
                        userOnFocusCallback(point);
                    }
                    : pluginOnFocusCallback
            }
        };
        if (Array.isArray(c2mOptions.data)) {
            if (isNaN(c2mOptions.data[0])) {
                c2mOptions.data = c2mOptions.data.map((point, index) => {
                    return {
                        ...point,
                        custom: {
                            ...point.custom,
                            group: point.custom?.group ?? 0,
                            index: point.custom?.index ?? index
                        }
                    };
                });
            }
            else {
                c2mOptions.data = c2mOptions.data.map((num, index) => {
                    return {
                        x: index,
                        y: num,
                        custom: {
                            group: 0,
                            index
                        }
                    };
                });
            }
        }
        else {
            const dataObj = c2mOptions.data;
            const groups = Object.keys(dataObj);
            groups.forEach((groupName, groupNumber) => {
                if (!isNaN(dataObj[groupName][0])) {
                    dataObj[groupName] = dataObj[groupName].map((num, index) => {
                        return {
                            x: index,
                            y: num,
                            custom: {
                                group: groupNumber,
                                index
                            }
                        };
                    });
                }
                else {
                    dataObj[groupName] = dataObj[groupName].map((point, index) => {
                        return {
                            ...point,
                            custom: {
                                ...point.custom,
                                group: point.custom?.group ?? groupNumber,
                                index: point.custom?.index ?? index
                            }
                        };
                    });
                }
            });
        }
        if (chart.config.options?.scales?.x?.stacked) {
            if (c2mOptions.options) {
                c2mOptions.options.stack = true;
            }
        }
        if (options.audioEngine) {
            c2mOptions.audioEngine = options.audioEngine;
        }
        if (c2mOptions.data.length === 0) {
            return;
        }
        if (options.lang) {
            c2mOptions.lang = options.lang;
        }
        const { err, data: c2m } = c2mChart(c2mOptions);
        /* istanbul-ignore-next */
        if (err) {
            options.errorCallback?.(err);
            return;
        }
        if (!c2m) {
            return;
        }
        chartStates.set(chart, {
            c2m,
            lastDataSnapshot: createDataSnapshot(chart)
        });
        if (c2m_types === "matrix") {
            const matrixKeydown = (event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
                    return;
                }
                event.preventDefault();
                event.stopImmediatePropagation();
                const actions = c2m._availableActions;
                if (event.key === "ArrowUp") {
                    actions.next_category();
                }
                else {
                    actions.previous_category();
                }
            };
            chart.canvas.addEventListener("keydown", matrixKeydown, true);
            const state = chartStates.get(chart);
            state.matrixKeydown = matrixKeydown;
            state.matrixKeydownTarget = chart.canvas;
        }
    };
    const plugin = {
        id: "chartjs2music",
        afterInit: (chart, _args, options) => {
            if (!chartStates.has(chart)) {
                generateChart(chart, options);
                // Remove tooltip when the chart blurs
                chart.canvas.addEventListener("blur", () => {
                    chart.setActiveElements([]);
                    chart.tooltip?.setActiveElements([], {});
                    try {
                        chart.update();
                    }
                    catch (e) {
                        // console.warn(e);
                    }
                });
                // Show tooltip when the chart receives focus
                chart.canvas.addEventListener("focus", () => {
                    displayPoint(chart);
                });
            }
        },
        afterDatasetUpdate: (chart, args, options) => {
            if (!args.mode) {
                return;
            }
            if (!chartStates.has(chart)) {
                generateChart(chart, options);
            }
            const { c2m: ref } = chartStates.get(chart);
            if (!ref) {
                return;
            }
            const refInternal = ref;
            const groups = refInternal._groups.slice(0);
            if (refInternal._options.stack) {
                groups.shift();
            }
            if (args.mode === "hide") {
                const err = ref.setCategoryVisibility(groups[args.index], false);
                if (err) {
                    console.error(err);
                }
                return;
            }
            if (args.mode === "show") {
                const err = ref.setCategoryVisibility(groups[args.index], true);
                if (err) {
                    console.error(err);
                }
                return;
            }
        },
        afterDatasetsUpdate: (chart, _args, options) => {
            const state = chartStates.get(chart);
            if (!state?.c2m)
                return;
            // Check if data has changed
            const currentSnapshot = createDataSnapshot(chart);
            if (currentSnapshot === state.lastDataSnapshot) {
                return; // No data change, skip update
            }
            // Get chart type
            const { valid, c2m_types } = processChartType(chart);
            if (!valid)
                return;
            // Process data and generate axes
            const { data } = processData(chart.data, c2m_types);
            const axes = generateAxes(chart, options);
            // Update Chart2Music with new data
            state.c2m.setData(data, axes);
            // Update snapshot
            state.lastDataSnapshot = currentSnapshot;
        },
        afterDestroy: (chart) => {
            const state = chartStates.get(chart);
            if (!state?.c2m) {
                return;
            }
            const { c2m: ref } = state;
            if (state?.matrixKeydown && state.matrixKeydownTarget) {
                state.matrixKeydownTarget.removeEventListener("keydown", state.matrixKeydown, true);
            }
            ref.cleanUp();
        },
        defaults: {
            cc: null,
            audioEngine: null,
            errorCallback: null,
            options: {}
        }
    };

    return plugin;

})(c2mChart);
