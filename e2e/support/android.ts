import type { Page } from '@playwright/test'

/**
 * Runs the web build as if it were inside the Android app: Capacitor reports
 * the "android" platform and every native plugin call is answered by an
 * in-page fake instead of the Java bridge. Tests read and change the fake's
 * state through `window.__android`.
 */

export interface FakeSms {
  id: string
  address: string
  body: string
  /** Local time in India, e.g. '2026-02-14T09:30:00'. */
  at: string
}

export interface AndroidOptions {
  sms?: FakeSms[]
  smsPermission?: 'granted' | 'denied'
}

export interface NativeCall {
  plugin: string
  method: string
  options: unknown
}

export interface ScheduledNotification {
  id: number
  title: string
  at: string
  extra: { key?: string; route?: string; stage?: string }
}

/** The device returns at most this many messages per scan (FinTrackSmsPlugin.MAX_MESSAGES). */
export const DEVICE_SMS_LIMIT = 500

export async function emulateAndroid(page: Page, options: AndroidOptions = {}) {
  const inbox = (options.sms ?? []).map(({ at, ...message }) => ({
    ...message,
    dateMs: new Date(`${at}+05:30`).getTime(),
  }))
  await page.addInitScript(
    ({ inbox, permission, limit }) => {
      type Options = Record<string, unknown> | undefined
      const state = {
        calls: [] as { plugin: string; method: string; options: unknown }[],
        /** Plugin methods the fake does not know; a test fails if any are called. */
        unhandled: [] as string[],
        inbox,
        smsPermission: permission,
        notifications: [] as {
          id: number
          title: string
          at: string
          extra: Record<string, unknown>
        }[],
      }
      const methods: Record<string, string[]> = {
        FinTrackSms: ['checkPermissions', 'requestPermissions', 'listMessages'],
        LocalNotifications: [
          'schedule',
          'getPending',
          'cancel',
          'checkPermissions',
          'requestPermissions',
          'areEnabled',
          'createChannel',
          'deleteChannel',
          'listChannels',
          'getDeliveredNotifications',
          'removeAllDeliveredNotifications',
          'registerActionTypes',
          'checkExactNotificationSetting',
          'changeExactNotificationSetting',
        ],
        App: ['getInfo', 'getState', 'getLaunchUrl', 'exitApp', 'minimizeApp'],
        FinTrackSystemBackup: ['writeSnapshot', 'readSnapshot', 'deleteSnapshot'],
        Filesystem: ['writeFile', 'readFile', 'deleteFile', 'getUri', 'stat', 'mkdir'],
        Share: ['share', 'canShare'],
      }
      const listenerMethods = ['addListener', 'removeListener', 'removeAllListeners']
      // Capacitor looks up `methods.find((m) => prop === m.name)`. Answering every
      // lookup routes every call, known or not, to the fake below, so a method the
      // fake does not handle is reported instead of silently using a web fallback.
      const headers = Object.keys(methods).map((name) => ({
        name,
        methods: {
          find: (matches: (method: { name: string }) => boolean) =>
            matches({ name: 'addListener' })
              ? { name: 'addListener', rtype: 'callback' }
              : { name: 'method', rtype: 'promise' },
        },
      }))
      const isKnown = (plugin: string, method: string) =>
        listenerMethods.includes(method) || Boolean(methods[plugin]?.includes(method))

      const sms = (method: string, input: Options) => {
        if (method === 'checkPermissions') return { sms: state.smsPermission }
        if (method === 'requestPermissions') return { sms: state.smsPermission }
        if (state.smsPermission !== 'granted') {
          throw new Error('Permission to read SMS was not granted')
        }
        const since = Number(input?.sinceMs)
        const until = input?.untilMs === undefined ? Date.now() : Number(input.untilMs)
        if (!Number.isFinite(since)) throw new Error('sinceMs is required')
        if (until < since) throw new Error('untilMs must not be earlier than sinceMs')
        // Mirrors FinTrackSmsPlugin: newest first, at most `limit` rows.
        const matching = state.inbox
          .filter((message) => message.dateMs >= since && message.dateMs <= until)
          .sort((left, right) => right.dateMs - left.dateMs)
        return { messages: matching.slice(0, limit), truncated: matching.length > limit }
      }

      const notifications = (method: string, input: Options) => {
        if (method === 'checkPermissions' || method === 'requestPermissions') {
          return { display: 'granted' }
        }
        if (method === 'getPending') {
          return {
            // Notifications that have fired are no longer pending.
            notifications: state.notifications
              .filter((item) => new Date(item.at).getTime() > Date.now())
              .map((item) => ({
                id: item.id,
                title: item.title,
                extra: item.extra,
                schedule: { at: item.at },
              })),
          }
        }
        if (method === 'schedule') {
          const list = (input?.notifications ?? []) as {
            id: number
            title: string
            schedule: { at: string }
            extra: Record<string, unknown>
          }[]
          for (const item of list) {
            state.notifications = state.notifications.filter(
              (other) => other.id !== item.id,
            )
            state.notifications.push({
              id: item.id,
              title: item.title,
              at: new Date(item.schedule.at).toISOString(),
              extra: item.extra,
            })
          }
          return { notifications: list.map((item) => ({ id: String(item.id) })) }
        }
        if (method === 'cancel') {
          const ids = new Set(
            ((input?.notifications ?? []) as { id: number }[]).map((item) => item.id),
          )
          state.notifications = state.notifications.filter((item) => !ids.has(item.id))
        }
        return {}
      }

      const answer = (plugin: string, method: string, input: Options): unknown => {
        if (method === 'removeListener') {
          const index = listeners.findIndex(
            (item) => item.id === String(input?.callbackId),
          )
          if (index >= 0) listeners.splice(index, 1)
          return {}
        }
        if (plugin === 'FinTrackSms') return sms(method, input)
        if (plugin === 'LocalNotifications') return notifications(method, input)
        if (plugin === 'FinTrackSystemBackup' && method === 'readSnapshot') {
          return { data: null }
        }
        if (plugin === 'FinTrackSystemBackup' && method === 'writeSnapshot') {
          return { size: String(input?.data ?? '').length }
        }
        if (plugin === 'App' && method === 'getState') return { isActive: true }
        return {}
      }

      let callbackId = 0
      const listeners: {
        id: string
        plugin: string
        eventName: string
        callback: (data: unknown) => void
      }[] = []
      // Android's LocalNotifications keeps a tap until a listener exists
      // (notifyListeners(..., retainUntilConsumed = true)), e.g. while locked.
      const retainedEvents = ['LocalNotifications:localNotificationActionPerformed']
      const retained: { plugin: string; eventName: string; data: unknown }[] = []
      // Lets a test deliver a native event, such as a notification tap.
      ;(window as unknown as Record<string, unknown>).__androidEmit = (
        plugin: string,
        eventName: string,
        data: unknown,
      ) => {
        const targets = listeners.filter(
          (item) => item.plugin === plugin && item.eventName === eventName,
        )
        const payload = JSON.parse(JSON.stringify(data)) as unknown
        if (targets.length === 0 && retainedEvents.includes(`${plugin}:${eventName}`)) {
          retained.push({ plugin, eventName, data: payload })
        }
        for (const item of targets) item.callback(payload)
        return targets.length
      }
      const win = window as unknown as Record<string, unknown>
      win.androidBridge = { postMessage: () => undefined }
      win.__android = state
      win.Capacitor = {
        PluginHeaders: headers,
        nativePromise: async (plugin: string, method: string, raw: Options) => {
          // The real bridge sends options as JSON: Dates become strings.
          const input =
            raw === undefined ? undefined : (JSON.parse(JSON.stringify(raw)) as Options)
          state.calls.push({ plugin, method, options: input ?? null })
          if (!isKnown(plugin, method)) {
            state.unhandled.push(`${plugin}.${method}`)
            throw new Error(`${plugin}.${method} is not emulated`)
          }
          return answer(plugin, method, input)
        },
        nativeCallback: (
          plugin: string,
          method: string,
          input: Options,
          callback?: (data: unknown) => void,
        ) => {
          state.calls.push({ plugin, method, options: input ?? null })
          callbackId += 1
          if (method === 'addListener' && callback) {
            const eventName = String(input?.eventName)
            listeners.push({ id: String(callbackId), plugin, eventName, callback })
            for (let index = retained.length - 1; index >= 0; index -= 1) {
              const event = retained[index]!
              if (event.plugin === plugin && event.eventName === eventName) {
                retained.splice(index, 1)
                setTimeout(() => callback(event.data), 0)
              }
            }
          }
          return String(callbackId)
        },
      }
    },
    { inbox, permission: options.smsPermission ?? 'granted', limit: DEVICE_SMS_LIMIT },
  )
}

