import { useState } from 'react'

import { useFinance } from '../../app/FinanceContext'
import { createImportBatch } from '../../domain/csv'
import { addIsoDays, isIsoDate, todayIso } from '../../domain/dates'
import { entityTimestamps, newId, nowIso } from '../../domain/id'
import { formatMoney } from '../../domain/money'
import { previewSmsTransactions, type SmsCandidatePreview } from '../../domain/sms'
import type { ImportBatch, Transaction } from '../../domain/types'
import { fetchInboxSms, requestSmsPermission } from '../../platform/sms'
import { Dialog } from '../../ui/Dialog'
import { Icon } from '../../ui/Icon'
import { ScrollableTable } from '../../ui/ScrollableTable'
import { useToast } from '../../ui/Toast'

interface CandidateRow extends SmsCandidatePreview {
  selected: boolean
  selectedAccountId: string
  selectedCategoryId: string
}

type ScanPreset = '1d' | '3d' | '7d' | 'custom'

const DAY_MS = 24 * 60 * 60 * 1000

function scanRange(
  preset: ScanPreset,
  customFrom: string,
  customTo: string,
): { sinceMs: number; untilMs?: number } | string {
  if (preset === '1d') return { sinceMs: Date.now() - DAY_MS }
  if (preset === '3d') return { sinceMs: Date.now() - 3 * DAY_MS }
  if (preset === '7d') return { sinceMs: Date.now() - 7 * DAY_MS }
  if (!isIsoDate(customFrom) || !isIsoDate(customTo))
    return 'Choose valid start and end dates.'
  if (customTo < customFrom) return 'End date must be on or after the start date.'
  return {
    sinceMs: new Date(`${customFrom}T00:00:00`).getTime(),
    untilMs: new Date(`${customTo}T23:59:59.999`).getTime(),
  }
}

