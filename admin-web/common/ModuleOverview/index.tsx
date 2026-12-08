type ModuleOverviewProps = {
  title: string;
  subtitle: string;
  metrics: Array<{
    label: string;
    value: string;
  }>;
  rows: string[];
};

export function ModuleOverview({ metrics, rows, subtitle, title }: ModuleOverviewProps) {
  return (
    <section className="module-overview">
      <div className="module-overview__header">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
      </div>
      <div className="module-overview__metrics">
        {metrics.map((metric) => (
          <div className="module-overview__metric" key={metric.label}>
            <strong>{metric.value}</strong>
            <span>{metric.label}</span>
          </div>
        ))}
      </div>
      <div className="module-overview__list">
        {rows.map((row) => (
          <div className="module-overview__row" key={row}>
            {row}
          </div>
        ))}
      </div>
    </section>
  );
}
