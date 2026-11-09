# VPS SMTP Deliverability Runbook

This runbook covers WriteFluency account emails and opted-in practice reminders sent from the self-hosted SMTP relay. Authentication and lifecycle messages use separate application configuration so credentials and sender identities can be rotated independently.

## 1. Sender Identity Checklist

Use these public mail identities:

- SMTP hostname (HELO/EHLO): `mail.writefluency.com`
- Authentication header/envelope sender: `noreply@writefluency.com`
- Practice-reminder header/envelope sender: `practice@writefluency.com`
- Message-ID domain: `writefluency.com`

DNS and network:

- `A` record for `mail.writefluency.com` to VPS public IP
- `PTR` (reverse DNS) for VPS IP back to `mail.writefluency.com`
- Forward/reverse match must stay consistent

## 2. Authentication Records

SPF example (`writefluency.com`):

```txt
v=spf1 ip4:<YOUR_VPS_IP> -all
```

DKIM:

- Generate 2048-bit key (selector `wf1`)
- Publish TXT record for `wf1._domainkey.writefluency.com`
- Ensure outgoing emails are DKIM-signed

DKIM setup model used by this repository:

- DNS is configured manually in Cloudflare.
- Private key is stored manually in GitHub secret `DKIM_PRIVATE_KEY_PEM`.
- Infra pipeline syncs that secret into Kubernetes secret `wf-infra-smtp-dkim`.
- SMTP pod mounts key files at `/etc/opendkim/keys` and uses:
  - `DKIM_DOMAIN=writefluency.com`
  - `DKIM_SELECTOR=wf1`

Manual one-time setup:

1. Generate DKIM key pair (on a secure machine/VPS):

```bash
mkdir -p ~/dkim && cd ~/dkim
openssl genrsa -out writefluency.com.private 2048
openssl rsa -in writefluency.com.private -pubout -out writefluency.com.public.pem
```

2. Build DNS TXT content from public key:

```bash
PUB=$(awk 'BEGIN{capture=0} /BEGIN PUBLIC KEY/{capture=1;next} /END PUBLIC KEY/{capture=0} capture {gsub(/\r/, ""); printf "%s", $0}' writefluency.com.public.pem)
echo "v=DKIM1; k=rsa; p=${PUB}"
```

3. Create Cloudflare DKIM TXT:
- Type: `TXT`
- Name: `wf1._domainkey`
- Content: output from step 2
- TTL: `Auto` (or `3600`)
- Proxy: `DNS only`

4. Save private key into GitHub secret `DKIM_PRIVATE_KEY_PEM`:
- Include full PEM text:
  - `-----BEGIN PRIVATE KEY-----` or `-----BEGIN RSA PRIVATE KEY-----`
  - key body
  - `-----END ...-----`

5. Run `Deploy Infra` workflow:
- Pipeline reads `DKIM_PRIVATE_KEY_PEM`.
- Pipeline creates/updates k8s secret `wf-infra-smtp-dkim`.
- SMTP deployment mounts key at `/etc/opendkim/keys/writefluency.com.private`.

6. Verify:
- `dig TXT wf1._domainkey.writefluency.com`
- Send a test email to Gmail and verify `DKIM=PASS` in message headers.

DMARC rollout (`_dmarc.writefluency.com`):

Phase 1 (monitoring):

```txt
v=DMARC1; p=none; adkim=s; aspf=s; rua=mailto:dmarc@writefluency.com; fo=1
```

Phase 2 (partial enforcement):

```txt
v=DMARC1; p=quarantine; pct=50; adkim=s; aspf=s; rua=mailto:dmarc@writefluency.com; fo=1
```

Phase 3 (full enforcement):

```txt
v=DMARC1; p=reject; adkim=s; aspf=s; rua=mailto:dmarc@writefluency.com; fo=1
```

## 3. Monitoring Metrics (Alerts Only)

These are health indicators, not hard blocks.

- Complaint rate = `spam_complaints / delivered_emails * 100`
- Hard-bounce rate = `permanent_bounces / sent_emails * 100`

The users API exports `wf_email_send_*` counters by email category and `wf_practice_reminder_*` counters for scheduling, cancellation, dispatch, delivery failure, and unsubscribe activity.

Alert thresholds:

- Complaint rate `> 0.3%` => inbox reputation risk
- Hard-bounce rate `> 2.0%` => recipient quality/configuration risk

## 4. Weekly Review Playbook

1. Validate SPF, DKIM, DMARC alignment for recent samples.
2. Check complaint and bounce trends in mailbox-provider dashboards.
3. Review SMTP failures by category (`temporary`, `permanent`, `unknown`) from application logs/metrics.
4. If thresholds are exceeded:
   - Pause traffic spikes.
   - Inspect recent recipient cohorts and failures.
   - Re-check DNS auth and PTR.
   - Remove invalid recipients from retry flows.

## 5. Practice Reminder Delivery Semantics

- A delivery has a stable `Message-ID` derived from its database ID, and workers claim due rows with PostgreSQL leases.
- Temporary SMTP failures are attempted at the due time, then after 5 and 30 minutes, with no retry more than 24 hours after the original due time.
- Permanent SMTP failures are not retried.
- Activity, cancellation, and preference changes committed before the final pre-send eligibility check suppress delivery. Once SMTP transmission has started, a later cancellation may not prevent the transport from accepting the message; after SMTP returns, the worker re-locks and reloads reminder state so that an already-committed cancellation is never overwritten as `sent`.
- SMTP and the database cannot be committed atomically. If the process stops after SMTP accepts a message but before the delivery is recorded as sent, the expired lease permits another attempt. The stable `Message-ID` helps downstream deduplication, but a small duplicate-delivery risk remains.
- Keep one-click unsubscribe POST handling limited to the signed, purpose-bound practice-reminder token. Confirmation GET requests must never change a preference.
- The web client redacts raw/encoded reminder URLs, `/practice/next` responses send `Referrer-Policy: no-referrer` (with the document index retaining a `strict-origin` fallback), and the users API excludes the unsubscribe path from server traces.

## 6. Practice Reminder Rollout

The dispatcher starts automatically with the users API outside the testing environment and sends only reminders that users explicitly schedule. Use this sequence:

1. Configure `LifecycleSmtp__Host`, `LifecycleSmtp__Port`, `LifecycleSmtp__EnableSsl`, and any required `LifecycleSmtp__Username`/`LifecycleSmtp__Password` in the users production environment.
2. Verify lifecycle SMTP sender identity, SPF, DKIM, DMARC, unsubscribe, and reminder metrics with Mailpit/staging.
3. Deploy the users migration and API, followed by the propositions endpoint and web experience.
4. Monitor dispatch failures, cancellations, and delivery latency before treating the rollout as complete.

## 7. Scope Guardrails

- OTP and account-confirmation emails remain transactional and must not include `List-Unsubscribe` headers.
- Practice reminders are sent only after explicit opt-in and include HTML/text unsubscribe links plus RFC 8058 one-click headers.
- If broader marketing email is introduced later, split it into another sender category and consent stream.
