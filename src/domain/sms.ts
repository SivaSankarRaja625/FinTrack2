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

/** Abbreviations and initials whose full stop does not end a sentence. */
const ABBREVIATION = String.raw`\b(?:rs|no|info|avl|bal|ltd|pvt|inr|a\/c|acct|txn|ref|dt|st|mr|mrs|ms|m\/s|smt|shri|jr|sr|dr|cr|vpa|[a-z])`

/**
 * Splits a message into clauses at sentence ends, semicolons and comma-space,
 * without splitting abbreviations such as "Rs." or "A/c no." or decimals.
 */
function clauses(body: string): string[] {
  return body
    .split(new RegExp(String.raw`(?<!${ABBREVIATION})[.;!]\s+|,\s+`, 'i'))
    .map((part) => part.trim())
    .filter(Boolean)
}

/**
 * A posted-money verb that is not in the future ("will be debited"). A clause
 * with one reports money that moved, even if it also mentions a due date.
 */
const POSTED_VERB =
  /(?<!\bwill\s+be\s+(?:auto[-\s]?)?)\b(?:debited|credited|deducted|spent|withdrawn|paid|received|transferred|executed|deposited)\b/i

/** Clauses about money that has not moved yet, unless they also report posted money. */
const NOT_YET_POSTED = [
  /\bwill\s+be\s+(?:auto[-\s]?)?(?:debited|deducted|charged|credited|paid|processed)\b/i,
  /\b(?:is|are|amount|payment|bill|emi|dues?)\s+(?:now\s+)?due\b/i,
  /\bdue\s+(?:on|by|date)\b/i,
  /\b(?:minimum|min\.?|total)\s+(?:amount\s+)?due\b/i,
  /\b(?:has|have)\s+(?:been\s+)?requested\b/i,
  /\brequested\s+(?:money|payment|by|from)\b/i,
  /\bcollect\s+request\b/i,
  /\bon\s+approval\b/i,
  /\b(?:scheduled|upcoming)\s+(?:debit|payment|transaction|emi)\b/i,
]

/** Clauses about a transaction that did not go through. A reversal still counts. */
const FAILED = /\b(?:declined|failed|unsuccessful|could\s+not\s+be\s+processed)\b/i
const REVERSAL = /\brevers(?:ed|al)\b|\brefund/i
/** "Txn failed … amount debited will be reversed": no money is lost. */
const FAILED_PENDING_REVERSAL =
  /\bwill\s+be\s+(?:reversed|refunded|credited\s+back|returned)\b|\bauto[-\s]?revers/i

function isNotPostedClause(clause: string): boolean {
  if (FAILED.test(clause) && !REVERSAL.test(clause)) return true
  return (
    !POSTED_VERB.test(clause) && NOT_YET_POSTED.some((pattern) => pattern.test(clause))
  )
}

/** Any card being paid: "your HDFC Bank Credit Card", "your Card ending". */
const CARD_NOUN = String.raw`(?:your\s+)?(?:[A-Za-z]+\s+){0,4}?(?:credit\s+)?card\b`
/** Only a credit card: the debit leg of a bill payment names it explicitly. */
const CREDIT_CARD_NOUN = String.raw`(?:your\s+)?(?:[A-Za-z]+\s+){0,4}?credit\s+card\b`

/**
 * True when the clause reports a payment towards a credit card: the card is
 * the thing being paid, so it is a transfer, not income or an expense.
 */
