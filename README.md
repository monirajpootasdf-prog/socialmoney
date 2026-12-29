# WorkNest

Initial version of the website, worker dashboard, and admin dashboard. Requires Node.js 24 or newer.

## Run locally (PowerShell)

```powershell
npm.cmd install
$env:ADMIN_MOBILE = '9000000000'
$env:ADMIN_PASSWORD = 'replace-with-a-long-unique-password'
$env:MONGODB_URI = 'mongodb+srv://worknest_app:<password>@<cluster-host>/worknest?retryWrites=true&w=majority'
$env:MONGODB_DATABASE = 'worknest'
$env:WHATSAPP_NUMBER = '919000000000'
npm.cmd start
```

Replace the example values with your own Atlas cluster details. Keep `ADMIN_PASSWORD` at least 12 characters long and never commit real credentials. `MONGODB_URI` is required; the app connects to Atlas and creates its collections/indexes on startup. The admin account is created only on the first startup. Changing environment variables later does not change its password; use the Account tab to change it. Uploaded task screenshots are stored in `uploads` locally; set `UPLOAD_DIR` to a persistent private mount in production.

Run tests with `npm.cmd test`.

For a disposable local preview that does not require Atlas, run `npm.cmd run preview:local`. It uses an in-memory database, binds to `127.0.0.1`, and resets all preview data when stopped. The command prints a temporary local admin password; it is not a production account. `npm.cmd start` continues to require `MONGODB_URI`.

## Key and account workflow

1. The admin confirms the course/training payment, selects a plan, and generates one or more registration keys. The enrollment fee covers the PDF guide and online class; task rewards are separate and only credited after completed work is approved. Generated keys are listed in the admin Key history with their status and, after use, the worker's name and mobile number.
2. The worker registers with their name, mobile number, unique one-time plan key, and a password they create themselves. A registration key cannot be reused. New worker passwords must be at least 8 characters and include uppercase and lowercase letters, a number, and a symbol. Passwords are securely hashed and cannot be viewed by the admin; admins can issue a one-time reset password that the worker must change at next login.
3. If a worker forgets their password, they can submit a request from the login dialog using their registered mobile number. There is no automated OTP: support verifies the request through WhatsApp, then an admin resets the password from Workers and sends the one-time temporary password. Pending and completed requests are available in Workers and can be downloaded as a CSV that opens in Excel. The export never contains passwords; do not keep temporary passwords in a spreadsheet.
4. The admin creates tasks for a plan and date, sets each task's reward, can add an optional HTTPS link for workers, and can require a screenshot. The ₹999 plan pays ₹10 per task. Task count and total rewards cannot exceed the plan's daily limits. Tasks without submissions can be deleted. Admins can block or unblock workers and remove them from active users while retaining their task and financial history.
5. Workers submit tasks on the same day. The reward is credited after admin approval. A rejected submission cannot be resubmitted.
6. If no task is approved for 10 consecutive 24-hour periods after registration, the account becomes inactive. The timer starts from the most recent approval; a late approval for an earlier submission does not reactivate an inactive account. Reactivation is optional. After confirming renewal payment, the admin generates a renewal key for that account. The charge is 30% of its plan price and is a renewal charge, not a separate deactivation penalty.
7. When a new worker uses a referral code, the referrer receives 5% of the plan fee, rounded to the nearest rupee, once.
8. Workers can request withdrawals of ₹1,000 or more with UPI or bank details, including while inactive. The amount is reserved from the balance when requested and returned if declined. Approved withdrawal requests are processed within 2 working days. The admin must enter the actual payment transaction ID before marking a withdrawal paid; only its final four characters, amount and payment date are published. Customers with a confirmed payout can submit one rating/review per payout. Reviews publish immediately and admins can remove them.
9. The admin creates webinars. A worker pays ₹99 via WhatsApp and requests confirmation; the link appears only after admin approval.
10. Advertisers pay through the confirmed support process. After verifying the registration payment, the admin records the received amount and issues a unique one-time advertiser registration key. After signup, the advertiser pays for an ad-wallet balance key; the admin sets its rupee amount and issues it only after confirming payment. Redeeming the key credits the advertiser wallet once. Old direct top-up requests cannot credit the wallet. Advertiser ad-wallet balances do not earn interest and cannot be converted to member coins; members can buy coins only through their own Main Wallet or a member coin key. Advertisers can submit an ad (headline, message, and HTTPS link); admin approval deducts ₹199 and runs the ad on worker dashboards for 24 hours. A referral is marked active for the India calendar day when they view an active ad; their joining date is shown alongside the status.
11. Admins can publish plan-specific job opportunities with a payment amount and schedule (monthly or after completion). Public listings show the eligible plan and payment schedule; only a logged-in worker whose plan matches can apply, once per listing. Admins can edit or close listings and review applications. A listing is an opportunity, not a guaranteed placement or income; job pay is not automatically credited by the app and must follow the agreed work terms.

