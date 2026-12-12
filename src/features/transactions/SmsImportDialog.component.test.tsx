// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useFinance } from '../../app/FinanceContext'
import { emptyFinanceData } from '../../domain/defaults'
import type { Transaction } from '../../domain/types'
import { fetchInboxSms, requestSmsPermission } from '../../platform/sms'
import { ToastProvider } from '../../ui/Toast'
import { SmsImportDialog } from './SmsImportDialog'

vi.mock('../../app/FinanceContext', () => ({ useFinance: vi.fn() }))
vi.mock('../../platform/sms', () => ({
  fetchInboxSms: vi.fn(),
  requestSmsPermission: vi.fn(),
}))

const commitImport = vi.fn()

beforeEach(() => {
  const data = emptyFinanceData()
  data.accounts = [
    {
      id: 'hdfc',
      name: 'HDFC 1234',
      institution: 'HDFC',
      type: 'savings',
      openingBalancePaise: 0,
      includeInNetWorth: true,
      archived: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ]
  vi.mocked(useFinance).mockReturnValue({
    data,
    commitImport,
  } as unknown as ReturnType<typeof useFinance>)
  vi.mocked(requestSmsPermission).mockResolvedValue(true)
  vi.mocked(fetchInboxSms).mockResolvedValue({
    truncated: true,
    messages: [
      {
        id: '1',
        address: 'VM-HDFCBK',
        body: 'Rs 300 debited from A/c XX1234 at SWIGGY',
        dateMs: Date.now() - 1000,
      },
      {
        id: '2',
        address: 'VM-ICICIB',
        body: 'Rs 80 debited from A/c XX9999 at CHAI POINT',
        dateMs: Date.now() - 500,
      },
    ],
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderDialog() {
  return render(
    <ToastProvider>
      <SmsImportDialog onClose={vi.fn()} />
    </ToastProvider>,
  )
}

describe('SmsImportDialog', () => {
  it('does not ask for SMS permission until a timeframe is chosen', () => {
    renderDialog()
    expect(requestSmsPermission).not.toHaveBeenCalled()
    expect(fetchInboxSms).not.toHaveBeenCalled()
  })

  it('imports only messages with an account and stores their fingerprint', async () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Last 24 hours' }))

    expect(await screen.findByText(/only the newest were scanned/)).toBeTruthy()
    expect(screen.getByText(/did not match a single account/)).toBeTruthy()
    const unmatched = screen.getByRole('checkbox', { name: 'Select CHAI POINT' })
    expect((unmatched as HTMLInputElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /Import 1 transaction/ }))
    await waitFor(() => expect(commitImport).toHaveBeenCalledTimes(1))
    const [transactions] = commitImport.mock.calls[0] as [Transaction[]]
    expect(transactions).toHaveLength(1)
    expect(transactions[0]?.accountId).toBe('hdfc')
    expect(transactions[0]?.smsFingerprint).toMatch(/^sms1-/)
  })

  it('validates a custom range before scanning', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }))
    fireEvent.change(screen.getByLabelText('From date'), {
      target: { value: '2026-12-10' },
    })
    fireEvent.change(screen.getByLabelText('To date'), {
      target: { value: '2026-12-01' },
    })
    expect(screen.getByRole('alert').textContent).toMatch(/on or after the start date/)
    expect(
      (screen.getByRole('button', { name: 'Scan these dates' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })
})
