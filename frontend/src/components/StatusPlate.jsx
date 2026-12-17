// The shape every message takes, wherever it comes from: a failed save, a deadline, a question, a
// passing note, the name of an art the keyboard moved to. One plate, one icon colour per level, one
// action group. The rail decides which message is showing; this decides what a message looks like.
export default function StatusPlate({
  tone = "accent", icon = null, title = null, single = false, swatch = false,
  actions = null, role = "status", live, label, className = "", children,
}) {
  return (
    <div className={`status-plate ${className}`.trim()} role={role} aria-live={live} aria-label={label}>
      {swatch && <span className="toast-swatch" aria-hidden="true" />}
      {icon && <div className={`status-icon is-${tone}`} aria-hidden="true">{icon}</div>}
      {single ? (
        <div className="status-text is-single">{children}</div>
      ) : (
        <div className="status-text">
          {title && <strong>{title}</strong>}
          <span>{children}</span>
        </div>
      )}
      {actions && <div className="status-actions">{actions}</div>}
    </div>
  );
}