Worker, admin, and advertiser sessions use persistent cookies and remain signed in until manually logged out. Password changes, account blocking, and account deletion revoke affected sessions.

Dashboard income includes registrations, renewals, and approved webinar payments. Paid withdrawals are shown separately from task rewards credited to workers; the admin dashboard displays today's approved task rewards. These records rely on manual confirmation and are not verified by a bank or payment gateway. Recent task, submission, request, and transaction lists are limited; dashboard totals are calculated from the full ledger.

## Public website information

The admin's **Website, policies & reviews** tab edits the founder and legal entity details, registration information, public contact details, HTTPS social profile links, training description and PDF/class links, and the Privacy Policy, Terms, Refund Policy, and FAQ answers. The public policy, FAQ, reviews, and payout-record pages read from these settings. Signed-in workers can open configured learning links from **Learning materials**. Add only verified business details and have legal copy reviewed before publishing; blank fields are shown as unpublished rather than filled with invented information. The FAQ page includes FAQ structured data and public pages include Organization structured data based on the saved identity/contact information.

Public customer reviews are accepted only from a worker account with a confirmed paid withdrawal and do not display the customer's name or account details. Public payout records are created only after the admin marks a withdrawal paid and enters its transaction ID; the full ID stays private. No payment screenshot is published by this feature. Only create tasks that comply with the relevant social platform's rules and clearly describe any sponsored activity; the application does not certify platform-policy or legal compliance.

Workers can privately report an issue for a pending or paid withdrawal from Wallet. Admins can verify, dismiss, or resolve each report. A generic, anonymous payout-issue notice appears on public pages only while at least one report is verified and unresolved; report text and customer identity are never included in the public notice. Workers should not include passwords, PINs, or OTPs in reports.

## Free member IDs

From **Workers**, an admin can create an ID for someone who joins without payment. Free members get at most 1 task a day worth up to ₹10, only when the admin posts a task for "Free members"; approved rewards and referral income are real balance under the normal withdrawal rules. Their dashboard states that the ID is free. They do not get the PDF guide or class and never become inactive. To upgrade, the admin confirms payment and issues a normal registration key, which the member enters on their dashboard. Any referrer is paid commission at upgrade, not when the free ID is created.

## Member coins

Registered members can buy coins with an admin-issued one-time key or convert Main Wallet funds at the current admin-set price. Admins manually manage the whole-rupee price; purchases and sales do not automatically change it. Members may sell coins at the current price, with proceeds credited to their Main Wallet and subject to existing withdrawal rules. Coin key purchases are locked to the price at issuance. Prices are INR; review applicable consumer and financial rules before offering the feature in additional countries.

## Before public launch

**This is not production-ready for real customer funds or bank data.** Legal and financial review, an independent security review, admin MFA, customer identity/mobile verification, secure handling and encryption of bank data, completed and reviewed public policies and grievance contact details, backups and restoration, monitoring, payment reconciliation, and operational procedures are still needed. There is no feature to revoke an incorrect key or resubmit rejected tasks/webinar requests.

For hosting on Render, set `HOST=0.0.0.0`, `NODE_ENV=production`, and `APP_ORIGIN` to the exact HTTPS origin without a trailing slash. Add `MONGODB_URI` as a secret environment variable in Render (never commit it); the Atlas database user should have only `readWrite` access to the app database. Set `MONGODB_DATABASE=worknest` if using a different database name. `WHATSAPP_NUMBER` defaults to `916269065434`; override it with digits only, including the country code, if needed. For screenshot persistence, set `UPLOAD_DIR=/var/data` and mount a private Render disk at `/var/data`; the database itself is stored in Atlas. Back up Atlas regularly and keep the database and uploads private. This setup alone does not meet the production requirements above.
