import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
	AppShell,
	EmptyState,
	LoadingState,
	Page,
	ScrollChromeProvider,
	SplitView,
	TabBar,
	ToastProvider,
	useIsWide
} from '@nuage/ui'
import { NuageRouterProvider, StackView, type TabDefinition } from '@nuage/ui/router'
import { Bell, CircleAlert, Home, Settings } from 'lucide-react'
import { BrowserRouter, matchPath, Navigate, useLocation, useNavigate, useParams, useRoutes } from 'react-router-dom'
import ChannelNav from './components/ChannelNav'
import { useChannelSearch } from './hooks/useChannelSearch'
import { useFiringCount } from './hooks/useFiringCount'
import { I18nProvider } from './i18n/I18nProvider'
import { createNuageUILabels } from './i18n/uiLabels'
import { useT } from './i18n/useT'
import AlertsPage from './pages/AlertsPage'
import ChannelPage from './pages/ChannelPage'
import HomePage from './pages/HomePage'
import LoginPage from './pages/LoginPage'
import NotificationsPage from './pages/NotificationsPage'
import SettingsPage from './pages/SettingsPage'
import ThreadPage from './pages/ThreadPage'
import { channelPath, parentPath, threadPath } from './routes/paths'
import { ChatProvider } from './state/ChatContext'
import { useChatState } from './state/chatStore'
import { preferencesStore, setPreference, usePreference } from './state/preferences'
import { resolveLocale, syncDocumentLang } from './utils/locale'

// 初回描画前に保存済み設定またはブラウザーの優先言語へ html[lang] を同期する
syncDocumentLang(resolveLocale(preferencesStore.get().locale))

// Service Worker から届く通知クリック (アプリが開いている時) を画面遷移に変える
function NotificationClickBridge() {
	const navigate = useNavigate()
	useEffect(() => {
		if (!('serviceWorker' in navigator)) return
		const handle = (event: MessageEvent) => {
			if (event.data?.type === 'NOTIFICATION_CLICK' && typeof event.data.url === 'string') {
				navigate(event.data.url)
			}
		}
		navigator.serviceWorker.addEventListener('message', handle)
		return () => navigator.serviceWorker.removeEventListener('message', handle)
	}, [navigate])
	return null
}

// Push 通知が開く URL (/channels/<ch>/threads/<ts>) を、タブの中のパスへ移す。
// バックエンドが画面のタブの作りを知らずに済むよう、Push には決まった形の URL を載せている
function ChannelLinkRedirect({ thread }: { thread: boolean }) {
	const { channelId = '', ts = '' } = useParams()
	const base = `/tabs/home/channels/${encodeURIComponent(channelId)}`
	return <Navigate to={thread ? `${base}/threads/${encodeURIComponent(ts)}` : base} replace />
}

