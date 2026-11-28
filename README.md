# WorkNest

Initial version of the website, worker dashboard, and admin dashboard. Requires Node.js 24 or newer.

## Run locally (PowerShell)

```powershell
npm.cmd install
$env:ADMIN_MOBILE = '9000000000'
$env:ADMIN_PASSWORD = 'replace-with-a-long-unique-password'
$env:WHATSAPP_NUMBER = '919000000000'
npm.cmd start
```

Replace the example phone numbers with your own. Keep `ADMIN_PASSWORD` at least 12 characters long. Open `http://127.0.0.1:3000` in a browser. Data is stored in the `data` folder; set `DATA_DIR` to change its location. The admin account is created only when the database is first initialized. Changing environment variables later does not change its password; use the Account tab to change it.

Run tests with `npm.cmd test`.

## Key and account workflow

1. The admin confirms payment, selects a plan, and generates one or more registration keys. Generated keys are listed in the admin Key history with their status and, after use, the worker's name and mobile number.
2. The worker registers with their name, mobile number, key, and a password they create themselves. New worker passwords must be at least 8 characters and include uppercase and lowercase letters, a number, and a symbol. Passwords are securely hashed and cannot be viewed by the admin; admins can issue a one-time reset password that the worker must change at next login.
3. The admin creates tasks for a plan and date, sets each task's reward, can add an optional HTTPS link for workers, and can require a screenshot. The ₹999 plan pays ₹10 per task. Task count and total rewards cannot exceed the plan's daily limits. Tasks without submissions can be deleted. Admins can block or unblock workers and remove them from active users while retaining their task and financial history.
4. Workers submit tasks on the same day. The reward is credited after admin approval. A rejected submission cannot be resubmitted.
5. If no task is approved for 10 consecutive 24-hour periods after registration, the account becomes inactive. The timer starts from the most recent approval; a late approval for an earlier submission does not reactivate an inactive account. After confirming renewal payment, the admin generates a renewal key for that account. The fee is exactly 30% of its plan price.
6. When a new worker uses a referral code, the referrer receives 5% of the plan fee, rounded to the nearest rupee, once.
7. Workers can request withdrawals of ₹1,000 or more with UPI or bank details, including while inactive. The amount is reserved from the balance when requested and returned if declined. The plan's 5/4/3/2/1-day period is a manual payment target, not an automatic payment or guarantee.
8. The admin creates webinars. A worker pays ₹99 via WhatsApp and requests confirmation; the link appears only after admin approval.

Dashboard income includes registrations, renewals, and approved webinar payments. Paid withdrawals are shown separately from task rewards credited to workers; the admin dashboard displays today's approved task rewards. These records rely on manual confirmation and are not verified by a bank or payment gateway. Recent task, submission, request, and transaction lists are limited; dashboard totals are calculated from the full ledger.

## Before public launch

**This is not production-ready for real customer funds or bank data.** Legal and financial review, an independent security review, admin MFA, customer identity/mobile verification, password recovery, secure handling and encryption of bank data, privacy notices and consent, backups and restoration, monitoring, payment reconciliation, and operational procedures are still needed. There is no feature to revoke an incorrect key or resubmit rejected tasks/webinar requests.

For hosting on Render, set `HOST=0.0.0.0`, `NODE_ENV=production`, and `APP_ORIGIN` to the exact HTTPS origin without a trailing slash. `WHATSAPP_NUMBER` defaults to `916269065434`; override it with digits only, including the country code, if needed. Add a Render persistent disk mounted at `/var/data`; production automatically uses that mount, or you can set `DATA_DIR` to another persistent mount path. On first startup with a new mount, the app copies the previous SQLite database and its write-ahead log when they are still available. Persistent disks may incur a hosting charge. Back up the database regularly. Records already lost from an ephemeral filesystem can only be restored from an existing backup. Keep the database and uploads private. This setup alone does not meet the production requirements above.