function isCardBillPaymentClause(clause: string): boolean {
  if (/\b(?:refund|cashback|reversal|reversed)\b/i.test(clause)) return false
  if (/\b(?:gift|prepaid|forex|wallet|food|meal)\s+card\b/i.test(clause)) return false
  const patterns = [
    // "Payment of Rs. 10,000.00 has been received on your HDFC Bank Credit Card XX5678"
    new RegExp(
      String.raw`\bpayment\b.*?\b(?:received|credited|posted)\s+(?:on|to|in|into|towards|against|for)\s+${CARD_NOUN}`,
      'i',
    ),
    // "We have received payment of Rs 4,500 on your Card ending 4321"
    new RegExp(
      String.raw`\breceived\s+(?:your\s+)?payment\b.*?\b(?:on|to|towards|against|for)\s+${CARD_NOUN}`,
      'i',
    ),
    // The debit leg: "Rs 10,000 paid towards your credit card XX5678 from A/c XX1234",
    // "A/c XX1234 is debited for Rs.10,000.00 towards ICICI Bank Credit Card XX5678 payment"
    new RegExp(
      String.raw`\b(?:paid|payment|received|credited|transferred|debited|deducted|sent)\b.*?\b(?:towards|to|for)\s+${CREDIT_CARD_NOUN}`,
      'i',
    ),
    // "Rs 3,000 debited from A/c XX1234 for Credit Card payment XX5678"
    /\b(?:debited|deducted|paid|transferred|sent)\b.*?\bcredit\s+card\s+(?:bill\s+)?payment\b/i,
  ]
  return patterns.some((pattern) => pattern.test(clause))
}

/** A merchant acknowledging your payment; the bank's own SMS reports the debit. */
const MERCHANT_ACK_PATTERN = /\b(?:we\s+have\s+)?received\s+your\s+payment\b/i

/** Money moved into your own wallet: a transfer, not an expense or income. */
const WALLET_LOAD =
  /\b(?:added|loaded|credited)\s+to\s+(?:your\s+)?[A-Za-z ]{0,20}\bwallet\b/i

const CURRENCY = String.raw`(?:INR|Rs\.?|₹)`
const DEBIT_WORDS = new RegExp(
  String.raw`\b(?:debited|spent|paid|sent|withdrawn|withdrawal|deducted|charged|purchase|transferred|executed|txn\s+of|done\s+at\s+(?:an\s+)?atm)\b` +
    String.raw`|\btxn\s+(?:of\s+)?${CURRENCY}|\b(?:IMPS|NEFT|RTGS|UPI)\s+(?:txn\s+|payment\s+)?of\s+${CURRENCY}` +
    String.raw`|\bDr\.?(?=\s+(?:from|to)\b)`,
  'gi',
)
const CREDIT_WORDS =
  /\b(?:credited|refund(?:ed)?|received|deposited|cashback|reversed|reversal)\b|\bCr\.?(?=\s+(?:to|in)\s+(?:your\s+)?(?:a\/c|acct|account))/gi

function firstIndex(pattern: RegExp, body: string): number {
  pattern.lastIndex = 0
  const match = pattern.exec(body)
  return match ? match.index : -1
}

interface AmountMatch {
  paise: Paise
  index: number
}

const NUMBER = String.raw`(\d[\d,]*(?:\.\d{1,2})?)(?!\.?\d)`
const SCALE = String.raw`(?:\s*(lakhs?|lacs?|crores?)\b)?`
const CURRENCY_AMOUNT = new RegExp(
  String.raw`(?<![A-Za-z])${CURRENCY}\s*${NUMBER}${SCALE}` +
    // "500.00 INR" — but not the end of a date or account number ("14-02-26 INR").
    String.raw`|(?<![\dA-Za-z\-/.:,*])${NUMBER}\s*(?:INR|Rs\b\.?|₹)`,
  'gi',
)
/** Some banks omit the currency: "A/C X1234 debited by 120.0". Used only as a last resort. */
const BARE_AMOUNT =
  /\b(?:debited|credited)\s+(?:by|for|with)\s+(\d[\d,]*(?:\.\d{1,2})?)(?!\.?\d)(?!\s*(?:reward\s+)?(?:points?|pts|items?|units?|miles|nos?\b))/gi
/** Text right before an amount that marks it as a balance or limit, not the transaction. */
const BALANCE_CONTEXT =
  /(?:\bbal(?:ance)?|\bavl|\bavail(?:able)?|\blimit|\blmt|\boutstanding|\bo\/s)[\s.:\-a-z]{0,20}$/i

