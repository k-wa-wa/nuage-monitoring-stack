export interface PushPayloadData {
	title?: string
	body?: string
	url?: string
	target_url?: string
	direct_open?: boolean
	tag?: string
	silent?: boolean
}

export interface BuiltPushNotification {
	title: string
	options: NotificationOptions & { renotify?: boolean }
}

/** Web Push ペイロード JSON から Service Worker の showNotification 引数を組み立てる。 */
export function buildNotificationFromPushData(data: PushPayloadData): BuiltPushNotification {
	const title = data.title || 'Nuage Notify'
	const options: NotificationOptions & { renotify?: boolean } = {
		body: data.body || '',
		icon: '/icons/icon-192.png',
		badge: '/icons/icon-192.png',
		data: {
			url: data.url || '/',
			target_url: data.target_url || '',
			direct_open: Boolean(data.direct_open)
		},
		tag: data.tag || 'monitoring-alert',
		renotify: true
	}
	if (data.silent === true) {
		options.silent = true
	}
	return { title, options }
}
