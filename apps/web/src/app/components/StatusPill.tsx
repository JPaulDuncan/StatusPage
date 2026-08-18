import { COMPONENT_STATUS_LABELS, type ComponentStatus } from '@/lib/domain/status';

export function StatusPill({ status }: { status: ComponentStatus }) {
  return (
    <span className="status-pill" data-status={status}>
      {COMPONENT_STATUS_LABELS[status]}
    </span>
  );
}