function toPaise(raw: string, scale?: string): Paise | null {
  const clean = raw.replace(/,/g, '')
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean)
  if (!match?.[1]) return null
  const rupees = Number(match[1])
  const fraction = Number((match[2] ?? '').padEnd(2, '0'))
  const multiplier = !scale ? 1 : /^cr/i.test(scale) ? 10_000_000 : 100_000
  const paise = (rupees * 100 + fraction) * multiplier
  if (!Number.isSafeInteger(paise) || paise <= 0) return null
  return paise
}

function amountCandidates(body: string, pattern: RegExp): AmountMatch[] {
  const candidates: AmountMatch[] = []
  pattern.lastIndex = 0
  for (const match of body.matchAll(pattern)) {
    const raw = match[1] ?? match[3]
    if (!raw) continue
    const before = body.slice(Math.max(0, match.index - 30), match.index)
    if (BALANCE_CONTEXT.test(before)) continue
    const paise = toPaise(raw, match[2])
    if (paise !== null) candidates.push({ paise, index: match.index })
  }
  return candidates
}

function findTransactionAmount(body: string, anchor: number): Paise | null {
  let candidates = amountCandidates(body, CURRENCY_AMOUNT)
  if (candidates.length === 0) candidates = amountCandidates(body, BARE_AMOUNT)
  if (candidates.length === 0) return null
  // The amount nearest to the debit/credit word is the transaction amount.
  candidates.sort((a, b) => Math.abs(a.index - anchor) - Math.abs(b.index - anchor))
  return candidates[0]!.paise
}

const ACCOUNT_DIGITS =
  /\b(?:a\/c|ac|acct|account|card|ending(?:\s+with)?)\s*(?:no\.?)?\s*(?:[*xX]+|\.{2,})?\s*(\d{3,4})\b|[*xX]{2,}(\d{3,4})\b|\.{2,}(\d{3,4})\b/gi

/**
 * The account the money left (expense) or arrived in (income). Loan account
 * numbers are skipped; otherwise the first account mentioned is used.
 */
function findAccountDigits(body: string, kind: 'expense' | 'income'): string | null {
  const found: { digits: string; before: string }[] = []
  for (const match of body.matchAll(ACCOUNT_DIGITS)) {
    const digits = match[1] ?? match[2] ?? match[3]
    if (!digits) continue
    const before = body.slice(Math.max(0, match.index - 25), match.index)
    if (/\bloan\b[^,.]*$/i.test(before)) continue
    found.push({ digits, before })
  }
  if (found.length === 0) return null
  const preferred =
    kind === 'expense'
      ? found.find(({ before }) => /\bfrom\b[^,.]*$/i.test(before))
      : found.find(({ before }) => /\b(?:to|in|into)\b[^,.]*$/i.test(before))
  return (preferred ?? found[0]!).digits
}

/** Account, card or wallet references are never payees. */
const ACCOUNT_WORDS =
  /\b(?:a\/c|acct|account|card|wallet)\b|\bac\s*[*xX.]*\d{3,4}\b|^(?:your|bank|xx|\*)\b/i
/** Words that are not payee names ("subject to clearing", "credited to you"). */
const NON_PAYEE =
  /^(?:clearing|you|self|your|the|beneficiary|bank|merchant|ATM\s+id|report|block|customer\s+care|call|us)$/i

function cleanMerchant(value: string): string | null {
  const trimmed = value
    .trim()
    .replace(/^(?:vpa|upi(?:\s+id)?)\s+/i, '')
    .replace(/^m\/s\.?\s*/i, '')
    .replace(/[\s.,-]+$/, '')
  if (!trimmed || ACCOUNT_WORDS.test(trimmed) || NON_PAYEE.test(trimmed)) return null
  if (/^[\dxX*.\s:/-]+$/.test(trimmed)) return null
  return trimmed.slice(0, 120)
}