/** スマホ: 下のタブと、タブごとの積み重ね (押し込み・左端スワイプで戻る) */
function MobileLayout({ firingCount }: { firingCount: number }) {
	const t = useT()
	const unread = useChatState((s) => s.channels.reduce((n, c) => n + c.unread_count, 0))
	const tabs = useMemo<TabDefinition[]>(
		() => [
			{
				key: 'home',
				label: t('app.nav.homeLabel'),
				icon: <Home size={20} aria-hidden="true" />,
				badge: unread,
				basePath: '/tabs/home',
				parentPath,
				routes: [
					{ path: '/tabs/home', element: <HomePage /> },
					{ path: '/tabs/home/channels/:channelId', element: <ChannelPage /> },
					{ path: '/tabs/home/channels/:channelId/threads/:ts', element: <ThreadPage /> }
				]
			},
			{
				key: 'alerts',
				label: t('alerts.title'),
				icon: <CircleAlert size={20} aria-hidden="true" />,
				badge: firingCount,
				basePath: '/tabs/alerts',
				parentPath,
				routes: [
					{ path: '/tabs/alerts', element: <AlertsPage /> },
					{ path: '/tabs/alerts/channels/:channelId', element: <ChannelPage /> },
					{ path: '/tabs/alerts/channels/:channelId/threads/:ts', element: <ThreadPage /> }
				]
			},
			{
				key: 'notifications',
				label: t('notifications.title'),
				icon: <Bell size={20} aria-hidden="true" />,
				basePath: '/tabs/notifications',
				parentPath,
				routes: [
					{ path: '/tabs/notifications', element: <NotificationsPage /> },
					{ path: '/tabs/notifications/channels/:channelId', element: <ChannelPage /> },
					{ path: '/tabs/notifications/channels/:channelId/threads/:ts', element: <ThreadPage /> }
				]
			},
			{
				key: 'settings',
				label: t('settings.title'),
				icon: <Settings size={20} aria-hidden="true" />,
				basePath: '/tabs/settings',
				routes: [{ path: '/tabs/settings', element: <SettingsPage /> }]
			}
		],
		[unread, firingCount, t]
	)
	return (
		<ScrollChromeProvider>
			<MobileTabs tabs={tabs} />
		</ScrollChromeProvider>
	)
}

// @nuage/ui v0.3.1 の TabbedStacks は TabBar に autoHide を渡せないため、同じ部品をここで組み合わせる。
function MobileTabs({ tabs }: { tabs: TabDefinition[] }) {
	const { pathname } = useLocation()
	const navigate = useNavigate()
	const [tops, setTops] = useState<Record<string, { path: string; depth: number }>>({})
	const active = tabs.find((tab) => pathname === tab.basePath || pathname.startsWith(tab.basePath + '/'))
	const showTabBar = !active || (tops[active.key]?.depth ?? 1) === 1
	const style = {
		'--nui-tabbar-space': showTabBar ? 'calc(var(--tabbar-height) + var(--safe-bottom))' : '0px'
	} as CSSProperties

	// 非表示のタブもマウントしたままにし、切り替え時に開いていた画面へ戻す。
	function select(tab: TabDefinition) {
		if (tab === active) {
			navigate(tab.basePath, { state: { nuageNav: 'tab-root' } })
			return
		}
		navigate(tops[tab.key]?.path ?? tab.basePath, { state: { nuageNav: 'tab' } })
	}

	return (
		<div className="nui-tabs" style={style}>
			{tabs.map((tab) => (
				<div key={tab.key} className="nui-tab-pane" data-active={tab === active}>
					<StackView
						basePath={tab.basePath}
						routes={tab.routes}
						parentPath={tab.parentPath}
						active={tab === active}
						onTopChange={(path, depth) => {
							const top = tops[tab.key]
							if (top?.path === path && top.depth === depth) return
							setTops((prev) => ({ ...prev, [tab.key]: { path, depth } }))
						}}
					/>
				</div>
			))}
			{showTabBar && (
				<TabBar
					autoHide={active && active.key !== 'settings' && matchPath(active.basePath, pathname) !== null}
					items={tabs.map((tab) => ({
						key: tab.key,
						label: tab.label,
						icon: tab.icon,
						badge: tab.badge,
						active: tab === active,
						onSelect: () => select(tab)
					}))}
				/>
			)}
		</div>
	)
}

/** PC・タブレットの左サイドバー。検索状態と一覧ストアの購読をここに閉じ込め、main / aside の不要な再描画を防ぐ */
function WideSidebar({ activePath, firingCount }: { activePath: string; firingCount: number }) {
	const bots = useChatState((s) => s.bots)
	const channels = useChatState((s) => s.channels)
	const bootstrapLoaded = useChatState((s) => s.bootstrapLoaded)
	const search = useChannelSearch()
	return (
		<Page title={<span className="app-title-tap">Nuage Notify</span>}>
			<ChannelNav
				channels={channels}
				bots={bots}
				channelsLoading={!bootstrapLoaded}
				query={search.query}
				onQueryChange={search.setQuery}
				searchResults={search.results}
				searching={search.searching}
				searchError={search.error}
				channelLinkFor={(id) => channelPath('/tabs/home', id)}
				threadLinkFor={(cid, ts) => threadPath('/tabs/home', cid, ts)}
				activePath={activePath}
				withAppLinks
				firingCount={firingCount}
			/>
		</Page>
	)
}

