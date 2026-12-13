import { Capacitor, registerPlugin } from '@capacitor/core'

import type { RawSmsMessage } from '../domain/sms'
export type { RawSmsMessage }

interface FinTrackSmsPlugin {
  checkPermissions(): Promise<{ sms: string }>
  requestPermissions(): Promise<{ sms: string }>
  listMessages(options: {
    sinceMs: number
    untilMs?: number
  }): Promise<{ messages: RawSmsMessage[]; truncated?: boolean }>
}

const nativeSms = registerPlugin<FinTrackSmsPlugin>('FinTrackSms')

export interface SmsCapability {
  available: boolean
  platform: 'android' | 'web'
}

export interface InboxSmsResult {
  messages: RawSmsMessage[]
  /** True when the range held more messages than the device returns; the oldest were left out. */
  truncated: boolean
}

export function getSmsCapability(): SmsCapability {
  const isAndroid = Capacitor.getPlatform() === 'android'
  return {
    available: isAndroid,
    platform: isAndroid ? 'android' : 'web',
  }
}

export async function requestSmsPermission(): Promise<boolean> {
  if (!getSmsCapability().available) return false
  const status = await nativeSms.requestPermissions()
  return status.sms === 'granted'
}

export async function fetchInboxSms(options: {
  sinceMs: number
  untilMs?: number
}): Promise<InboxSmsResult> {
  if (!getSmsCapability().available) return { messages: [], truncated: false }
  if (!Number.isFinite(options.sinceMs)) throw new Error('Invalid scan start time')
  if (options.untilMs !== undefined && !Number.isFinite(options.untilMs)) {
    throw new Error('Invalid scan end time')
  }
  const result = await nativeSms.listMessages(options)
  return { messages: result.messages ?? [], truncated: result.truncated === true }
}
