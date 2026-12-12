import { expect, type Locator, type Page } from '@playwright/test'

import {
  DEVICE_SMS_LIMIT,
  emitNativeEvent,
  emulateAndroid,
  nativeCalls,
  scheduledNotifications,
  type FakeSms,
  unhandledNativeCalls,
} from './support/android'
import { appPin, createWorkspace, openSection, test } from './support/finance'
import { addAccount } from './support/records'

// createWorkspace sets the clock to 14 Feb 2026, 10:00 in India.
const inbox: FakeSms[] = [
  {
    id: '1',
    address: 'VM-HDFCBK',
    body: 'Avl Bal Rs 25,000.00. Rs 300 debited from A/c XX1234 at SWIGGY on 14-Feb. Ref 445566',
    at: '2026-02-14T09:00:00',
  },
  {
    id: '2',
    address: 'AX-HDFCUPI',
    body: 'Rs.300.00 sent from A/c XX1234 to SWIGGY Ref 445566',
    at: '2026-02-14T09:00:20',
  },
  {
    id: '3',
    address: 'VM-HDFCBK',
    body: 'Your EMI of Rs 5,000 will be debited from A/c XX1234 on 15-Feb.',
    at: '2026-02-14T08:00:00',
  },
  {
    id: '4',
    address: 'VM-HDFCCC',
    body: 'Payment of Rs. 10,000.00 has been received on your HDFC Bank Credit Card XX5678. Thank you.',
    at: '2026-02-14T07:00:00',
  },
  {
    id: '5',
    address: 'AX-UPIAPP',
    body: 'Rs 1,200 has been requested by merchant@upi. On approval, amount will be debited.',
    at: '2026-02-14T06:00:00',
  },
  {
    id: '6',
    address: 'VM-SBIINB',
    body: 'Rs 80 debited from A/c XX9999 to CHAI POINT on 14-Feb.',
    at: '2026-02-14T05:00:00',
  },
  {
    id: '7',
    address: 'VM-HDFCBK',
    body: 'INR 50,000.00 credited to A/c XX1234 from ACME PAYROLL on 13-Feb.',
    at: '2026-02-13T18:00:00',
  },
  {
    id: '8',
    address: 'VM-HDFCBK',
    body: 'Your OTP for a transaction of Rs 5000 is 492019. Do not share it.',
    at: '2026-02-14T09:30:00',
  },
  {
    id: '9',
    address: 'VM-HDFCBK',
    body: 'EMI of Rs 2,500 deducted from A/c XX1234. Next due date 05-03-26',
    at: '2026-02-10T11:00:00',
  },
]

async function setUpAndroidWorkspace(page: Page, sms: FakeSms[] = inbox) {
  await emulateAndroid(page, { sms })
  await createWorkspace(page)
  await openSection(page, 'Transactions')
  await addAccount(page, 'HDFC 1234')
  await addAccount(page, 'Cash wallet')
}

