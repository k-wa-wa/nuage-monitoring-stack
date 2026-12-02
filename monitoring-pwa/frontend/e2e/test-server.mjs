import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.resolve(__dirname, '../dist')
const port = Number(process.env.E2E_PORT || 4175)

const mimeTypes = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.svg': 'image/svg+xml',
	'.woff2': 'font/woff2',
	'.webmanifest': 'application/manifest+json'
}

function makeMessages(startIdx, endIdx, channelId = 'C01GENERAL') {
	const list = []
	for (let i = startIdx; i <= endIdx; i++) {
		const tsNum = 1700000000 + i
		const ts = `${tsNum}.000100`
		let text = `メッセージ #${String(i).padStart(3, '0')}: クラスタ監視ログのテスト本文である。`
		if (i === 78) {
			text = 'スクリーンショット確認:\n\n![グラフ画像](https://mock-assets.local/graph.png)'
		} else if (i === 79) {
			text = '```sh\nkubectl get pods -n monitoring\n```'
		}
		list.push({
			channel_id: channelId,
			ts,
			user_id: i % 3 === 0 ? 'U01TEST' : undefined,
			bot_id: i % 3 === 0 ? undefined : 'B01BOT',
			username: i % 3 === 0 ? 'Admin' : 'nuage-bot',
			text,
			level: i === 80 ? 'error' : 'info',
			reply_count: i === 80 ? 25 : 0,
			created_at: new Date(tsNum * 1000).toISOString(),
			updated_at: new Date(tsNum * 1000).toISOString()
		})
	}
	return list
}

const allGeneralMessages = makeMessages(1, 80, 'C01GENERAL')
const dmMessages = makeMessages(1, 12, 'D01TEST-U01BOT')

function makeThreadReplies(parentTs, channelId = 'C01GENERAL') {
	const replies = []
	for (let i = 1; i <= 25; i++) {
		const tsNum = 1700001000 + i
		replies.push({
			channel_id: channelId,
			ts: `${tsNum}.000100`,
			thread_ts: parentTs,
			bot_id: 'B01BOT',
			username: 'nuage-bot',
			text: `スレッド返信 #${String(i).padStart(2, '0')}: 詳細な確認結果`,
			created_at: new Date(tsNum * 1000).toISOString(),
			updated_at: new Date(tsNum * 1000).toISOString()
		})
	}
	return replies
}

const alertDetails = JSON.stringify({
	status: 'firing',
	labels: { alertname: 'KubeJobFailed', namespace: 'monitoring', job_name: 'backup-1', severity: 'warning' },
	annotations: { summary: 'Job failed to complete.', description: 'Job monitoring/backup-1 failed to complete.' },
	generatorURL: 'http://vmalert/graph?g0.expr=up'
})

const alertMessages = [
	{
		channel_id: 'C01ALERTS',
		ts: '1700002000.000100',
		bot_id: 'B01ALERT',
		username: 'Alertmanager',
		text: '🔥 **[firing] KubeJobFailed**\nJob failed to complete.',
		level: 'warning',
		source_kind: 'alert',
		alert_status: 'firing',
		details: alertDetails,
		fired_at: new Date(1700002000 * 1000).toISOString(),
		created_at: new Date(1700002000 * 1000).toISOString(),
		updated_at: new Date(1700002000 * 1000).toISOString()
	},
	{
		channel_id: 'C01ALERTS',
		ts: '1700002100.000100',
		bot_id: 'B01ALERT',
		username: 'Alertmanager',
		text: '✅ **[resolved] NodeHighCPU**\nCPU usage is back to normal.',
		level: 'success',
		source_kind: 'alert',
		alert_status: 'resolved',
		fired_at: new Date(1700002100 * 1000).toISOString(),
		resolved_at: new Date(1700002400 * 1000).toISOString(),
		created_at: new Date(1700002100 * 1000).toISOString(),
		updated_at: new Date(1700002400 * 1000).toISOString()
	}
]

// 通知タブ (/api/notifications) に出す通知 (#argocd)
const argoNotice = {
	channel_id: 'C01ARGO',
	ts: '1700002500.000100',
	bot_id: 'B00SYSTEM',
	username: 'Argo CD',
	text: '**Argo CD: monitoring-pwa を同期した**\nSync succeeded (revision abc1234).',
	level: 'success',
	source_kind: 'notification',
	created_at: new Date(1700002500 * 1000).toISOString(),
	updated_at: new Date(1700002500 * 1000).toISOString()
}

const sseClients = new Set()
const channelNotificationModes = new Map()

function sendJson(res, status, data, headers = {}) {
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
	res.end(JSON.stringify(data))
}

function readBody(req) {
	return new Promise((resolve) => {
		let raw = ''
		req.on('data', (chunk) => {
			raw += chunk
		})
		req.on('end', () => resolve(raw))
	})
}