/** PC・タブレット: 左にチャンネル一覧、真ん中に開いた画面、右にスレッド */
function WideLayout({ firingCount }: { firingCount: number }) {
	const t = useT()
	const { pathname } = useLocation()
	const threadPaneWidth = usePreference('threadPaneWidth')
	const handleAsideWidthChange = useCallback((w: number) => {
		setPreference('threadPaneWidth', w)
	}, [])
	const main = useRoutes([
		{
			path: '/tabs/home',
			element: <EmptyState>{t('app.detail.empty')}</EmptyState>
		},
		{ path: '/tabs/home/channels/:channelId', element: <ChannelPage /> },
		{ path: '/tabs/home/channels/:channelId/threads/:ts', element: <ChannelPage /> },
		{ path: '/tabs/alerts/*', element: <AlertsPage /> },
		{ path: '/tabs/notifications/*', element: <NotificationsPage /> },
		{ path: '/tabs/settings', element: <SettingsPage /> }
	])
	const aside = useRoutes([{ path: '/tabs/:tab/channels/:channelId/threads/:ts', element: <ThreadPage /> }])
	return (
		<SplitView
			sidebar={<WideSidebar activePath={pathname} firingCount={firingCount} />}
			main={<ScrollChromeProvider>{main}</ScrollChromeProvider>}
			aside={aside}
			asideWidth={threadPaneWidth}
			onAsideWidthChange={handleAsideWidthChange}
		/>
	)
}

function AppLayout() {
	const isWide = useIsWide()
	const firingCount = useFiringCount()
	const { pathname } = useLocation()
	const redirects = useRoutes([
		{ path: '/channels/:channelId', element: <ChannelLinkRedirect thread={false} /> },
		{ path: '/channels/:channelId/threads/:ts', element: <ChannelLinkRedirect thread /> },
		{ path: '/tabs/*', element: null },
		{ path: '*', element: <Navigate to="/tabs/home" replace /> }
	])
	const known = ['/tabs/home', '/tabs/alerts', '/tabs/notifications', '/tabs/settings'].some(
		(p) => pathname === p || pathname.startsWith(p + '/')
	)
	if (!known) return redirects
	return isWide ? <WideLayout firingCount={firingCount} /> : <MobileLayout firingCount={firingCount} />
}

function Shell() {
	const authState = useChatState((s) => s.authState)
	if (authState === 'loading') {
		return <LoadingState size={28} fill />
	}
	if (authState === 'unauthenticated') return <LoginPage />
	return (
		<>
			<NotificationClickBridge />
			<AppLayout />
		</>
	)
}

function AppContainer() {
	const t = useT()
	const uiLabels = useMemo(() => createNuageUILabels(t), [t])
	return (
		<BrowserRouter>
			<NuageRouterProvider>
				<AppShell labels={uiLabels}>
					<ToastProvider>
						<ChatProvider>
							<Shell />
						</ChatProvider>
					</ToastProvider>
				</AppShell>
			</NuageRouterProvider>
		</BrowserRouter>
	)
}

function IframeFallback() {
	const t = useT()
	return <div className="iframe-fallback">{t('app.iframeFallbackText')}</div>
}

export default function App() {
	const storedLocale = usePreference('locale')
	const locale = useMemo(() => resolveLocale(storedLocale), [storedLocale])

	// iframe 内では描画しない (無限ネスト防止)
	return (
		<I18nProvider locale={locale}>
			{window.self !== window.top ? <IframeFallback /> : <AppContainer />}
		</I18nProvider>
	)
}