export function SmsImportDialog({ onClose }: { onClose: () => void }) {
  const { data, commitImport } = useFinance()
  const { notify } = useToast()

  const [preset, setPreset] = useState<ScanPreset | null>(null)
  const [customFrom, setCustomFrom] = useState(() => addIsoDays(todayIso(), -1))
  const [customTo, setCustomTo] = useState(() => todayIso())

  const [loading, setLoading] = useState(false)
  const [scanned, setScanned] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [permissionDenied, setPermissionDenied] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [candidates, setCandidates] = useState<CandidateRow[]>([])

  const activeAccounts = data.accounts.filter((a) => !a.archived)
  const customRange =
    preset === 'custom' ? scanRange('custom', customFrom, customTo) : null
  const rangeError = typeof customRange === 'string' ? customRange : ''

  // Runs only from a user action, so the permission prompt and the scan never
  // restart while the user is reviewing candidates.
  const scan = async (nextPreset: ScanPreset) => {
    setPreset(nextPreset)
    const range = scanRange(nextPreset, customFrom, customTo)
    if (typeof range === 'string') return

    setLoading(true)
    setPermissionDenied(false)
    setScanned(false)
    setCandidates([])
    try {
      const granted = await requestSmsPermission()
      if (!granted) {
        setPermissionDenied(true)
        return
      }
      const result = await fetchInboxSms(range)
      const previews = previewSmsTransactions({
        messages: result.messages,
        accounts: data.accounts,
        categories: data.categories,
        existingTransactions: data.transactions,
      })
      setTruncated(result.truncated)
      setCandidates(
        previews.map((item) => ({
          ...item,
          selected: !item.duplicate && item.matchedAccountId !== null,
          selectedAccountId: item.matchedAccountId ?? '',
          selectedCategoryId: item.suggestedCategoryId ?? '',
        })),
      )
      setScanned(true)
    } catch {
      notify('Failed to read SMS messages from device inbox', 'error')
    } finally {
      setLoading(false)
    }
  }

  const importable = (c: CandidateRow) => c.selected && c.selectedAccountId !== ''
  const selectedCount = candidates.filter(importable).length
  const duplicateCount = candidates.filter((c) => c.duplicate).length
  const unassignedCount = candidates.filter((c) => c.selectedAccountId === '').length

  const updateCandidate = (index: number, patch: Partial<CandidateRow>) => {
    setCandidates((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  }

  const handleToggleAll = () => {
    const assignable = candidates.filter((c) => c.selectedAccountId !== '')
    const allSelected = assignable.length > 0 && assignable.every((c) => c.selected)
    setCandidates((prev) =>
      prev.map((c) => ({ ...c, selected: c.selectedAccountId !== '' && !allSelected })),
    )
  }

  const handleCommit = async () => {
    const selected = candidates.filter(importable)
    if (selected.length === 0) return

    setSubmitting(true)
    const batchId = newId()
    const now = nowIso()

    const transactions: Transaction[] = selected.map((c) => ({
      id: newId(),
      accountId: c.selectedAccountId,
      destinationAccountId: null,
      categoryId: c.selectedCategoryId || null,
      kind: c.kind,
      amountPaise: c.amountPaise,
      date: c.date,
      description: c.merchant || (c.kind === 'income' ? 'Income' : 'Expense'),
      note: c.reference ? `Ref: ${c.reference}` : '',
      tags: ['sms-import'],
      cleared: true,
      splits: [],
      recurringRuleId: null,
      importBatchId: batchId,
      smsFingerprint: c.fingerprint,
      ...entityTimestamps(),
    }))

    const batch: ImportBatch = {
      ...createImportBatch('SMS inbox import', transactions, duplicateCount, now),
      id: batchId,
    }

    try {
      await commitImport(transactions, batch)
      notify(
        `Imported ${transactions.length} transaction${transactions.length === 1 ? '' : 's'} from SMS`,
        'success',
      )
      onClose()
    } catch {
      notify('Could not commit imported SMS transactions', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const presets: { id: Exclude<ScanPreset, 'custom'>; label: string }[] = [
    { id: '1d', label: 'Last 24 hours' },
    { id: '3d', label: 'Last 3 days' },
    { id: '7d', label: 'Last 7 days' },
  ]

  return (
    <Dialog
      open
      title="Scan SMS transactions"
      description="Review debits and credits parsed from your SMS inbox before importing them."
      onClose={onClose}
    >
      <div className="stack form-stack">
        <div className="field">
          <span>Scan timeframe</span>
          <div className="cluster">
            {presets.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`button ${preset === item.id ? 'button-primary' : 'button-secondary'}`}
                disabled={loading || submitting}
                onClick={() => void scan(item.id)}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              className={`button ${preset === 'custom' ? 'button-primary' : 'button-secondary'}`}
              disabled={loading || submitting}
              onClick={() => {
                setPreset('custom')
                setScanned(false)
                setCandidates([])
              }}
            >
              Custom
            </button>
          </div>
        </div>

        {preset === 'custom' ? (
          <div className="stack">
            <div className="form-grid">
              <label className="field">
                <span>From date</span>
                <input
                  type="date"
                  className="input"
                  value={customFrom}
                  max={todayIso()}
                  onChange={(e) => setCustomFrom(e.target.value)}
                />
              </label>
              <label className="field">
                <span>To date</span>
                <input
                  type="date"
                  className="input"
                  value={customTo}
                  max={todayIso()}
                  onChange={(e) => setCustomTo(e.target.value)}
                />
              </label>
            </div>
            {rangeError ? (
              <p className="field-error" role="alert">
                {rangeError}
              </p>
            ) : null}
            <div className="cluster">
              <button
                type="button"
                className="button button-secondary"
                disabled={loading || submitting || rangeError !== ''}
                onClick={() => void scan('custom')}
              >
                Scan these dates
              </button>
            </div>
          </div>
        ) : null}

        {scanned && !loading && truncated ? (
          <div className="notice notice-warning" role="status">
            <p>
              This timeframe holds more messages than can be read at once, so only the
              newest were scanned. Choose a shorter range to include older messages.
            </p>
          </div>
        ) : null}

        {loading ? (
          <p className="muted" role="status">
            Scanning SMS inbox...
          </p>
        ) : permissionDenied ? (
          <div className="notice notice-danger" role="alert">
            <p>
              Permission to read SMS was denied. Please grant the SMS permission in
              Android settings to scan transactions.
            </p>
          </div>
        ) : !scanned ? (
          preset === 'custom' ? null : (
            <p className="muted">Choose a timeframe to scan your SMS inbox.</p>
          )
        ) : candidates.length === 0 ? (
          <div className="card card-body">
            <p className="muted">
              No financial debit or credit SMS found in this timeframe.
            </p>
          </div>
        ) : (
          <div className="stack">
            {unassignedCount > 0 ? (
              <div className="notice notice-info" role="status">
                <p>
                  {unassignedCount} message{unassignedCount === 1 ? '' : 's'} did not
                  match a single account. Choose an account to import{' '}
                  {unassignedCount === 1 ? 'it' : 'them'}.
                </p>
              </div>
            ) : null}
            <div
              className="cluster"
              style={{ justifyContent: 'space-between', alignItems: 'center' }}
            >
              <p className="muted">
                Found {candidates.length} message{candidates.length === 1 ? '' : 's'} (
                {duplicateCount} potential duplicate{duplicateCount === 1 ? '' : 's'})
              </p>
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={handleToggleAll}
              >
                {candidates.some((c) => c.selectedAccountId !== '') &&
                candidates
                  .filter((c) => c.selectedAccountId !== '')
                  .every((c) => c.selected)
                  ? 'Deselect all'
                  : 'Select all'}
              </button>
            </div>

            <ScrollableTable label="Parsed SMS messages">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>Use</th>
                    <th>Date</th>
                    <th>Payee / Details</th>
                    <th>Amount</th>
                    <th>Account</th>
                    <th>Category</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((candidate, idx) => (
                    <tr
                      key={`${candidate.smsId}:${candidate.fingerprint}`}
                      className={candidate.duplicate ? 'row-duplicate' : ''}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={
                            candidate.selected && candidate.selectedAccountId !== ''
                          }
                          disabled={candidate.selectedAccountId === ''}
                          onChange={(e) =>
                            updateCandidate(idx, { selected: e.target.checked })
                          }
                          aria-label={`Select ${candidate.merchant}`}
                        />
                      </td>
                      <td>
                        <time dateTime={candidate.date}>{candidate.date}</time>
                      </td>
                      <td>
                        <strong>{candidate.merchant}</strong>
                        {candidate.duplicate ? (
                          <span
                            className="badge badge-warning"
                            style={{ marginLeft: 6 }}
                            title={
                              candidate.matchedTransactionId
                                ? 'Matches a transaction already recorded'
                                : 'Another SMS in this scan reports the same transaction'
                            }
                          >
                            {candidate.matchedTransactionId
                              ? 'Already recorded'
                              : 'Repeat SMS'}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <span
                          className={`tabular ${candidate.kind === 'income' ? 'text-positive' : 'text-danger'}`}
                        >
                          {candidate.kind === 'income' ? '+' : '−'}
                          {formatMoney(candidate.amountPaise)}
                        </span>
                      </td>
                      <td>
                        <select
                          className="select select-compact"
                          value={candidate.selectedAccountId}
                          aria-label={`Account for ${candidate.merchant}`}
                          onChange={(e) => {
                            const accountId = e.target.value
                            updateCandidate(idx, {
                              selectedAccountId: accountId,
                              selected: accountId !== '' && !candidate.duplicate,
                            })
                          }}
                        >
                          <option value="">
                            {candidate.rawAccountDigits
                              ? `Choose account (…${candidate.rawAccountDigits})`
                              : 'Choose account'}
                          </option>
                          {activeAccounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          className="select select-compact"
                          value={candidate.selectedCategoryId}
                          aria-label={`Category for ${candidate.merchant}`}
                          onChange={(e) =>
                            updateCandidate(idx, { selectedCategoryId: e.target.value })
                          }
                        >
                          <option value="">(Uncategorized)</option>
                          {data.categories
                            .filter((c) => !c.archived && c.kind === candidate.kind)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollableTable>
          </div>
        )}

        <footer
          className="cluster modal-actions"
          style={{ justifyContent: 'flex-end', marginTop: 16 }}
        >
          <button
            type="button"
            className="button button-secondary"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={selectedCount === 0 || submitting || loading}
            onClick={() => void handleCommit()}
          >
            <Icon name="plus" size={17} />
            {submitting
              ? 'Importing...'
              : `Import ${selectedCount} transaction${selectedCount === 1 ? '' : 's'}`}
          </button>
        </footer>
      </div>
    </Dialog>
  )
}