function isAuthed(req) {
	const cookie = req.headers.cookie || ''
	return cookie.includes('e2e_auth=1')
}

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
	const pathname = url.pathname

	if (pathname === '/__test/sse' && req.method === 'POST') {
		const raw = await readBody(req)
		const parsed = JSON.parse(raw || '{}')
		const eventName = parsed.event || 'message_created'
		const payload = JSON.stringify(parsed.data || {})
		for (const client of sseClients) {
			client.write(`event: ${eventName}\ndata: ${payload}\n\n`)
		}
		sendJson(res, 200, { sent: sseClients.size })
		return
	}

	if (pathname === '/__test/reset-notifications' && req.method === 'POST') {
		channelNotificationModes.clear()
		sendJson(res, 200, { ok: true })
		return
	}

	if (pathname === '/api/auth/login' && req.method === 'POST') {
		const raw = await readBody(req)
		const parsed = JSON.parse(raw || '{}')
		if (!parsed.passphrase || parsed.passphrase === 'wrong') {
			sendJson(res, 401, { error: 'invalid passphrase' })
			return
		}
		sendJson(
			res,
			200,
			{ ok: true },
			{ 'Set-Cookie': 'e2e_auth=1; Path=/; SameSite=Lax' }
		)
		return
	}

	if (pathname === '/api/auth/logout' && req.method === 'POST') {
		sendJson(
			res,
			200,
			{ ok: true },
			{ 'Set-Cookie': 'e2e_auth=; Path=/; Max-Age=0' }
		)
		return
	}

	if (pathname.startsWith('/api/')) {
		if (!isAuthed(req)) {
			sendJson(res, 401, { error: 'unauthorized' })
			return
		}

		if (pathname === '/api/bootstrap') {
			const withNotifMode = (ch) => {
				const mode = channelNotificationModes.get(ch.id)
				return mode && mode !== 'normal' ? { ...ch, notification_mode: mode } : ch
			}
			sendJson(res, 200, {
				user: { id: 'U01TEST', name: 'admin', display_name: 'Admin' },
				bots: [
					{ id: 'B01BOT', user_id: 'U01BOT', name: 'nuage-bot', display_name: 'nuage-bot', online: true },
					{ id: 'B02ECHOBOT', user_id: 'U02ECHOBOT', name: 'echo-bot', display_name: 'Echo Bot', online: false }
				],
				channels: [
					{
						id: 'C01ALERTS',
						name: 'alertmanager',
						is_channel: true,
						is_im: false,
						topic: 'Alertmanager アラート',
						created_at: '2026-11-01T00:00:00Z',
						unread_count: 0
					},
					{
						id: 'C02ARGOCD',
						name: 'argocd',
						is_channel: true,
						is_im: false,
						topic: 'Argo CD 同期通知',
						created_at: '2026-11-01T00:00:00Z',
						unread_count: 0
					},
					{
						id: 'C03KEEL',
						name: 'keel',
						is_channel: true,
						is_im: false,
						topic: 'Keel 更新通知',
						created_at: '2026-11-01T00:00:00Z',
						unread_count: 0
					},
					{
						id: 'C01GENERAL',
						name: 'general',
						is_channel: true,
						is_im: false,
						topic: 'クラスタ全体通知',
						created_at: '2026-11-01T00:00:00Z',
						unread_count: 2
					},
					{
						id: 'D01TEST-U01BOT',
						name: 'dm-admin-nuage-bot',
						is_channel: false,
						is_im: true,
						dm_user_id: 'U01TEST',
						dm_bot_user_id: 'U01BOT',
						created_at: '2026-11-01T00:00:00Z',
						unread_count: 0
					},
					{
						id: 'D01TEST-U02ECHOBOT',
						name: 'dm-admin-echo-bot',
						is_channel: false,
						is_im: true,
						dm_user_id: 'U01TEST',
						dm_bot_user_id: 'U02ECHOBOT',
						created_at: '2026-11-01T00:00:00Z',
						unread_count: 0
					}
				].map(withNotifMode)
			})
			return
		}

		if (pathname === '/api/events') {
			res.writeHead(200, {
				'Content-Type': 'text/event-stream',
				'Cache-Control': 'no-cache',
				Connection: 'keep-alive'
			})
			res.write(': connected\n\n')
			sseClients.add(res)
			req.on('close', () => {
				sseClients.delete(res)
			})
			return
		}

		const msgMatch = pathname.match(/^\/api\/channels\/([^/]+)\/messages$/)
		if (msgMatch) {
			const channelId = decodeURIComponent(msgMatch[1])
			if (req.method === 'POST') {
				const raw = await readBody(req)
				const parsed = JSON.parse(raw || '{}')
				const nowTs = `${Math.floor(Date.now() / 1000)}.000500`
				const created = {
					channel_id: channelId,
					ts: nowTs,
					thread_ts: parsed.thread_ts || undefined,
					user_id: 'U01TEST',
					username: 'Admin',
					text: parsed.text || '',
					created_at: new Date().toISOString(),
					updated_at: new Date().toISOString()
				}
				sendJson(res, 200, { message: created, bot_online: true, delivered_to_bot: true })
				return
			}

			const before = url.searchParams.get('before')
			if (channelId === 'C01ALERTS') {
				sendJson(res, 200, { messages: before ? [] : alertMessages, has_more: false })
				return
			}
			if (channelId === 'C02ARGOCD') {
				sendJson(res, 200, { messages: before ? [] : [argoNotice], has_more: false })
				return
			}
			if (channelId === 'C03KEEL') {
				sendJson(res, 200, { messages: [], has_more: false })
				return
			}
			if (channelId === 'D01TEST-U01BOT') {
				sendJson(res, 200, { messages: before ? [] : dmMessages, has_more: false })
				return
			}
			if (channelId === 'D01TEST-U02ECHOBOT') {
				sendJson(res, 200, { messages: [], has_more: false })
				return
			}
			if (before) {
				const older = allGeneralMessages.filter((m) => m.ts < before).slice(-30)
				sendJson(res, 200, { messages: older, has_more: false })
				return
			}
			sendJson(res, 200, {
				messages: allGeneralMessages.slice(-40),
				has_more: true
			})
			return
		}

		const readMatch = pathname.match(/^\/api\/channels\/([^/]+)\/read$/)
		if (readMatch && req.method === 'POST') {
			sendJson(res, 200, { ok: true })
			return
		}

		const notifMatch = pathname.match(/^\/api\/channels\/([^/]+)\/notification$/)
		if (notifMatch) {
			const channelId = decodeURIComponent(notifMatch[1])
			if (req.method === 'GET') {
				sendJson(res, 200, {
					channel_id: channelId,
					mode: channelNotificationModes.get(channelId) || 'normal'
				})
				return
			}
			if (req.method === 'PUT') {
				const raw = await readBody(req)
				const parsed = JSON.parse(raw || '{}')
				const mode = parsed.mode
				if (mode !== 'normal' && mode !== 'silent' && mode !== 'off') {
					sendJson(res, 400, { message: 'invalid mode' })
					return
				}
				channelNotificationModes.set(channelId, mode)
				sendJson(res, 200, { channel_id: channelId, mode })
				return
			}
		}

		const threadMatch = pathname.match(/^\/api\/channels\/([^/]+)\/threads\/([^/]+)$/)
		if (threadMatch) {
			const channelId = decodeURIComponent(threadMatch[1])
			const ts = decodeURIComponent(threadMatch[2])
			const alertParent = alertMessages.find((m) => m.ts === ts)
			if (alertParent) {
				sendJson(res, 200, { parent: alertParent, replies: [] })
				return
			}
			const parent =
				allGeneralMessages.find((m) => m.ts === ts) || allGeneralMessages[allGeneralMessages.length - 1]
			sendJson(res, 200, {
				parent,
				replies: parent.reply_count ? makeThreadReplies(parent.ts, channelId) : []
			})
			return
		}

		if (pathname === '/api/alerts') {
			const filter = url.searchParams.get('filter') || 'all'
			const all = alertMessages
				.slice()
				.reverse()
				.map((m) => ({ channel_id: 'C01ALERTS', channel_name: 'alertmanager', message: m }))
			const items = all.filter(({ message: m }) =>
				filter === 'firing'
					? m.alert_status === 'firing'
					: filter === 'resolved'
						? m.alert_status === 'resolved'
						: true
			)
			const firing = alertMessages.filter((m) => m.alert_status === 'firing').length
			sendJson(res, 200, { items, has_more: false, firing_count: firing })
			return
		}

		if (pathname === '/api/notifications') {
			sendJson(res, 200, {
				items: [{ channel_id: 'C01ARGO', channel_name: 'argocd', message: argoNotice }],
				has_more: false
			})
			return
		}

		if (pathname === '/api/search') {
			sendJson(res, 200, [
				{
					channel_id: 'C01GENERAL',
					channel_name: 'general',
					is_im: false,
					message: allGeneralMessages[allGeneralMessages.length - 1]
				}
			])
			return
		}

		sendJson(res, 404, { error: 'not found' })
		return
	}

	// 静的アセット配信 (SPA フォールバック付き)
	let filePath = path.join(distDir, pathname === '/' ? 'index.html' : pathname)
	if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		filePath = path.join(distDir, 'index.html')
	}
	const ext = path.extname(filePath)
	res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' })
	fs.createReadStream(filePath).pipe(res)
})

server.listen(port, '127.0.0.1', () => {
	console.log(`E2E test server listening on http://127.0.0.1:${port}`)
})