const UPI_CODES = /^(?:p2m|p2a|p2p|dr|cr|upi|imps|neft|rev|collect|pay|intent|mandate)$/i
const MERCHANT_STOP =
  /\s+(?:on|avail|avl|bal|ref\w*|upi|via|dated|for|to|from|at|using|by|thru|through|not|is|has|info|txn|-)\b.*$/i

function findUpiPayee(body: string): string | null {
  const start = body.search(/\bUPI\//i)
  if (start < 0) return null
  const segments = body.slice(start + 4).split('/')
  for (const segment of segments) {
    const candidate = segment.replace(MERCHANT_STOP, '').replace(/[.]\s.*$/, '')
    if (!/^[A-Za-z]/.test(candidate.trim()) || UPI_CODES.test(candidate.trim())) continue
    const merchant = cleanMerchant(candidate)
    if (merchant) return merchant
  }
  return null
}

/** Ends a payee name: a keyword, a bracket, or a full stop that is not an abbreviation. */
const PAYEE_END = String.raw`(?=\s+(?:on|avail|avl|bal|ref\w*|upi|via|dated|for|to|from|at|using|by|thru|through|not|is|has|executed|processed)\b|(?<!${ABBREVIATION})[.,;](?:\s|$)|\s*\(|$)`
const GENERAL_PAYEE = new RegExp(
  String.raw`\b(?:at|to|info:?|from|towards)\s+([A-Za-z0-9\s._\-@&'/]+?)${PAYEE_END}`,
  'gi',
)
const AUTOPAY_PAYEE = new RegExp(
  String.raw`\b(?:autopay|auto[-\s]?debit|e-?mandate|standing\s+instruction)\b.*?\bfor\s+([A-Za-z][A-Za-z0-9\s._\-@&']*?)${PAYEE_END}`,
  'i',
)

function findMerchant(body: string): string | null {
  const upi = findUpiPayee(body)
  if (upi) return upi

  // "NEFT Cr-CITI0000001-ACME CORP-..." names the remitter after the IFSC.
  const transfer =
    /\b(?:NEFT|IMPS|RTGS)\s*(?:Cr|Dr)?\s*-\s*[A-Z]{4}0[A-Z0-9]{6}\s*-\s*([^-]+?)\s*-/i.exec(
      body,
    )
  const remitter = transfer?.[1] ? cleanMerchant(transfer[1]) : null
  if (remitter) return remitter

  const autopay = AUTOPAY_PAYEE.exec(body)?.[1]
  const autopayPayee = autopay ? cleanMerchant(autopay) : null
  if (autopayPayee) return autopayPayee

  for (const match of body.matchAll(GENERAL_PAYEE)) {
    const merchant = match[1] ? cleanMerchant(match[1]) : null
    if (merchant) return merchant
  }
  return null
}

const REFERENCE_PATTERNS = [
  /\b(?:ref(?:erence)?(?:\s*no)?|rrn|utr|txn\s*(?:id|ref|no))\b\.?\s*(?:no\.?|number|#)?\s*[:\-#]?\s*([A-Za-z0-9]*\d[A-Za-z0-9]*)/i,
  // ICICI: "UPI:604512345678"
  /\bUPI\s*[:-]\s*(\d{9,})\b/i,
]

function findReference(body: string): string | null {
  for (const pattern of REFERENCE_PATTERNS) {
    const value = pattern.exec(body)?.[1]
    if (value && value.length >= 4) return value
  }
  return null
}

export function parseFinancialSms(sms: RawSmsMessage): ParsedSmsTransaction | null {
  const original = sms.body?.replace(/\s+/g, ' ').trim()
  if (!original) return null

  if (OTP_PATTERN.test(original)) return null
  if (PROMO_PATTERN.test(original) && !POSTED_WORD_PATTERN.test(original)) return null
  if (MERCHANT_ACK_PATTERN.test(original) || WALLET_LOAD.test(original)) return null
  if (FAILED.test(original) && FAILED_PENDING_REVERSAL.test(original)) return null

  const parts = clauses(original)
  if (parts.some(isCardBillPaymentClause)) return null
  // Drop clauses about future, requested or failed payments; the rest may
  // still report money that really moved ("EMI debited. Next EMI due on…").
  const posted = parts.filter((clause) => !isNotPostedClause(clause))
  if (posted.length === 0) return null
  const body = posted.join('. ')

  // Whichever kind of word appears first decides debit or credit.
  const debitAt = firstIndex(DEBIT_WORDS, body)
  const creditAt = firstIndex(CREDIT_WORDS, body)
  if (debitAt < 0 && creditAt < 0) return null
  const kind: 'expense' | 'income' =
    creditAt >= 0 && (debitAt < 0 || creditAt < debitAt) ? 'income' : 'expense'
  const anchor = kind === 'income' ? creditAt : debitAt

  const amountPaise = findTransactionAmount(body, anchor)
  if (amountPaise === null) return null

  return {
    smsId: sms.id,
    fingerprint: smsFingerprint(sms),
    date: formatDate(sms.dateMs),
    amountPaise,
    kind,
    merchant: findMerchant(body) ?? (sms.address || 'Unknown'),
    rawAccountDigits: findAccountDigits(body, kind),
    reference: findReference(original),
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
  // Banks show four digits, or three (ICICI "Acct XX123"): match the ending.
  const byCard = active.filter((account) =>
    account.creditCardDetails?.lastFour?.endsWith(digits),
  )
  if (byCard.length === 1) return byCard[0]!.id
  if (byCard.length > 1) return null
  const standalone = new RegExp(`(?:^|\\D)\\d{0,${4 - digits.length}}${digits}(?:\\D|$)`)
  const byName = active.filter(
    (account) => standalone.test(account.name) || standalone.test(account.institution),
  )
  return byName.length === 1 ? byName[0]!.id : null
}

/** The reference saved in an imported transaction's note ("Ref: 123456"). */
function noteReference(note: string): string | null {
  return /\bRef:\s*([A-Za-z0-9]+)/.exec(note)?.[1] ?? null
}

/** Differing references prove two records are different transactions. */
function referencesConflict(left: string | null, right: string | null): boolean {
  return left !== null && right !== null && left !== right
}

function sameAmountAndDay(
  left: { date: string; amountPaise: number; kind: string },
  right: { date: string; amountPaise: number; kind: string },
): boolean {
  return (
    left.date === right.date &&
    left.amountPaise === right.amountPaise &&
    left.kind === right.kind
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
  // A transaction already tied to an SMS in this scan by fingerprint cannot
  // also explain a different SMS.
  for (const message of ordered) {
    const id = importedFingerprints.get(smsFingerprint(message))
    if (id) consumed.add(id)
  }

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
      // A second SMS about the same transaction, e.g. from the bank and the
      // UPI app. Debit and credit legs of a transfer share a UTR but differ
      // in kind, so they are never repeats of each other.
      const earlier = previews.find((item) => {
        if (item.fingerprint === parsed.fingerprint) return true
        if (!sameAmountAndDay(parsed, item)) return false
        if (referencesConflict(parsed.reference, item.reference)) return false
        if (parsed.reference !== null && parsed.reference === item.reference) return true
        return (
          matchedAccountId === null ||
          item.matchedAccountId === null ||
          matchedAccountId === item.matchedAccountId
        )
      })
      if (earlier) duplicateOfSmsId = earlier.smsId
    }

    // Only an SMS whose account is known can match a recorded transaction.
    if (!matchedTransactionId && !duplicateOfSmsId && matchedAccountId !== null) {
      const existing = existingTransactions.find(
        (transaction) =>
          !consumed.has(transaction.id) &&
          transaction.accountId === matchedAccountId &&
          sameAmountAndDay(parsed, transaction) &&
          !referencesConflict(parsed.reference, noteReference(transaction.note)),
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
