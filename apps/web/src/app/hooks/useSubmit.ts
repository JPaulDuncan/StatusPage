'use client';

import { useState, type FormEvent } from 'react';
import { describeError } from '../errors';

/**
 * Form submission state, shared by every form in the app.
 *
 * Each form was otherwise repeating the same six lines -- preventDefault, set
 * pending, clear the error, try/catch/finally, translate the failure -- which
 * is exactly the sort of thing that gets copied once with the `finally` missing
 * and leaves a button disabled forever.
 */
export interface SubmitState {
  pending: boolean;
  error: string | null;
  setError: (message: string | null) => void;
  /** Wraps an async action into an onSubmit handler. */
  submit: (action: () => Promise<void>) => (event: FormEvent) => Promise<void>;
}

export function useSubmit(fallbackMessage = 'Something went wrong. Try again.'): SubmitState {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (action: () => Promise<void>) => async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeError(err, fallbackMessage));
    } finally {
      setPending(false);
    }
  };

  return { pending, error, setError, submit };
}
