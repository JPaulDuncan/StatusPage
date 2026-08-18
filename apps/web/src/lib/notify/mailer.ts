import { env } from '@/lib/env';
import { redactSecrets } from '@/lib/security/redact';

/**
 * Minimal outbound mail.
 *
 * `console` writes the message to the process log and is the default, so a
 * fresh deployment cannot silently email real people while someone is still
 * testing. `http` posts to any provider with a Resend-shaped JSON API, which
 * avoids pulling an SMTP client (and its native TLS surface) into the build.
 */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export async function sendMail(mail: Mail): Promise<void> {
  // Header injection guard. `to` and `subject` are the two fields that end up
  // in headers, and a CR/LF in either is how an attacker adds their own Bcc.
  if (/[\r\n]/.test(mail.to) || /[\r\n]/.test(mail.subject)) {
    throw new Error('mail headers may not contain line breaks');
  }

  if (env().EMAIL_PROVIDER === 'console') {
    console.info('[mail] (console provider)', {
      to: mail.to,
      subject: mail.subject,
      body: mail.text,
    });
    return;
  }

  const url = env().EMAIL_API_URL;
  const apiKey = env().EMAIL_API_KEY;
  if (!url || !apiKey) throw new Error('EMAIL_PROVIDER=http requires EMAIL_API_URL and EMAIL_API_KEY');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ from: env().EMAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text }),
      signal: controller.signal,
    });
    if (!response.ok) {
      // The provider's body can echo our request, including the recipient.
      throw new Error(redactSecrets(`mail provider returned ${response.status}`));
    }
  } finally {
    clearTimeout(timer);
  }
}
