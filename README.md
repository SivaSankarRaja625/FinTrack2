# FinTrack

FinTrack is a private, offline-first personal finance manager for a single user in
India. It tracks accounts, transactions, budgets, cash flow, net worth, loans,
investments, insurance, documents, goals, and deterministic alerts.
Add credit cards under **Loans & credit** to record their last four digits, credit
limit, statement day, and payment due day. Card balances come from the account
ledger: enter an amount owed as a negative opening balance and record payments
as transfers, not income. Cycle days are informational; check the latest statement
for the actual due amount and date.
On Android, **Scan SMS** under Transactions reads bank and card SMS for a chosen
timeframe and lists the debits and credits found for review; nothing is saved until
you import. Scheduled, requested, declined and due-date messages are skipped, as are
credit-card bill payments, which should be recorded as transfers. A message is matched
to an account only when its last four digits identify exactly one account; otherwise
choose the account before importing. Repeat SMS for the same transaction and messages
already imported are flagged. A long timeframe may hold more messages than one scan
reads; the dialog says when older messages were left out.
An optional daily reminder (Alerts → Settings, with Android reminders on) notifies
at the time you choose; tapping it opens the SMS scan. A reminder whose time has
passed is not sent late.
Under **Resilience** in More, designate emergency bank cash and separately
identify accessible, user-verified deposits or liquid/overnight funds as
second-line reserves. Overdrafts, goal-linked money, locked funds and stale
valuations are excluded; second-line funds are not immediately spendable cash.
The income/medical shock check uses entered essentials and optional recorded
EMIs without inventing insurance payouts. Protection reviews cover employer
benefits on job change, nominees, claim contacts, high-rate loans, holding
concentration, retirement assumptions, and tax/documents. All thresholds and
review confirmations are manual; no product recommendations or live quotes are
provided. The sensitive claim sheet displays on screen only, without making a
plaintext export.
The interface is designed for Android phones first; a wider browser or tablet
centers the same compact app rather than expanding into a desktop dashboard.
The **Calculators** section under More offers local what-if illustrations for
bank deposits, investment contributions, transfers, withdrawals and financial
goals, plus PPF and SCSS government savings, RBI floating-rate savings bonds,
life-cover needs and reducing-loan prepayment. Choose a category, then a calculator to show its inputs. Rates and
bank terms are entered by the user; market scenarios are not forecasts.
Government savings rates are **not** live: PPF applies the entered annual rate to
future quarters unless you enter overrides, while SCSS fixes the opening-date
rate for the modelled five years. PPF credits interest each March 31 on the
monthly fifth-day eligible balance; SCSS pays interest separately each calendar
quarter without compounding. RBI floating bond coupons use the entered NSC
benchmark plus 0.35 percentage points, reset each January and July (the first
coupon paid in January 2021 was fixed at 7.15%); future
benchmarks must be entered rather than fetched. For payments from 2 April 2026,
partial bond coupons use RBI's 30/360 convention (the treatment of month-ends is
stated in the result); older broken periods use an illustrative day-count
assumption. Bond purchases require ₹1,000 face-value multiples. These tools do not check eligibility,
other accounts, tax, early exit, or extension. The 2019 PPF and SCSS rule packs
reject earlier account openings; SCSS applies the ₹15 lakh limit to openings
before 1 April 2023 and ₹30 lakh thereafter. Loan prepayment models monthly reducing interest,
not daily lender accrual; any disclosed prepayment fee must be entered. Term
cover needs are illustrative, not a suggested product or underwriting result.
Saved comparison scenarios remain available while switching calculators, but
inputs and comparisons are cleared when the screen is left or the app locks and
do not become saved financial records.

