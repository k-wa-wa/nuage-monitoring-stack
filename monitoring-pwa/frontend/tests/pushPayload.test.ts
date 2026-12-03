import { describe, expect, test } from 'bun:test'
import { buildNotificationFromPushData } from '../src/utils/pushPayload'

describe('buildNotificationFromPushData', () => {
	test('通常通知では silent を付けない', () => {
		const built = buildNotificationFromPushData({
			title: '[firing] DiskFull',
			body: 'Disk 95%',
			url: '/channels/C01ALERTMGR/threads/1.1',
			tag: 'alert-1.1'
		})
		expect(built.title).toBe('[firing] DiskFull')
		expect(built.options.body).toBe('Disk 95%')
		expect(built.options.tag).toBe('alert-1.1')
		expect(built.options.renotify).toBe(true)
		expect('silent' in built.options).toBe(false)
	})

	test('silent: true が指定された場合は showNotification オプションに silent: true を渡す', () => {
		const built = buildNotificationFromPushData({
			title: '[Keel] monitoring-pwa 更新通知',
			body: 'updated to v1.2.3',
			url: '/channels/C03KEEL/threads/2.1',
			silent: true
		})
		expect(built.title).toBe('[Keel] monitoring-pwa 更新通知')
		expect(built.options.silent).toBe(true)
	})

	test('silent: false の場合も silent: true を付けない', () => {
		const built = buildNotificationFromPushData({
			title: 'テスト通知',
			body: 'ok',
			silent: false
		})
		expect(built.options.silent).toBeUndefined()
	})
})
