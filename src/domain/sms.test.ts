import { describe, expect, it } from 'vitest'

import type { Account, Category, Transaction } from './types'
import { parseFinancialSms, previewSmsTransactions, type RawSmsMessage } from './sms'

describe('parseFinancialSms', () => {
  it('parses an HDFC card debit SMS correctly', () => {
    const raw: RawSmsMessage = {
      id: '1',
      address: 'VM-HDFCBK',
      body: 'Spent INR 450.00 on CARD xx1234 at SWIGGY on 24-10-2026. Bal: INR 12,340.',
      dateMs: new Date('2026-10-24T12:30:00Z').getTime(),
    }
    const result = parseFinancialSms(raw)
    expect(result).not.toBeNull()
    expect(result?.amountPaise).toBe(45000)
    expect(result?.kind).toBe('expense')
    expect(result?.rawAccountDigits).toBe('1234')
    expect(result?.merchant).toContain('SWIGGY')
    expect(result?.date).toBe('2026-10-24')
  })

  it('parses an SBI UPI debit SMS correctly', () => {
    const raw: RawSmsMessage = {
      id: '2',
      address: 'AX-SBIUPI',
      body: 'Dear SBI UPI User, A/c ..5678 debited by Rs.150.00 on 24-Oct-26 transfer to Zomato Ref 987654.',
      dateMs: new Date('2026-10-24T13:00:00Z').getTime(),
    }
    const result = parseFinancialSms(raw)
    expect(result).not.toBeNull()
    expect(result?.amountPaise).toBe(15000)
    expect(result?.kind).toBe('expense')
    expect(result?.rawAccountDigits).toBe('5678')
    expect(result?.merchant).toContain('Zomato')
    expect(result?.reference).toBe('987654')
  })

  it('parses an ICICI bank debit SMS correctly', () => {
    const raw: RawSmsMessage = {
      id: '3',
      address: 'VK-ICICIB',
      body: 'A/c *4321 debited for Rs 2,500.00 on 24-Oct-26 by UPI/34523/AMAZON. Avail Bal: Rs 15,200.',
      dateMs: new Date('2026-10-24T14:00:00Z').getTime(),
    }
    const result = parseFinancialSms(raw)
    expect(result).not.toBeNull()
    expect(result?.amountPaise).toBe(250000)
    expect(result?.kind).toBe('expense')
    expect(result?.rawAccountDigits).toBe('4321')
    expect(result?.merchant).toContain('AMAZON')
  })

  it('parses a refund / credit SMS as income', () => {
    const raw: RawSmsMessage = {
      id: '4',
      address: 'VM-HDFCBK',
      body: 'Refund of Rs 250.00 credited to Card xx1234 on 24-10-2026 from SWIGGY.',
      dateMs: new Date('2026-10-24T15:00:00Z').getTime(),
    }
    const result = parseFinancialSms(raw)
    expect(result).not.toBeNull()
    expect(result?.amountPaise).toBe(25000)
    expect(result?.kind).toBe('income')
    expect(result?.rawAccountDigits).toBe('1234')
  })

  it('filters out OTP messages even if amount is present', () => {
    const raw: RawSmsMessage = {
      id: '5',
      address: 'VM-HDFCBK',
      body: 'Your OTP for HDFC Bank NetBanking transaction of Rs 5000 is 492019. Do not share OTP with anyone.',
      dateMs: new Date('2026-10-24T15:30:00Z').getTime(),
    }
    expect(parseFinancialSms(raw)).toBeNull()
  })

  it('filters out non-financial promotional spam', () => {
    const raw: RawSmsMessage = {
      id: '6',
      address: 'BP-LOAN',
      body: 'Pre-approved personal loan up to Rs 5 Lakhs! Click https://example.com to claim.',
      dateMs: new Date('2026-10-24T16:00:00Z').getTime(),
    }
    expect(parseFinancialSms(raw)).toBeNull()
  })
})

