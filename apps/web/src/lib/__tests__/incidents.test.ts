import { describe, expect, it } from 'vitest';
import { canTransition } from '@/lib/domain/incidents';

describe('canTransition', () => {
  it('allows forward movement through the incident lifecycle', () => {
    expect(canTransition('incident', 'investigating', 'identified').ok).toBe(true);
    expect(canTransition('incident', 'identified', 'monitoring').ok).toBe(true);
    expect(canTransition('incident', 'monitoring', 'resolved').ok).toBe(true);
  });

  it('treats staying put as a no-op, not an error', () => {
    expect(canTransition('incident', 'monitoring', 'monitoring').ok).toBe(true);
  });

  it('refuses to move backwards without an explicit reopen', () => {
    // A retried webhook or a confused agent should not silently reopen a
    // resolved incident and re-notify everyone.
    const blocked = canTransition('incident', 'resolved', 'monitoring');
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toContain('reopen=true');
    expect(canTransition('incident', 'resolved', 'monitoring', { reopen: true }).ok).toBe(true);
  });

  it('never reopens a postmortem', () => {
    expect(canTransition('incident', 'postmortem', 'monitoring', { reopen: true }).ok).toBe(false);
  });

  it('keeps the maintenance lifecycle separate from the incident one', () => {
    expect(canTransition('maintenance', 'scheduled', 'in_progress').ok).toBe(true);
    expect(canTransition('maintenance', 'scheduled', 'investigating').ok).toBe(false);
    expect(canTransition('incident', 'investigating', 'in_progress').ok).toBe(false);
  });
});
