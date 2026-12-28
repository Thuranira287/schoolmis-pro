const instances = new WeakMap();

const BAR_PALETTE = [
  '#2563eb', '#16a34a', '#d97706', '#9333ea', '#dc2626',
  '#0891b2', '#c026d3', '#4f46e5', '#65a30d', '#ea580c'
];

function getChartCtor() {
  const C = window.Chart;
  if (typeof C === 'function') return C;
  if (C && typeof C.Chart === 'function') return C.Chart;
  if (C && C.default && typeof C.default === 'function') return C.default;
  throw new Error('Chart.js is not loaded. Ensure www/vendor/chart.umd.min.js is present and listed in index.html.');
}

function destroyExisting(canvas) {
  const existing = instances.get(canvas);
  if (existing) {
    try { existing.destroy(); } catch { /*****/ }
  }
  try {
    if (window.Chart?.getChart) {
      const live = window.Chart.getChart(canvas);
      if (live) live.destroy();
    }
  } catch { /*****/ }
}

export function renderBarChart(canvas, data, { label = '', color = '#4f8ef7' } = {}) {
  destroyExisting(canvas);
  const Chart = getChartCtor();
  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: data.map(d => d.label),
      datasets: [{
        label,
        data: data.map(d => d.value),
        backgroundColor: data.map((item, index) => item.color || BAR_PALETTE[index % BAR_PALETTE.length]),
        borderColor: data.map((item, index) => item.borderColor || BAR_PALETTE[index % BAR_PALETTE.length]),
        borderWidth: 1,
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: { legend: { display: !!label } },
      scales: { y: { beginAtZero: true } }
    }
  });
  instances.set(canvas, chart);
  return chart;
}

export function renderPieChart(canvas, data, { label = '' } = {}) {
  destroyExisting(canvas);
  const Chart = getChartCtor();
  const chart = new Chart(canvas, {
    type: 'pie',
    data: {
      labels: data.map(d => d.label),
      datasets: [{
        data: data.map(d => d.value),
        backgroundColor: data.map(d => d.color || '#4f8ef7')
      }]
    },
    options: { responsive: true, plugins: { legend: { display: !!label } } }
  });
  instances.set(canvas, chart);
  return chart;
}

export function renderGradeDoughnut(canvas, grades) {
  destroyExisting(canvas);
  const Chart = getChartCtor();
  let labels;
  let values;
  let colors;
  if (Array.isArray(grades)) {
    labels = grades.map(g => g.label);
    values = grades.map(g => g.value);
    colors = grades.map(g => g.color || '#4f8ef7');
  } else {
    const g = grades || {};
    labels = ['EE', 'ME', 'AE', 'BE'];
    values = labels.map(k => Number(g[k] || 0));
    colors = ['#1eb954', '#3b82f6', '#f5a623', '#e94560'];
  }
  const chart = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{ data: values, backgroundColor: colors, borderWidth: 0 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { position: 'bottom' }
      }
    }
  });
  instances.set(canvas, chart);
  return chart;
}

export function renderLineChart(canvas, data, { label = '', color = '#4f8ef7' } = {}) {
  destroyExisting(canvas);
  const Chart = getChartCtor();
  const chart = new Chart(canvas, {
    type: 'line',
    data: {
      labels: data.map(d => d.label),
      datasets: [{
        label,
        data: data.map(d => d.value),
        borderColor: color,
        backgroundColor: color + '33',
        tension: 0.25,
        fill: true
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { display: !!label } },
      scales: { y: { beginAtZero: true } }
    }
  });
  instances.set(canvas, chart);
  return chart;
}

export function destroyChart(canvas) {
  destroyExisting(canvas);
  instances.delete(canvas);
}
