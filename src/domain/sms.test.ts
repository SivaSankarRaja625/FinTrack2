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

describe('independent review cases', () => {
  const parse = (body: string) => parseFinancialSms(sms(body))

  it.each([
    'Payment of Rs. 10,000.00 has been received on your HDFC Bank Credit Card XX5678. Thank you.',
    'Payment of INR 10000.00 received on your Axis Bank Credit Card XX5678',
    'Your payment of INR 10,000.00 has been credited to your ICICI Bank Credit Card XX9012.',
    'Rs 10,000 paid towards your credit card XX5678 from A/c XX1234 on 11-12-26.',
    'We have received your payment of Rs 799 for order 4432. Team Myntra',
  ])(
    'treats credit-card bill payments and merchant receipts as not importable: %s',
    (body) => {
      expect(parse(body)).toBeNull()
    },
  )

  it('keeps an EMI that was debited even when the next due date is mentioned', () => {
    const result = parse(
      'EMI of Rs 5,000 for loan a/c XX7890 has been debited from your a/c XX1234 on 05-12-26. Next EMI is due on 05-01-27',
    )
    expect(result?.kind).toBe('expense')
    expect(result?.amountPaise).toBe(500_000)
    expect(result?.rawAccountDigits).toBe('1234')
  })

  it('keeps an EMI deduction that mentions the next due date', () => {
    expect(
      parse('EMI of Rs 2,500 deducted from A/c XX1234. Next due date 05-01-27')
        ?.amountPaise,
    ).toBe(250_000)
  })

  it('keeps a credit when the message also mentions a card bill due', () => {
    const result = parse(
      'INR 5,000 credited to A/c XX1234 by NEFT from RENT. Your credit card bill is due on 15-12-26',
    )
    expect(result?.kind).toBe('income')
    expect(result?.amountPaise).toBe(500_000)
  })

  it('keeps a card spend that reports the total due', () => {
    const result = parse(
      'Rs 500 spent on Credit Card XX5678 at ZOMATO. Total due Rs 12,000',
    )
    expect(result?.kind).toBe('expense')
    expect(result?.amountPaise).toBe(50_000)
    expect(result?.merchant).toBe('ZOMATO')
  })

  it('keeps a salary credit that mentions payment and a debit card elsewhere', () => {
    const result = parse(
      'Your a/c XX1234 is credited with INR 80,000 on 01-12-26. Salary payment received from ACME. Use your debit card for offers.',
    )
    expect(result?.kind).toBe('income')
    expect(result?.amountPaise).toBe(8_000_000)
  })

  it('keeps a debit when an earlier declined attempt is mentioned', () => {
    expect(
      parse(
        'Rs 500 debited from A/c XX1234 to SWIGGY. Earlier txn declined has been retried successfully',
      )?.amountPaise,
    ).toBe(50_000)
  })

  it('keeps a bill paid by card', () => {
    const result = parse(
      'Your Airtel bill payment of Rs 499 received… Paid via HDFC Bank Card XX5678',
    )
    expect(result).not.toBeNull()
    expect(result?.rawAccountDigits).toBe('5678')
  })

  it('reads Kotak "AC X1234" and ICICI three-digit account numbers', () => {
    const kotak = parse(
      'Sent Rs.300.00 from Kotak Bank AC X1234 to zomato@paytm on 11-12-26',
    )
    expect(kotak?.rawAccountDigits).toBe('1234')
    expect(kotak?.merchant).toBe('zomato@paytm')
    expect(
      parse('ICICI Bank Acct XX123 debited for Rs 240.00 on 11-Dec-26; AMAZON credited.')
        ?.rawAccountDigits,
    ).toBe('123')
  })

  it('reads the payee from multi-segment Axis UPI details', () => {
    expect(
      parse(
        'INR 250.00 debited A/c no. XX1234 11-12-26 10:15:01 UPI/P2M/634512345678/SWIGGY Not you? SMS BLOCKUPI Cust ID to 919951860002 Axis Bank',
      )?.merchant,
    ).toBe('SWIGGY')
  })

  it('reads the remitter of an NEFT salary credit', () => {
    expect(
      parse(
        'Update! INR 80,000.00 deposited in HDFC Bank A/c XX1234 on 01-DEC-26 for NEFT Cr-CITI0000001-ACME CORP-ACME SALARY-CITIN26123456. Avl bal INR 1,20,000.00. Cheque deposits in A/C are subject to clearing',
      )?.merchant,
    ).toBe('ACME CORP')
  })

  it('reads the payee instead of the card in refund and card-spend messages', () => {
    expect(
      parse(
        'Refund of Rs 250.00 credited to your HDFC Bank Card ending 5678 from AMAZON.',
      )?.merchant,
    ).toBe('AMAZON')
    expect(
      parse('Rs 1,240.00 spent at IRCTC using your SBI Card ending 4321 on 11-12-26.')
        ?.merchant,
    ).toBe('IRCTC')
  })

  it('scales lakh and crore amounts and rejects amounts with three decimals', () => {
    expect(parse('Rs 1.5 lakh credited to A/c XX1234')?.amountPaise).toBe(15_000_000)
    expect(parse('Rs.100.505 debited from A/c XX1234')).toBeNull()
  })

  it('reads SBI UPI debits without a currency marker', () => {
    const result = parse(
      'Dear UPI user A/C X1234 debited by 120.0 on date 11Dec26 trf to ZOMATO Refno 634512345678. If not u? call 1800111109',
    )
    expect(result?.amountPaise).toBe(12_000)
    expect(result?.merchant).toBe('ZOMATO')
    expect(result?.reference).toBe('634512345678')
  })

  it('reads SBI ATM withdrawals', () => {
    const result = parse(
      'Dear Customer, transaction number 1234 for Rs.2000 by SBI Debit Card X5678 done at ATM on 11Dec26.',
    )
    expect(result?.kind).toBe('expense')
    expect(result?.amountPaise).toBe(200_000)
    expect(result?.rawAccountDigits).toBe('5678')
  })
})