The scheme rules were reviewed on 25 September 2026 against the
[Public Provident Fund Scheme, 2019](https://www.indiapost.gov.in/documents/offerings/schemesandservices/posb/PublicProvidentFundScheme2019English.pdf)
(paragraphs 4, 7, 11) and the
[Senior Citizens Savings Scheme, 2019](https://www.indiapost.gov.in/documents/offerings/schemesandservices/posb/SeniorCitizensSavingsScheme2019English.pdf)
(paragraphs 4, 5, 7; deposit limit amended in 2023).
Bond resets, seven-year tenure and non-cumulative payouts follow the
[RBI FRSB 2020 (Taxable) revised operational guidelines of 2 April 2026](https://www.rbi.org.in/Scripts/BS_CircularIndexDisplay.aspx?Id=13365),
sections 4–7, which supersede the 2020 operating instructions and explicitly
specify 30/360. The month-end variant used for broken periods is disclosed in
the calculator.
The [RBI Pre-payment Charges on Loans Directions, 2025](https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12878)
apply to qualifying loans sanctioned or renewed from 1 January 2026; the
calculator does not determine eligibility for the no-charge rule. NPS exit
calculations are deferred pending an authenticated primary source for the
December 2025 changes; the existing generic retirement drawdown illustration
does not apply NPS exit rules.

## Privacy model

- The Android application has no internet or network-state permission.
- All runtime assets are bundled; there are no remote fonts, analytics, telemetry,
  account registration, or API calls.
- Structured records and attachments are encrypted before local persistence.
- Complete backups are exported as PIN-encrypted `.finapp` files.
- Export or Android sharing cannot confirm that a file was saved. Reopen the
  saved file under **Settings → Backup & restore** with its PIN to verify it.
  Backup reminders use the authenticated date of the most recently checked
  file, not the time the export button was clicked. Legacy backups without an
  authenticated creation date can be verified but cannot count as recent.
- Before destructive restore, save a safety export of the current workspace
  and reselect that exact saved file. FinTrack authenticates it before replacing
  records and documents.
- Android system backup is optional and includes only an encrypted structured-data
  snapshot when device-lock-backed backup encryption is available.

Google Play or the device package installer handles application updates outside the
app process. Signed release APKs can update an earlier signed release in place
only with the same package ID and release certificate and a higher version code.
CI preview APKs use a separate package ID and an ephemeral signing key, so
they are not an update channel. If you installed an older preview with real
data, save and verify a complete `.finapp` backup **outside the app** before
uninstalling it; restore that backup into the signed release. See
`docs/release.md` for versioning, certificate pinning and the device upgrade
drill.

## Development

Requirements:

- Node.js 20.19 or later
- pnpm 10.17.1
- Java 21 and an Android SDK for Android builds

```sh
pnpm install
pnpm dev
```

Run all quality checks locally before pushing or tagging:

```sh
pnpm check
pnpm test:e2e
```

GitHub Actions does not run lint, unit, or Playwright tests. A push to `main` or
a pull request builds and uploads an installable **debug APK** for review. Its
temporary debug signing key may change between runs, so it is not an updatable
production release. The tag/manual release workflow produces signed APK/AAB
artifacts after local checks; Android builds still compile the app and inspect
packaged permissions.

Android debug artifact:

```sh
pnpm android:build:debug
```

The Android build script compiles the web bundle in Capacitor mode, which excludes
the browser service worker. `pnpm android:verify:release` builds APK/AAB outputs and
inspects the merged manifest, backup allowlist, file-sharing boundary, and final APK;
it fails if a network, package-install, or exact-alarm permission appears. See
`docs/release.md` for signing and artifact workflow details.

## Project structure

- `src/domain`: framework-independent finance types and calculations
- `src/data`: encrypted IndexedDB, backup, and migration code
- `src/platform`: Capacitor/browser adapters
- `src/features`: route-level finance features
- `src/ui`: source-owned components and design tokens
- `android`: Capacitor Android project
- `docs`: architecture, privacy, backup, UI, and release decisions

Financial calculations are informational and are not investment, insurance, tax, or
legal advice.