describe('previewSmsTransactions', () => {
  const accounts: Account[] = [
    {
      id: 'acc-1',
      name: 'HDFC Credit Card',
      institution: 'HDFC Bank',
      type: 'credit-card',
      openingBalancePaise: 0,
      includeInNetWorth: true,
      archived: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      creditCardDetails: {
        lastFour: '1234',
        creditLimitPaise: 10000000,
        statementDay: 1,
        paymentDueDay: 20,
      },
    },
    {
      id: 'acc-2',
      name: 'SBI Savings',
      institution: 'State Bank of India',
      type: 'savings',
      openingBalancePaise: 5000000,
      includeInNetWorth: true,
      archived: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ]

  const categories: Category[] = [
    {
      id: 'cat-food',
      name: 'Food & Dining',
      kind: 'expense',
      parentId: null,
      essential: true,
      color: '#f97316',
      system: false,
      archived: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ]

  const existingTransactions: Transaction[] = [
    {
      id: 'txn-existing',
      accountId: 'acc-1',
      destinationAccountId: null,
      categoryId: 'cat-food',
      kind: 'expense',
      amountPaise: 45000,
      date: '2026-10-24',
      description: 'SWIGGY',
      note: '',
      tags: [],
      cleared: true,
      splits: [],
      recurringRuleId: null,
      importBatchId: null,
      createdAt: '2026-10-24T12:00:00Z',
      updatedAt: '2026-10-24T12:00:00Z',
    },
  ]

  it('matches account, suggests category, and flags duplicates', () => {
    const messages: RawSmsMessage[] = [
      {
        id: 'msg-1',
        address: 'VM-HDFCBK',
        body: 'Spent INR 450.00 on CARD xx1234 at SWIGGY on 24-10-2026.',
        dateMs: new Date('2026-10-24T12:30:00Z').getTime(),
      },
      {
        id: 'msg-2',
        address: 'VM-HDFCBK',
        body: 'Spent INR 1,200.00 on CARD xx1234 at ZOMATO on 24-10-2026.',
        dateMs: new Date('2026-10-24T13:30:00Z').getTime(),
      },
    ]

    const preview = previewSmsTransactions({
      messages,
      accounts,
      categories,
      existingTransactions,
    })

    expect(preview).toHaveLength(2)

    // First one matches existing transaction => duplicate
    expect(preview[0]?.matchedAccountId).toBe('acc-1')
    expect(preview[0]?.duplicate).toBe(true)
    expect(preview[0]?.matchedTransactionId).toBe('txn-existing')

    // Second one is new => not duplicate, category matched to food
    expect(preview[1]?.matchedAccountId).toBe('acc-1')
    expect(preview[1]?.duplicate).toBe(false)
    expect(preview[1]?.suggestedCategoryId).toBe('cat-food')
  })
})

function sms(body: string, overrides: Partial<RawSmsMessage> = {}): RawSmsMessage {
  return {
    id: overrides.id ?? body.slice(0, 12),
    address: overrides.address ?? 'VM-HDFCBK',
    body,
    dateMs: overrides.dateMs ?? new Date('2026-12-11T10:00:00').getTime(),
  }
}

describe('parseFinancialSms: messages that are not posted transactions', () => {
  it.each([
    'Your EMI of Rs 5,000 will be debited from A/c XX1234 on 15-Dec.',
    'Rs 1,200 has been requested by merchant@upi. On approval, amount will be debited.',
    'Collect request of Rs 300 from shop@upi. Approve in your UPI app.',
    'Your credit card XX4321 bill of Rs 8,200 is due on 20-Dec. Minimum amount due Rs 410.',
    'Txn of Rs 999 on card XX4321 at FLIPKART declined due to insufficient limit.',
    'Payment of Rs 10,000 received towards your credit card XX4321. Thank you.',
    'We have received payment of Rs 4,500 on your Card ending 4321.',
  ])('ignores: %s', (body) => {
    expect(parseFinancialSms(sms(body))).toBeNull()
  })
})

describe('parseFinancialSms: amounts, references and merchants', () => {
  it('uses the transaction amount, not an available balance that comes first', () => {
    const result = parseFinancialSms(
      sms('Avl Bal Rs 25,000.00. Rs 300 debited from A/c XX1234 at SWIGGY on 11-Dec.'),
    )
    expect(result?.amountPaise).toBe(30_000)
    expect(result?.kind).toBe('expense')
    expect(result?.merchant).toBe('SWIGGY')
  })

  it('converts amounts to paise exactly', () => {
    expect(
      parseFinancialSms(sms('Rs 1,00,000.10 debited from A/c XX1234'))?.amountPaise,
    ).toBe(10_000_010)
    expect(parseFinancialSms(sms('INR 19.9 spent on card XX1234'))?.amountPaise).toBe(
      1_990,
    )
  })

  it('does not read a reference out of the word refund', () => {
    const result = parseFinancialSms(
      sms('Refund of Rs 499.00 credited to your A/c XX1234 on 10-Dec.'),
    )
    expect(result?.kind).toBe('income')
    expect(result?.amountPaise).toBe(49_900)
    expect(result?.reference).toBeNull()
  })

  it('does not treat "Txn of" as a reference', () => {
    expect(
      parseFinancialSms(sms('Txn of Rs 250 on card XX1234 at UBER on 11-Dec.'))
        ?.reference,
    ).toBeNull()
  })

  it('reads UTR/Ref numbers and strips VPA from payees', () => {
    const result = parseFinancialSms(
      sms('Rs 450 debited from A/c XX1234 to VPA shop@upi on 11-Dec. Ref 123456789012'),
    )
    expect(result?.reference).toBe('123456789012')
    expect(result?.merchant).toBe('shop@upi')
  })

  it('skips an account reference when looking for the payee', () => {
    const result = parseFinancialSms(
      sms('Rs 120 debited from your A/c XX1234 to Chai Point on 11-Dec.'),
    )
    expect(result?.merchant).toBe('Chai Point')
  })

  it('decides debit or credit by whichever word comes first', () => {
    expect(
      parseFinancialSms(sms('Rs 500 credited to A/c XX1234 by NEFT, paid by ACME LTD.'))
        ?.kind,
    ).toBe('income')
  })

  it('keeps a stable fingerprint for the same message', () => {
    const message = sms('Rs 300 debited from A/c XX1234 at SWIGGY')
    expect(parseFinancialSms(message)?.fingerprint).toBe(
      parseFinancialSms({ ...message, id: 'other-id' })?.fingerprint,
    )
  })
})

describe('previewSmsTransactions: accounts and duplicates', () => {
  const base = {
    includeInNetWorth: true,
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }
  const accounts: Account[] = [
    {
      ...base,
      id: 'savings',
      name: 'SBI Savings',
      institution: 'SBI',
      type: 'savings',
      openingBalancePaise: 0,
    },
    {
      ...base,
      id: 'hdfc',
      name: 'HDFC 1234',
      institution: 'HDFC',
      type: 'savings',
      openingBalancePaise: 0,
    },
  ]
  const transaction = (overrides: Partial<Transaction>): Transaction => ({
    id: 't',
    accountId: 'hdfc',
    destinationAccountId: null,
    categoryId: null,
    kind: 'expense',
    amountPaise: 30_000,
    date: '2026-12-11',
    description: 'x',
    note: '',
    tags: [],
    cleared: true,
    splits: [],
    recurringRuleId: null,
    importBatchId: null,
    createdAt: '2026-12-11T00:00:00Z',
    updatedAt: '2026-12-11T00:00:00Z',
    ...overrides,
  })

  it('leaves unknown account digits unassigned instead of using the first account', () => {
    const [preview] = previewSmsTransactions({
      messages: [sms('Rs 300 debited from A/c XX9999 at SWIGGY')],
      accounts,
      categories: [],
      existingTransactions: [],
    })
    expect(preview?.matchedAccountId).toBeNull()
  })

  it('matches digits in an account name only as a whole number', () => {
    const extra: Account = { ...accounts[1]!, id: 'other', name: 'Wallet 51234' }
    const [preview] = previewSmsTransactions({
      messages: [sms('Rs 300 debited from A/c XX1234 at SWIGGY')],
      accounts: [...accounts, extra],
      categories: [],
      existingTransactions: [],
    })
    expect(preview?.matchedAccountId).toBe('hdfc')
  })

  it('flags a repeat SMS for the same transaction within one scan', () => {
    const previews = previewSmsTransactions({
      messages: [
        sms('Rs 300 debited from A/c XX1234 at SWIGGY. Ref 445566', { id: 'a' }),
        sms('Rs.300.00 sent from A/c XX1234 to SWIGGY Ref 445566', {
          id: 'b',
          address: 'AX-HDFCUPI',
          dateMs: new Date('2026-12-11T10:01:00').getTime(),
        }),
      ],
      accounts,
      categories: [],
      existingTransactions: [],
    })
    expect(previews.map((p) => p.duplicate)).toEqual([false, true])
    expect(previews[1]?.duplicateOfSmsId).toBe('a')
  })

  it('recognises an already imported SMS by fingerprint even if its account was changed', () => {
    const message = sms('Rs 300 debited from A/c XX1234 at SWIGGY')
    const fingerprint = parseFinancialSms(message)!.fingerprint
    const [preview] = previewSmsTransactions({
      messages: [message],
      accounts,
      categories: [],
      existingTransactions: [
        transaction({
          id: 'imported',
          accountId: 'savings',
          smsFingerprint: fingerprint,
        }),
      ],
    })
    expect(preview?.matchedTransactionId).toBe('imported')
  })

  it('lets one existing transaction explain only one SMS', () => {
    const previews = previewSmsTransactions({
      messages: [
        sms('Rs 300 debited from A/c XX1234 at CAFE A', { id: 'a' }),
        sms('Rs 300 debited from A/c XX1234 at CAFE B', {
          id: 'b',
          dateMs: new Date('2026-12-11T18:00:00').getTime(),
        }),
      ],
      accounts,
      categories: [],
      existingTransactions: [transaction({ id: 'existing' })],
    })
    expect(previews[0]?.matchedTransactionId).toBe('existing')
    // The second SMS is still flagged as a likely repeat of the first, for review.
    expect(previews[1]?.matchedTransactionId).toBeNull()
  })
})

describe('parseFinancialSms: card purchases still count', () => {
  it('keeps a card purchase that mentions payment', () => {
    const result = parseFinancialSms(
      sms(
        'Payment of Rs 640 made at DMART using card XX4321 was successful. Txn paid on 11-Dec.',
      ),
    )
    expect(result?.kind).toBe('expense')
    expect(result?.amountPaise).toBe(64_000)
  })
})
