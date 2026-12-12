import type { Account, Category, ISODate, Paise, Transaction } from './types'

export interface RawSmsMessage {
  id: string
  address: string
  body: string
  dateMs: number
}

export interface ParsedSmsTransaction {
  smsId: string
  /** Stable key derived from sender, timestamp and body; survives SMS id changes. */
  fingerprint: string
  date: ISODate
  amountPaise: Paise
  kind: 'expense' | 'income'
  merchant: string
  rawAccountDigits: string | null
  reference: string | null
}

export interface SmsCandidatePreview extends ParsedSmsTransaction {
  /** Null when the SMS names no account digits, or they match no single account. */
  matchedAccountId: string | null
  suggestedCategoryId: string | null
  duplicate: boolean
  /** Existing transaction this SMS appears to repeat. */
  matchedTransactionId: string | null
  /** Earlier SMS in the same scan that reports the same transaction. */
  duplicateOfSmsId: string | null
}

function formatDate(dateMs: number): ISODate {
  const d = new Date(dateMs)
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** cyrb53: a fast, synchronous 53-bit string hash. Not cryptographic. */
function hash53(value: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

export function smsFingerprint(sms: RawSmsMessage): string {
  return `sms1-${hash53(`${sms.address}\u0000${sms.dateMs}\u0000${sms.body}`)}`
}

const OTP_PATTERN =
  /\b(?:otp|one\s*time\s*password|verification\s*code|security\s*code|secret\s*code)\b/i
const PROMO_PATTERN =
  /\b(?:apply\s+now|claim\s+now|pre-approved|eligible\s+for|click\s+here|congratulations)\b/i
const POSTED_WORD_PATTERN = /\b(?:debited|spent|paid|withdrawn|credited|refund(?:ed)?)\b/i

/** Messages about money that has not moved (yet), or did not move. */
const NOT_POSTED_PATTERNS = [
  /\bwill\s+be\s+(?:auto[-\s]?)?(?:debited|deducted|charged|credited|paid|processed)\b/i,
  /\b(?:is|are|was|amount|payment|bill|emi|dues?)\s+(?:now\s+)?due\b/i,
  /\bdue\s+(?:on|by|date)\b/i,
  /\b(?:minimum|min\.?|total)\s+(?:amount\s+)?due\b/i,
  /\b(?:has|have)\s+requested\b/i,
  /\brequested\s+(?:money|payment|by|from)\b/i,
  /\bcollect\s+request\b/i,
  /\bon\s+approval\b/i,
  /\b(?:declined|failed|unsuccessful|could\s+not\s+be\s+processed)\b/i,
  /\b(?:scheduled|upcoming)\s+(?:debit|payment|transaction|emi)\b/i,
]

/** A payment towards a credit card is a transfer, not income. */
function isCardBillPayment(body: string): boolean {
  if (!/\b(?:credit\s+)?card\b/i.test(body)) return false
  if (/\b(?:refund|cashback|reversal|reversed)\b/i.test(body)) return false
  return (
    /\bpayment\b[^.]*\b(?:received|credited)\b/i.test(body) ||
    /\b(?:received|credited)\b[^.]*\btowards\b[^.]*\bcard\b/i.test(body) ||
    /\b(?:received|credited)\b[^.]*\bpayment\b/i.test(body)
  )
}

const DEBIT_WORDS =
  /\b(?:debited|spent|paid|sent|withdrawn|deducted|charged|purchase|txn\s+of)\b/gi
const CREDIT_WORDS = /\b(?:credited|refund(?:ed)?|received|deposited|cashback)\b/gi

function firstIndex(pattern: RegExp, body: string): number {
  pattern.lastIndex = 0
  const match = pattern.exec(body)
  return match ? match.index : -1
}

interface AmountMatch {
  paise: Paise
  index: number
}

const CURRENCY_AMOUNT =
  /(?<![A-Za-z])(?:INR|Rs\.?|₹)\s*(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*(?:\.\d{1,2})?)\s*(?:INR|Rs\b\.?|₹)/gi
/** Text right before an amount that marks it as a balance or limit, not the transaction. */
const BALANCE_CONTEXT =
  /(?:\bbal(?:ance)?|\bavl|\bavail(?:able)?|\blimit|\blmt|\boutstanding|\bo\/s)[\s.:\-a-z]{0,20}$/i

function toPaise(raw: string): Paise | null {
  const clean = raw.replace(/,/g, '')
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean)
  if (!match?.[1]) return null
  const rupees = Number(match[1])
  const fraction = Number((match[2] ?? '').padEnd(2, '0'))
  const paise = rupees * 100 + fraction
  if (!Number.isSafeInteger(paise) || paise <= 0) return null
  return paise
}

function findTransactionAmount(body: string, anchor: number): Paise | null {
  const candidates: AmountMatch[] = []
  CURRENCY_AMOUNT.lastIndex = 0
  for (const match of body.matchAll(CURRENCY_AMOUNT)) {
    const raw = match[1] ?? match[2]
    if (!raw) continue
    const before = body.slice(Math.max(0, match.index - 30), match.index)
    if (BALANCE_CONTEXT.test(before)) continue
    const paise = toPaise(raw)
    if (paise !== null) candidates.push({ paise, index: match.index })
  }
  if (candidates.length === 0) return null
  // The amount nearest to the debit/credit word is the transaction amount.
  candidates.sort((a, b) => Math.abs(a.index - anchor) - Math.abs(b.index - anchor))
  return candidates[0]!.paise
}

const ACCOUNT_REFERENCE = /^(?:your\s+)?(?:a\/c|ac|acct|account|card|bank|xx|\*)/i

function cleanMerchant(value: string): string | null {
  const trimmed = value
    .trim()
    .replace(/^(?:vpa|upi(?:\s+id)?)\s+/i, '')
    .replace(/[\s.,-]+$/, '')
  if (!trimmed || ACCOUNT_REFERENCE.test(trimmed)) return null
  if (/^[\dxX*.\s]+$/.test(trimmed)) return null
  return trimmed.slice(0, 120)
}

function findMerchant(body: string): string | null {
  const upi =
    /UPI\/[A-Za-z0-9]+\/([A-Za-z0-9\s._\-@&]+?)(?=\s+(?:on|avail|avl|bal|ref|via)\b|[.]\s|[.]?$)/i.exec(
      body,
    )
  const fromUpi = upi?.[1] ? cleanMerchant(upi[1]) : null
  if (fromUpi) return fromUpi

  const general =
    /\b(?:at|to|info:?|from|towards)\s+([A-Za-z0-9\s._\-@&]+?)(?=\s+(?:on|avail|avl|bal|ref|upi|via|dated|for)\b|[.]\s|[.]?$)/gi
  for (const match of body.matchAll(general)) {
    const merchant = match[1] ? cleanMerchant(match[1]) : null
    if (merchant) return merchant
  }
  return null
}

const REFERENCE_PATTERN =
  /\b(?:ref(?:erence)?|rrn|utr|txn\s*(?:id|ref|no))\b\.?\s*(?:no\.?|number|#)?\s*[:\-#]?\s*([A-Za-z0-9]*\d[A-Za-z0-9]*)/i

function findReference(body: string): string | null {
  const match = REFERENCE_PATTERN.exec(body)
  const value = match?.[1]
  return value && value.length >= 4 ? value : null
}

export function parseFinancialSms(sms: RawSmsMessage): ParsedSmsTransaction | null {
  const body = sms.body?.replace(/\s+/g, ' ').trim()
  if (!body) return null

  if (OTP_PATTERN.test(body)) return null
  if (PROMO_PATTERN.test(body) && !POSTED_WORD_PATTERN.test(body)) return null
  if (NOT_POSTED_PATTERNS.some((pattern) => pattern.test(body))) return null
  if (isCardBillPayment(body)) return null

  // Whichever kind of word appears first decides debit or credit.
  const debitAt = firstIndex(DEBIT_WORDS, body)
  const creditAt = firstIndex(CREDIT_WORDS, body)
  if (debitAt < 0 && creditAt < 0) return null
  const kind: 'expense' | 'income' =
    creditAt >= 0 && (debitAt < 0 || creditAt < debitAt) ? 'income' : 'expense'
  const anchor = kind === 'income' ? creditAt : debitAt

  const amountPaise = findTransactionAmount(body, anchor)
  if (amountPaise === null) return null

  const accountMatch =
    /(?:a\/c|acct|account|card|ending(?:\s+with)?)\s*(?:no\.?)?\s*(?:[*xX]+|\.{2,})?\s*(\d{4})\b/i.exec(
      body,
    ) ??
    /[*xX]{2,}(\d{4})\b/.exec(body) ??
    /\.{2,}(\d{4})\b/.exec(body)

  return {
    smsId: sms.id,
    fingerprint: smsFingerprint(sms),
    date: formatDate(sms.dateMs),
    amountPaise,
    kind,
    merchant: findMerchant(body) ?? (sms.address || 'Unknown'),
    rawAccountDigits: accountMatch?.[1] ?? null,
    reference: findReference(body),
  }
}

function suggestCategory(merchant: string, categories: Category[]): string | null {
  const lower = merchant.toLowerCase()

  const foodKeywords = [
    'swiggy',
    'zomato',
    'restaurant',
    'cafe',
    'food',
    'eats',
    'mcdonald',
    'starbucks',
    'blinkit',
    'zepto',
    'instamart',
    'dining',
  ]
  const shoppingKeywords = [
    'amazon',
    'flipkart',
    'myntra',
    'retail',
    'mart',
    'store',
    'shop',
  ]
  const transportKeywords = ['uber', 'ola', 'irctc', 'metro', 'petrol', 'fuel', 'rail']
  const utilityKeywords = [
    'bescom',
    'airtel',
    'jio',
    'electricity',
    'water',
    'gas',
    'bill',
    'broadband',
  ]

  let targetType: string | null = null
  if (foodKeywords.some((k) => lower.includes(k))) targetType = 'food'
  else if (shoppingKeywords.some((k) => lower.includes(k))) targetType = 'shopping'
  else if (transportKeywords.some((k) => lower.includes(k))) targetType = 'transport'
  else if (utilityKeywords.some((k) => lower.includes(k))) targetType = 'utility'

  if (!targetType) return null

  const match = categories.find((c) => {
    if (c.kind !== 'expense' || c.archived) return false
    const name = c.name.toLowerCase()
    return (
      name.includes(targetType) ||
      (targetType === 'food' && (name.includes('dining') || name.includes('grocer')))
    )
  })

  return match ? match.id : null
}

/** Finds the one active account the SMS digits identify; null when none or several match. */
export function matchSmsAccount(
  digits: string | null,
  accounts: Account[],
): string | null {
  if (!digits) return null
  const active = accounts.filter((account) => !account.archived)
  const byCard = active.filter(
    (account) => account.creditCardDetails?.lastFour === digits,
  )
  if (byCard.length === 1) return byCard[0]!.id
  if (byCard.length > 1) return null
  const standalone = new RegExp(`(?:^|\\D)${digits}(?:\\D|$)`)
  const byName = active.filter(
    (account) => standalone.test(account.name) || standalone.test(account.institution),
  )
  return byName.length === 1 ? byName[0]!.id : null
}

function sameTransaction(
  candidate: {
    accountId: string | null
    date: string
    amountPaise: number
    kind: string
  },
  other: { accountId: string | null; date: string; amountPaise: number; kind: string },
): boolean {
  return (
    candidate.date === other.date &&
    candidate.amountPaise === other.amountPaise &&
    candidate.kind === other.kind &&
    (candidate.accountId === null ||
      other.accountId === null ||
      candidate.accountId === other.accountId)
  )
}

export function previewSmsTransactions(options: {
  messages: RawSmsMessage[]
  accounts: Account[]
  categories: Category[]
  existingTransactions: Transaction[]
}): SmsCandidatePreview[] {
  const { messages, accounts, categories, existingTransactions } = options
  const previews: SmsCandidatePreview[] = []
  // Each existing transaction can explain at most one SMS.
  const consumed = new Set<string>()
  const importedFingerprints = new Map<string, string>()
  for (const transaction of existingTransactions) {
    if (transaction.smsFingerprint) {
      importedFingerprints.set(transaction.smsFingerprint, transaction.id)
    }
  }

  // Oldest first, so the first SMS about a transaction is the one kept.
  const ordered = [...messages].sort((a, b) => a.dateMs - b.dateMs)

  for (const message of ordered) {
    const parsed = parseFinancialSms(message)
    if (!parsed) continue

    const matchedAccountId = matchSmsAccount(parsed.rawAccountDigits, accounts)
    const suggestedCategoryId =
      parsed.kind === 'expense' ? suggestCategory(parsed.merchant, categories) : null

    let matchedTransactionId: string | null =
      importedFingerprints.get(parsed.fingerprint) ?? null
    let duplicateOfSmsId: string | null = null

    if (!matchedTransactionId) {
      const earlier = previews.find(
        (item) =>
          item.fingerprint === parsed.fingerprint ||
          (parsed.reference !== null && item.reference === parsed.reference) ||
          sameTransaction(
            { ...parsed, accountId: matchedAccountId },
            { ...item, accountId: item.matchedAccountId },
          ),
      )
      if (earlier) duplicateOfSmsId = earlier.smsId
    }

    if (!matchedTransactionId && !duplicateOfSmsId) {
      const existing = existingTransactions.find(
        (transaction) =>
          !consumed.has(transaction.id) &&
          sameTransaction(
            { ...parsed, accountId: matchedAccountId },
            { ...transaction, accountId: transaction.accountId },
          ),
      )
      if (existing) {
        matchedTransactionId = existing.id
        consumed.add(existing.id)
      }
    }

    previews.push({
      ...parsed,
      matchedAccountId,
      suggestedCategoryId,
      duplicate: matchedTransactionId !== null || duplicateOfSmsId !== null,
      matchedTransactionId,
      duplicateOfSmsId,
    })
  }

  return previews
}
