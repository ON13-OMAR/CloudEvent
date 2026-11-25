export default function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && (
          <p className="muted" style={{ margin: '4px 0 0' }}>
            {subtitle}
          </p>
        )}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}