describe('independent review cases: matching and duplicates', () => {
  const base = {
    includeInNetWorth: true,
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }
  const accounts: Account[] = [
    {
      ...base,
      id: 'a1234',
      name: 'HDFC 1234',
      institution: 'HDFC',
      type: 'savings',
      openingBalancePaise: 0,
    },
    {
      ...base,
      id: 'a9999',
      name: 'SBI 9999',
      institution: 'SBI',
      type: 'savings',
      openingBalancePaise: 0,
    },
    {
      ...base,
      id: 'icici',
      name: 'ICICI 0123',
      institution: 'ICICI',
      type: 'savings',
      openingBalancePaise: 0,
    },
  ]
  const at = (time: string) => new Date(`2026-12-11T${time}`).getTime()
  const existing = (overrides: Partial<Transaction>): Transaction => ({
    id: 'existing',
    accountId: 'a1234',
    destinationAccountId: null,
    categoryId: null,
    kind: 'expense',
    amountPaise: 20_000,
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

  it('does not flag the credit leg of a self-transfer that shares a UTR', () => {
    const previews = previewSmsTransactions({
      messages: [
        sms('Rs 5,000 debited from A/c XX1234 to SELF. UTR 998877665544', {
          id: 'd',
          dateMs: at('10:00:00'),
        }),
        sms('Rs 5,000 credited to A/c XX9999 from SELF. UTR 998877665544', {
          id: 'c',
          dateMs: at('10:00:05'),
        }),
      ],
      accounts,
      categories: [],
      existingTransactions: [],
    })
    expect(previews.map((p) => p.duplicate)).toEqual([false, false])
  })

  it('does not flag same-amount purchases with different references', () => {
    const previews = previewSmsTransactions({
      messages: [
        sms('Rs 200 debited from A/c XX1234 at CAFE. Ref 111111', {
          id: 'x',
          dateMs: at('10:00:00'),
        }),
        sms('Rs 200 debited from A/c XX1234 at CAFE. Ref 222222', {
          id: 'y',
          dateMs: at('18:00:00'),
        }),
      ],
      accounts,
      categories: [],
      existingTransactions: [],
    })
    expect(previews.map((p) => p.duplicate)).toEqual([false, false])
  })

  it('never marks an unassigned SMS as recorded on another account', () => {
    const [preview] = previewSmsTransactions({
      messages: [sms('Rs 70 debited from A/c XX4321 at TEA', { id: 'u' })],
      accounts,
      categories: [],
      existingTransactions: [existing({ amountPaise: 7_000, accountId: 'a9999' })],
    })
    expect(preview?.matchedAccountId).toBeNull()
    expect(preview?.duplicate).toBe(false)
  })

  it('does not match a recorded transaction whose saved reference differs', () => {
    const [preview] = previewSmsTransactions({
      messages: [sms('Rs 200 debited from A/c XX1234 at CAFE. Ref 222222')],
      accounts,
      categories: [],
      existingTransactions: [existing({ note: 'Ref: 111111' })],
    })
    expect(preview?.duplicate).toBe(false)
  })

  it('matches ICICI three-digit account numbers to the account ending in them', () => {
    const [preview] = previewSmsTransactions({
      messages: [
        sms('ICICI Bank Acct XX123 debited for Rs 240.00 on 11-Dec-26; AMAZON credited.'),
      ],
      accounts,
      categories: [],
      existingTransactions: [],
    })
    expect(preview?.matchedAccountId).toBe('icici')
  })

  it('flags the second copy of an identical SMS', () => {
    const message = sms('Rs 300 debited from A/c XX1234 at SWIGGY')
    const previews = previewSmsTransactions({
      messages: [message, { ...message, id: 'copy' }],
      accounts,
      categories: [],
      existingTransactions: [],
    })
    expect(previews.map((p) => p.duplicate)).toEqual([false, true])
  })
})

describe('second review cases', () => {
  const parse = (body: string) => parseFinancialSms(sms(body))

  it('does not treat a merchant name starting with "lac" as lakh', () => {
    expect(parse('Spent Rs 1,299 LACOSTE INDIA on Card XX1234')?.amountPaise).toBe(
      129_900,
    )
    expect(parse('Rs.1,299 Lacoste purchase debited from A/c XX1234')?.amountPaise).toBe(
      129_900,
    )
  })

  it('prefers an amount with a currency over a bare number after the verb', () => {
    expect(
      parse('Your A/c XX1234 debited for 2 items Rs 500 at DMART')?.amountPaise,
    ).toBe(50_000)
    expect(
      parse('Your HDFC Card XX1234 has been credited with 150 Reward Points'),
    ).toBeNull()
  })

  it('drops a failed payment that will be reversed, but keeps the reversal credit', () => {
    expect(
      parse(
        'UPI txn of Rs 500 to RAJ failed, Rs 500 debited from A/c XX1234 will be reversed in 48 hrs',
      ),
    ).toBeNull()
    const reversal = parse('Rs.300 reversed to your A/c XX1234 for failed txn Ref 556677')
    expect(reversal?.kind).toBe('income')
    expect(reversal?.amountPaise).toBe(30_000)
  })

  it.each([
    'Your A/c XX1234 is debited for Rs.10,000.00 towards ICICI Bank Credit Card XX5678 payment.',
    'Rs 3,000 debited from A/c XX1234 for Credit Card payment XX5678',
  ])('skips the debit leg of a credit-card bill payment: %s', (body) => {
    expect(parse(body)).toBeNull()
  })

  it('keeps a payment towards a gift card', () => {
    expect(
      parse('Rs 500 paid towards your Amazon Pay gift card from A/c XX1234')?.amountPaise,
    ).toBe(50_000)
  })

  it('keeps a debit whose own clause mentions a due date or collect request', () => {
    expect(
      parse('Your EMI of Rs 2,500 due on 05-02-26 has been debited from A/c XX1234')
        ?.amountPaise,
    ).toBe(250_000)
    expect(
      parse(
        'Rs.500 debited from a/c XX1234 towards collect request of merchant@ybl. Ref 778899001122',
      )?.amountPaise,
    ).toBe(50_000)
  })

  it('does not read digits of a date or account number as the amount', () => {
    expect(
      parse('A/c XX1234 debited on 14-02-26 INR 500.00 at SWIGGY')?.amountPaise,
    ).toBe(50_000)
    expect(parse('Card XX4321 INR 1,250.00 spent at AMAZON')?.amountPaise).toBe(125_000)
  })

  it('reads payees after a VPA in brackets and names with abbreviations', () => {
    expect(
      parse(
        'Rs.5000 debited from a/c **1234 on 14-02-26 to VPA abc@ybl(UPI Ref No 604512345678). Not you? Call on 18002586161 to report',
      )?.merchant,
    ).toBe('abc@ybl')
    expect(
      parse('Rs 450 spent on card XX1234 at St. Johns Cafe on 14-02-26')?.merchant,
    ).toBe('St. Johns Cafe')
    expect(parse('Rs 800 debited from A/c XX1234 to Dr. Mehta Clinic')?.merchant).toBe(
      'Dr. Mehta Clinic',
    )
    expect(parse('Rs 2,000 credited to A/c XX1234 from MR. A. SHARMA')?.merchant).toBe(
      'MR. A. SHARMA',
    )
    expect(parse('Rs 900 debited from A/c XX1234 to M/s. Sharma & Sons')?.merchant).toBe(
      'Sharma & Sons',
    )
  })

  it('reads formats that were dropped before', () => {
    const bob = parse(
      'Rs.500.00 Dr. from A/C XXXXXX1234 and Cr. to raj@okaxis. Ref 123456789',
    )
    expect(bob?.kind).toBe('expense')
    expect(bob?.merchant).toBe('raj@okaxis')
    expect(bob?.rawAccountDigits).toBe('1234')
    expect(
      parse('Txn Rs.250 on HDFC Bank Card XX1234 at ZOMATO on 14-02-26 is successful')
        ?.merchant,
    ).toBe('ZOMATO')
    const autopay = parse(
      'Autopay of Rs 199 for NETFLIX executed successfully from A/c XX1234',
    )
    expect(autopay?.amountPaise).toBe(19_900)
    expect(autopay?.merchant).toBe('NETFLIX')
    expect(
      parse('Rs 5000 transferred from A/c XX1234 to A/c XX9876 via IMPS')
        ?.rawAccountDigits,
    ).toBe('1234')
    expect(
      parse('IMPS of Rs 1,000 to RAJ KUMAR from A/c XX1234 is successful')?.amountPaise,
    ).toBe(100_000)
  })

  it('skips wallet loads, which are transfers', () => {
    expect(
      parse('Rs.500 added to your Paytm Wallet. Updated balance Rs 1,200'),
    ).toBeNull()
  })

  it('reads ICICI "UPI:" references', () => {
    expect(
      parse(
        'ICICI Bank Acct XX123 debited for Rs 240.00 on 11-Dec-26; AMAZON credited. UPI:604512345678',
      )?.reference,
    ).toBe('604512345678')
  })
})

describe('second review: fingerprint matches use up their transaction', () => {
  it('lets an identical earlier SMS be imported when only the later one was', () => {
    const account: Account = {
      id: 'a1234',
      name: 'HDFC 1234',
      institution: 'HDFC',
      type: 'savings',
      openingBalancePaise: 0,
      includeInNetWorth: true,
      archived: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }
    const body = 'Rs 200 spent on card XX1234 at TEA STALL'
    const a = sms(body, { id: 'a', dateMs: new Date('2026-12-11T10:00:00').getTime() })
    const b = sms(body, { id: 'b', dateMs: new Date('2026-12-11T12:00:00').getTime() })
    const imported: Transaction = {
      id: 'T',
      accountId: 'a1234',
      destinationAccountId: null,
      categoryId: null,
      kind: 'expense',
      amountPaise: 20_000,
      date: '2026-12-11',
      description: 'TEA STALL',
      note: '',
      tags: [],
      cleared: true,
      splits: [],
      recurringRuleId: null,
      importBatchId: null,
      smsFingerprint: parseFinancialSms(b)!.fingerprint,
      createdAt: '2026-12-11T00:00:00Z',
      updatedAt: '2026-12-11T00:00:00Z',
    }
    const previews = previewSmsTransactions({
      messages: [a, b],
      accounts: [account],
      categories: [],
      existingTransactions: [imported],
    })
    const bySms = Object.fromEntries(previews.map((p) => [p.smsId, p]))
    expect(bySms.b?.matchedTransactionId).toBe('T')
    expect(bySms.a?.matchedTransactionId).toBeNull()
  })
})