async function openScanDialog(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Scan SMS' }).click()
  const dialog = page.getByRole('dialog', { name: 'Scan SMS transactions' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function openAlertSettings(page: Page) {
  await openSection(page, 'Alerts')
  await page.getByRole('tab', { name: 'Settings' }).click()
}

function row(dialog: Locator, text: string, index = 0): Locator {
  return dialog.getByRole('row').filter({ hasText: text }).nth(index)
}

test.beforeEach(() => {
  // The SMS feature exists only in the Android app; one phone-sized run covers it.
  test.skip(test.info().project.name !== 'chromium-mobile')
})

test.afterEach(async ({ page }) => {
  // Every native call the app made must be one the Android fake emulates.
  expect(await unhandledNativeCalls(page)).toEqual([])
})

test('the web build offers no SMS scan or SMS reminder controls', async ({ page }) => {
  await createWorkspace(page)
  await openSection(page, 'Transactions')
  await addAccount(page, 'HDFC 1234')
  await expect(page.getByRole('button', { name: 'Scan SMS' })).toHaveCount(0)
  await openAlertSettings(page)
  await expect(page.getByText('Daily SMS expense reminder')).toHaveCount(0)
  await openSection(page, 'Settings')
  await page.getByRole('button', { name: 'Profile & preferences' }).click()
  await expect(page.getByRole('heading', { name: 'Daily expense reminder' })).toHaveCount(
    0,
  )
})

test('scanning reviews parsed SMS, skips non-transactions and imports chosen rows', async ({
  page,
}) => {
  await setUpAndroidWorkspace(page)
  const dialog = await openScanDialog(page)

  // Opening the dialog neither asks for SMS permission nor reads the inbox.
  await expect(
    dialog.getByText('Choose a timeframe to scan your SMS inbox.'),
  ).toBeVisible()
  expect(await nativeCalls(page, 'FinTrackSms')).toEqual([])

  await dialog.getByRole('button', { name: 'Last 24 hours' }).click()
  await expect(dialog.getByText('Found 4 messages (1 potential duplicate)')).toBeVisible()
  const smsCalls = await nativeCalls(page, 'FinTrackSms')
  expect(smsCalls.map((call) => call.method)).toEqual([
    'requestPermissions',
    'listMessages',
  ])

  // Scheduled, requested, card-bill, OTP and out-of-range messages are not offered.
  for (const absent of ['merchant@upi', '5,000', '10,000', '2,500', '492019']) {
    await expect(dialog.getByText(absent)).toHaveCount(0)
  }

  // The amount is the debit, not the balance quoted first.
  const swiggy = row(dialog, 'SWIGGY', 0)
  await expect(swiggy).toContainText(/−₹300(?![\d,])/)
  await expect(swiggy).not.toContainText('25,000')
  await expect(swiggy.getByRole('checkbox')).toBeChecked()
  await expect(swiggy.getByLabel('Account for SWIGGY')).toHaveValue(/.+/)

  // The UPI app's copy of the same payment is flagged and left unticked.
  const repeat = row(dialog, 'SWIGGY', 1)
  await expect(repeat).toContainText('Repeat SMS')
  await expect(repeat.getByRole('checkbox')).not.toBeChecked()

  // A salary credit is income.
  const salary = row(dialog, 'ACME PAYROLL')
  await expect(salary).toContainText('+₹50,000')
  await expect(salary.getByRole('checkbox')).toBeChecked()

  // Digits that match no account stay unassigned until the user chooses one.
  await expect(
    dialog.getByText('1 message did not match a single account.'),
  ).toBeVisible()
  const chai = row(dialog, 'CHAI POINT')
  await expect(chai.getByRole('checkbox')).toBeDisabled()
  await expect(chai.getByLabel('Account for CHAI POINT')).toHaveValue('')
  await expect(
    chai.getByLabel('Account for CHAI POINT').locator('option:checked'),
  ).toHaveText('Choose account (…9999)')
  await expect(
    dialog.getByRole('button', { name: 'Import 2 transactions' }),
  ).toBeEnabled()

  await chai.getByLabel('Account for CHAI POINT').selectOption({ label: 'Cash wallet' })
  await expect(chai.getByRole('checkbox')).toBeChecked()
  await dialog.getByRole('button', { name: 'Import 3 transactions' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Imported 3 transactions from SMS')).toBeVisible()

  const ledger = page.getByRole('list', { name: 'Transactions' })
  for (const description of ['SWIGGY', 'CHAI POINT', 'ACME PAYROLL']) {
    await expect(ledger.getByRole('button', { name: `Edit ${description}` })).toHaveCount(
      1,
    )
  }
})

test('a re-scan recognises imported SMS even after the transaction is edited', async ({
  page,
}) => {
  await setUpAndroidWorkspace(page)
  let dialog = await openScanDialog(page)
  await dialog.getByRole('button', { name: 'Last 24 hours' }).click()
  await dialog.getByRole('button', { name: 'Import 2 transactions' }).click()
  await expect(dialog).toBeHidden()

  // Edit the imported SWIGGY transaction: new account and description.
  await page.getByRole('button', { name: 'Edit SWIGGY' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit transaction' })
  await edit.getByLabel('Account', { exact: true }).selectOption({ label: 'Cash wallet' })
  await edit.getByLabel('Description').fill('Swiggy dinner')
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await expect(edit).toBeHidden()

  dialog = await openScanDialog(page)
  await dialog.getByRole('button', { name: 'Last 24 hours' }).click()
  await expect(row(dialog, 'SWIGGY', 0)).toContainText('Already recorded')
  await expect(row(dialog, 'SWIGGY', 0).getByRole('checkbox')).not.toBeChecked()
  await expect(row(dialog, 'ACME PAYROLL')).toContainText('Already recorded')
  // Only the unassigned message was never imported; it still needs an account.
  await expect(
    dialog.getByRole('button', { name: 'Import 0 transactions' }),
  ).toBeDisabled()
})

test('a denied SMS permission is explained and the inbox is not read', async ({
  page,
}) => {
  await emulateAndroid(page, { sms: inbox, smsPermission: 'denied' })
  await createWorkspace(page)
  await openSection(page, 'Transactions')
  await addAccount(page, 'HDFC 1234')
  const dialog = await openScanDialog(page)
  await dialog.getByRole('button', { name: 'Last 7 days' }).click()
  await expect(dialog.getByRole('alert')).toContainText(
    'Permission to read SMS was denied',
  )
  const methods = (await nativeCalls(page, 'FinTrackSms')).map((call) => call.method)
  expect(methods).toEqual(['requestPermissions'])
})

test('a custom range is validated and scans whole days in India time', async ({
  page,
}) => {
  await setUpAndroidWorkspace(page)
  const dialog = await openScanDialog(page)
  await dialog.getByRole('button', { name: 'Custom' }).click()
  await dialog.getByLabel('From date').fill('2026-02-14')
  await dialog.getByLabel('To date').fill('2026-02-10')
  await expect(dialog.getByRole('alert')).toHaveText(
    'End date must be on or after the start date.',
  )
  await expect(dialog.getByRole('button', { name: 'Scan these dates' })).toBeDisabled()
  expect(await nativeCalls(page, 'FinTrackSms')).toEqual([])

  await dialog.getByLabel('From date').fill('2026-02-10')
  await dialog.getByLabel('To date').fill('2026-02-14')
  await dialog.getByRole('button', { name: 'Scan these dates' }).click()

  // The older EMI deduction mentions the next due date but is still offered.
  await expect(row(dialog, '₹2,500')).toBeVisible()
  await expect(dialog.getByText('Found 5 messages (1 potential duplicate)')).toBeVisible()
  const list = (await nativeCalls(page, 'FinTrackSms')).find(
    (call) => call.method === 'listMessages',
  )
  expect(list?.options).toEqual({
    sinceMs: new Date('2026-02-10T00:00:00+05:30').getTime(),
    untilMs: new Date('2026-02-14T23:59:59.999+05:30').getTime(),
  })
})

test('a scan says when the device returned only the newest messages', async ({
  page,
}) => {
  const noise: FakeSms[] = Array.from({ length: DEVICE_SMS_LIMIT }, (_, index) => ({
    id: `otp-${index}`,
    address: 'VM-HDFCBK',
    body: `Your OTP is ${100000 + index}. Do not share it.`,
    at: `2026-02-14T09:${String(index % 60).padStart(2, '0')}:00`,
  }))
  // The only real transaction is the oldest message, so it is cut off.
  await setUpAndroidWorkspace(page, [
    ...noise,
    {
      id: 'old',
      address: 'VM-HDFCBK',
      body: 'Rs 640 debited from A/c XX1234 at DMART',
      at: '2026-02-13T12:00:00',
    },
  ])
  const dialog = await openScanDialog(page)
  await dialog.getByRole('button', { name: 'Last 24 hours' }).click()
  await expect(dialog.getByText(/only the newest were scanned/)).toBeVisible()
  await expect(
    dialog.getByText('No financial debit or credit SMS found in this timeframe.'),
  ).toBeVisible()
})

test('the daily SMS reminder is scheduled at the chosen time and opens the scan', async ({
  page,
}) => {
  await setUpAndroidWorkspace(page)
  await openAlertSettings(page)
  await page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Android reminders' }) })
    .getByRole('checkbox', { name: 'Disabled' })
    .click()
  await expect(page.getByRole('checkbox', { name: 'Enabled' })).toBeChecked()
  await expect(page.getByText(/local reminders? scheduled/)).toBeVisible()
  const toggle = page.getByRole('checkbox', { name: 'Daily SMS expense reminder' })
  await expect(toggle).toBeChecked()
  await page.getByLabel('Daily reminder time').fill('21:30')

  const smsReminders = async () =>
    (await scheduledNotifications(page))
      .filter((item) => String(item.extra.key).startsWith('sms-expense-reminder:'))
      .map((item) => ({ at: item.at, route: item.extra.route }))
      .sort((left, right) => left.at.localeCompare(right.at))
  await expect.poll(smsReminders).toEqual([
    {
      at: new Date('2026-02-14T21:30:00+05:30').toISOString(),
      route: '/transactions?action=scan-sms',
    },
    {
      at: new Date('2026-02-15T21:30:00+05:30').toISOString(),
      route: '/transactions?action=scan-sms',
    },
  ])

  // Settings shows the same preference.
  await openSection(page, 'Settings')
  await page.getByRole('button', { name: 'Profile & preferences' }).click()
  await expect(
    page.getByRole('heading', { name: 'Daily expense reminder' }),
  ).toBeVisible()
  await expect(page.getByLabel('Reminder time')).toHaveValue('21:30')

  // Tapping the notification opens the scan dialog; closing it clears the link.
  const [first] = await scheduledNotifications(page).then((items) =>
    items.filter((item) => String(item.extra.key).startsWith('sms-expense-reminder:')),
  )
  const delivered = await emitNativeEvent(
    page,
    'LocalNotifications',
    'localNotificationActionPerformed',
    { actionId: 'tap', notification: { id: first!.id, extra: first!.extra } },
  )
  expect(delivered).toBeGreaterThan(0)
  const dialog = page.getByRole('dialog', { name: 'Scan SMS transactions' })
  await expect(dialog).toBeVisible()
  await expect(page).toHaveURL(/\/transactions\?action=scan-sms$/)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/transactions$/)

  // Turning the reminder off removes its notifications.
  await openAlertSettings(page)
  // The checkbox follows the saved setting, so it changes once the save finishes.
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect.poll(smsReminders).toEqual([])
  await expect(page.getByLabel('Daily reminder time')).toHaveCount(0)
})

test('only FinTrack in-app reminder routes are opened from a notification', async ({
  page,
}) => {
  await setUpAndroidWorkspace(page)
  const tap = (id: number, extra: Record<string, string>) =>
    emitNativeEvent(page, 'LocalNotifications', 'localNotificationActionPerformed', {
      actionId: 'tap',
      notification: { id, extra },
    })
  // Each event reaches the app's listener, which ignores it.
  expect(await tap(1, { source: 'finapp', route: '//evil.example/path' })).toBe(1)
  expect(await tap(2, { source: 'finapp', route: 'https://evil.example/' })).toBe(1)
  expect(await tap(3, { source: 'other', route: '/settings' })).toBe(1)
  // A valid tap afterwards proves the earlier ones were processed and ignored.
  expect(await tap(4, { source: 'finapp', route: '/alerts' })).toBe(1)
  await expect(page).toHaveURL(/\/alerts$/)
  await expect(page.getByRole('heading', { name: 'Alerts', exact: true })).toBeVisible()
})

test('a reminder tapped while the app is locked opens after unlocking', async ({
  page,
}) => {
  await setUpAndroidWorkspace(page)
  await page.getByRole('button', { name: 'Lock application' }).click()
  await expect(page.getByRole('heading', { name: 'Unlock FinTrack' })).toBeVisible()

  // No screen is listening while locked; Android holds the tap until one is.
  const delivered = await emitNativeEvent(
    page,
    'LocalNotifications',
    'localNotificationActionPerformed',
    {
      actionId: 'tap',
      notification: {
        id: 7,
        extra: { source: 'finapp', route: '/transactions?action=scan-sms' },
      },
    },
  )
  expect(delivered).toBe(0)
  await expect(page.getByRole('dialog', { name: 'Scan SMS transactions' })).toHaveCount(0)

  await page.getByLabel('App PIN').fill(appPin)
  await page.getByRole('button', { name: 'Unlock', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Scan SMS transactions' })).toBeVisible()
})
