import { describe, expect, it, vi } from 'vitest'

import { collectDatedReminders, planScheduledReminders } from './reminders'
import { createDefaultSettings, emptyFinanceData } from './defaults'

describe('SMS expense daily reminder', () => {
  it('includes daily SMS expense reminder when enabled', () => {
    const data = emptyFinanceData()
    const settings = {
      ...createDefaultSettings(),
      smsExpenseReminderEnabled: true,
      smsExpenseReminderTime: '21:00',
    }

    const reminders = collectDatedReminders(data, settings)
    const smsReminder = reminders.find((r) => r.key.startsWith('sms-expense-reminder:'))

    expect(smsReminder).toBeDefined()
    expect(smsReminder?.route).toBe('/transactions?action=scan-sms')
    expect(smsReminder?.ruleType).toBe('recurring-due')
    expect(smsReminder?.title).toContain('expenses')
  })

  it('excludes daily SMS expense reminder when explicitly disabled', () => {
    const data = emptyFinanceData()
    const settings = {
      ...createDefaultSettings(),
      smsExpenseReminderEnabled: false,
    }

    const reminders = collectDatedReminders(data, settings)
    const smsReminder = reminders.find((r) => r.key.startsWith('sms-expense-reminder:'))

    expect(smsReminder).toBeUndefined()
  })
})

describe('SMS expense reminder scheduling', () => {
  const settings = {
    ...createDefaultSettings(),
    smsExpenseReminderEnabled: true,
    smsExpenseReminderTime: '21:30',
  }
  // collectDatedReminders reads the clock, so tests fake it.
  const smsOnly = () =>
    collectDatedReminders(emptyFinanceData(), settings).filter((r) =>
      r.key.startsWith('sms-expense-reminder:'),
    )

  it('notifies at the chosen time today and tomorrow', () => {
    const now = new Date('2026-12-11T10:00:00')
    vi.useFakeTimers({ now })
    try {
      const planned = planScheduledReminders(smsOnly(), now, '22:00', '07:00')
      expect(planned.map((item) => item.at.toString())).toEqual([
        new Date('2026-12-11T21:30:00').toString(),
        new Date('2026-12-12T21:30:00').toString(),
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not send a late catch-up once today’s time has passed', () => {
    const now = new Date('2026-12-11T23:00:00')
    vi.useFakeTimers({ now })
    try {
      const planned = planScheduledReminders(smsOnly(), now, '22:00', '07:00')
      expect(planned.map((item) => item.at.toString())).toEqual([
        new Date('2026-12-12T21:30:00').toString(),
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})