export async function nativeCalls(page: Page, plugin: string): Promise<NativeCall[]> {
  return page.evaluate(
    (name) =>
      (
        window as unknown as { __android: { calls: NativeCall[] } }
      ).__android.calls.filter((call) => call.plugin === name),
    plugin,
  )
}

export async function scheduledNotifications(
  page: Page,
): Promise<ScheduledNotification[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __android: { notifications: ScheduledNotification[] } })
        .__android.notifications,
  )
}

export async function setSmsPermission(page: Page, permission: 'granted' | 'denied') {
  await page.evaluate((value) => {
    ;(
      window as unknown as { __android: { smsPermission: string } }
    ).__android.smsPermission = value
  }, permission)
}

/** Delivers a native plugin event; returns how many app listeners received it. */
export async function emitNativeEvent(
  page: Page,
  plugin: string,
  eventName: string,
  data: unknown,
): Promise<number> {
  return page.evaluate(
    ({ plugin, eventName, data }) =>
      (
        window as unknown as {
          __androidEmit: (plugin: string, eventName: string, data: unknown) => number
        }
      ).__androidEmit(plugin, eventName, data),
    { plugin, eventName, data },
  )
}

/** Plugin methods the app called that the fake does not emulate. */
export async function unhandledNativeCalls(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __android?: { unhandled: string[] } }).__android
        ?.unhandled ?? [],
  )
}
